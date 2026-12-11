import { withoutReferences } from './refTunes';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { strToU8, zipSync } from 'fflate';
import { Platform } from 'react-native';
import { engine } from '../audio/engine';
import { projectEndBars, sampleLengthBars, secondsPerBar } from '../audio/timing';
import { melodyNotes } from '../audio/pitchTrack';
import { chordNotes, polyphony } from '../audio/chordTrack';
import { clipMelody, clipSemitones, pickMode, type MidiMode } from './audioToMidi';
import { applyPreset, presetById } from '../audio/presets';
import { encodeWav } from '../audio/wav';
import { db } from '../storage/db';
import { usedSampleIds as usedByProjects } from './duplicates';
import type { Clip, Project, Sample, Track } from '../types';
import { packProject, unpackProject, usedSampleIds, type PackedSample } from './backup';
import { detectTempo, snapTempo, toMono, type TempoGuess } from '../audio/tempo';
import { withSamplerSample } from '../audio/presets';
import { readMidiFile, writeMidiFile } from './midi';
import { clipNotes, exportableTracks, hasEffects, liveColor, midiTrackNotes, projectInfoText, readmeText, samplerAudioForLive, samplerFileName, samplerSample, trackFileName, uniqueSamplerName, wavInfo, wetProject, type ExportedDevices } from './abletonExport';
import { saveExportToDrive, type ExportFile } from './abletonDrive';
import { ZipParts, joinParts } from './zipParts';
import { startProgress } from './exportProgressRun';
import { buildLiveSet, type AlsTrack } from './als/liveSet';
import { liveChain, simplerXml, type SimplerFile } from './als/devices';
import { applyGroupEdit, clipsSpan, copyClips, duplicateClips, groupEdit, pasteClips, splitClips, type ClipboardItem } from './clipgroup';
import { consolidateGroups, mergeMidiClips, runSpan } from './consolidate';
import { slicerTrack } from './sliceTrack';
import { lowRoot } from '../audio/rootNote';
import { matchKey } from './keyMatch';
import { loadPlan } from './loadPlan';
import { SHOT_PATTERN, sampleTypeOf, shotNotes } from './sampleType';
import { stopTrackRecording, takeBusy } from './trackRecording';
import { warnMidiOutMissing } from './midiControl';
import type { Slice } from '../audio/slicing';
import { CATEGORY_COLORS, createTrack, thawProject, addClip, mapTrack, trackKind, createMidiClip, createMidiTrack, editClip, findClip, scaleClip, removeClip, removeTrack, setSlot, splitClip, toggleClipsMuted, duplicateTrack, groupTracks, ungroup, copyProject, trackForSample, uid, updateClip } from './project';
import { deleteSample, pickFile, previewSource, storeSampleAudio } from './samples';
import { pinAudio, sampleData } from './sync';
import { KICK_PARTS, KICK_PART_LABEL, KICK_PART_TYPE, kickLayerOf, withKickLayer } from '../audio/kickbuilder';
import { errorText, getState, openProject, selectedClipIds, setClipSelection, recordHistory, removeSamples, setSamples, setState, toast, undo, updateProject, upsertSample } from './store';

export async function togglePlay() {
  const { project, view, cursor } = getState();
  // Space or Stop during a take ends the take too (it is cut and put on its track).
  if (getState().recording) return stopTrackRecording();
  // While a take starts (microphone prompt, samples loading) the transport is the take's: a second play() would race it.
  if (takeBusy()) return;
  try {
    if (engine.playing) {
      engine.stop();
      return;
    }
    if (view === 'arrange') {
      warnMidiOutMissing();
      await engine.play(project, cursor);
    } else {
      const scene = project.tracks.length
        ? [...Array(project.sceneCount).keys()].find((i) => project.tracks.some((t) => t.slots[i])) ?? 0
        : 0;
      await engine.launchScene(project, scene);
    }
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export function setCursor(bars: number) {
  if (!Number.isFinite(bars)) return;
  setState({ cursor: Math.max(0, bars) });
  // During a take the transport stays where the take started: a restart would move the backing against the take.
  if (engine.playing && engine.mode === 'arrange' && !getState().recording && !takeBusy()) void engine.play(getState().project, Math.max(0, bars));
}

/**
 * Load a library sample (arrange, no target): a loop as an audio clip on the track for its type, a one-shot as a sampler on a MIDI track
 * with a pattern (4/4 for a kick, off-beats for hats, 2 and 4 for claps …), on a new track named after the type when no track fits
 * (`loadPlan`). One undo step; the track and the clip are selected.
 */
async function loadSample(sample: Sample) {
  const { project, cursor } = getState();
  const buffer = await engine.loadBuffer(sample.id);
  const plan = loadPlan(project, { ...sample, duration: sample.duration ?? buffer.duration });
  const start = Math.floor(cursor);
  // Loops fill the loop region (or at least 4 bars) so a stack plays right away.
  const fill = project.loop.enabled && start < project.loop.end ? project.loop.end - start : 4;
  let clip: Clip;
  if (plan.kind === 'midi') {
    const bars = Math.max(1, Math.ceil(fill));
    clip = { ...createMidiClip(start, bars), notes: shotNotes(plan.type, bars) };
  } else {
    const length = sampleLengthBars(buffer.duration, project.bpm, sample.bpm);
    clip = { id: uid(), sampleId: sample.id, start, length: length < fill ? Math.ceil(fill / length) * length : length, offset: 0 };
  }
  let trackId = plan.trackId ?? '';
  updateProject((p) => {
    let next = p;
    if (plan.newTrack) {
      const { name, category, sampleType, index } = plan.newTrack;
      const made = plan.kind === 'midi'
        ? withSamplerSample({ ...createMidiTrack(p.sceneCount, name), category, color: CATEGORY_COLORS[category], sampleType }, sample.id)
        : { ...createTrack(category, p.sceneCount, name), sampleType };
      trackId = made.id;
      const tracks = [...p.tracks];
      tracks.splice(Math.min(index, tracks.length), 0, made);
      next = { ...p, tracks };
    }
    return addClip(next, trackId, clip);
  });
  setState({ selectedClipId: clip.id, selectedTrackId: trackId, armedSampleId: null });
  const where = getState().project.tracks.find((t) => t.id === trackId)?.name ?? '';
  const what = plan.kind === 'midi' ? `Sampler + ${plan.type && SHOT_PATTERN[plan.type].length === 4 && SHOT_PATTERN[plan.type][0] === 0 ? '4/4-' : ''}MIDI` : 'Loop';
  toast(`${sample.name.replace(/\.[a-z0-9]+$/i, '')} → ${where} (${what}${plan.newTrack ? ', neue Spur' : ''})`);
  if (plan.kind === 'audio' && sample.bpm && sample.bpm !== project.bpm) {
    toast(`Hinweis: Sample hat ${sample.bpm} BPM und wird auf ${project.bpm} BPM gezogen (Tonhöhe ändert sich).`);
  }
}

/** Put a library sample on its matching track at the playhead (arrange) or into the next free slot (session). */
export async function placeSample(sample: Sample, target?: { trackId: string; bar?: number; scene?: number }) {
  const { project, selectedTrackId, cursor, view } = getState();
  if (!target && view !== 'session') {
    try {
      return await loadSample(sample);
    } catch (e) {
      return toast(errorText(e), 'error');
    }
  }
  const track = target ? project.tracks.find((t) => t.id === target.trackId) : trackForSample(project, sample, selectedTrackId);
  if (!track) return;
  if (trackKind(track) !== 'audio') return toast(trackKind(track) === 'group' ? 'Eine Gruppe hat keine Clips: leg das Sample auf eine Audio-Spur.' : 'Samples gehören auf Audio-Spuren (MIDI-Spuren nehmen Sampler und Noten).');
  try {
    const buffer = await engine.loadBuffer(sample.id);
    if (view === 'session' || target?.scene !== undefined) {
      const scene = target?.scene ?? Math.max(0, track.slots.findIndex((s) => !s));
      updateProject((p) => setSlot(p, track.id, scene === -1 ? 0 : scene, sample.id), { reschedule: false });
      toast(`${sample.name} → ${track.name}, Szene ${scene + 1}`);
      return;
    }
    const length = sampleLengthBars(buffer.duration, project.bpm, sample.bpm);
    const start = Math.floor(target?.bar ?? cursor);
    // Loops fill the loop region (or at least 4 bars) so a stack plays right away.
    const fill = project.loop.enabled && start < project.loop.end ? project.loop.end - start : 4;
    const clipLength = length < fill ? Math.ceil(fill / length) * length : length;
    const clip = { id: uid(), sampleId: sample.id, start, length: clipLength, offset: 0 };
    updateProject((p) => addClip(p, track.id, clip));
    setState({ selectedClipId: clip.id, selectedTrackId: track.id, armedSampleId: null });
    if (sample.bpm && sample.bpm !== project.bpm) {
      toast(`Hinweis: Sample hat ${sample.bpm} BPM und wird auf ${project.bpm} BPM gezogen (Tonhöhe ändert sich).`);
    }
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export function deleteSelectedClip() {
  const ids = selectedClipIds();
  if (!ids.length) return;
  updateProject((p) => ids.reduce((acc, id) => removeClip(acc, id), p));
  setClipSelection(null);
}

/** Mute or unmute the selected clips (Live's 0: "Deactivate clip"). */
export function toggleMuteSelectedClips() {
  const ids = selectedClipIds();
  if (!ids.length) return toast('Wähle zuerst einen Clip aus.');
  updateProject((p) => toggleClipsMuted(p, ids));
}

/** Duplicate the selected track right below it and select the copy (Live: Cmd+D on a track). */
export function duplicateSelectedTrack() {
  const { selectedTrackId } = getState();
  if (!selectedTrackId) return toast('Wähle zuerst eine Spur aus.');
  let copyId = '';
  updateProject((p) => {
    const r = duplicateTrack(p, selectedTrackId);
    copyId = r.trackId;
    return r.project;
  });
  if (copyId && copyId !== selectedTrackId) setState({ selectedTrackId: copyId, selectedClipId: null });
}

/** Open the Slice panel for a library sample (the selected clip's, from the clip sheet or the menu). */
export function openSlicePanel(sampleId?: string) {
  const state = getState();
  const id = sampleId ?? (selectedClipIds().length ? state.project.tracks.flatMap((t) => t.clips).find((c) => c.id === state.selectedClipId)?.sampleId : undefined);
  const sample = id ? state.samples.find((x) => x.id === id) : undefined;
  if (!sample) return toast('Wähle zuerst einen Audio-Clip aus, den du slicen willst.');
  setState({ sliceSampleId: sample.id, panel: 'slice' });
}

/**
 * Cut-up loop on a new MIDI track: 'pads' = a slicer instrument (note 36 = C1 plays slice 1), 'midi' = the same plus the notes
 * that play the loop back in order from the playhead. One undo step; the new track is selected.
 */
export function sliceSampleToTrack(sample: Sample, slices: Slice[], mode: 'pads' | 'midi') {
  if (!slices.length) return toast('Keine Slices.');
  const { project, cursor } = getState();
  const track = slicerTrack(sample, slices, { mode, projectBpm: project.bpm, sceneCount: project.sceneCount, startBar: cursor });
  updateProject((p) => ({ ...p, tracks: [...p.tracks, track] }));
  setState({ selectedTrackId: track.id, selectedClipId: track.clips[0]?.id ?? null, panel: 'none' });
  toast(mode === 'midi' ? `${slices.length} Slices als MIDI auf „${track.name}“, ab Takt ${Math.floor(cursor) + 1}.` : `${slices.length} Slices auf „${track.name}“: C1 spielt Slice 1, jede Taste darüber den nächsten.`);
}

/** Bars a freeze renders: up to the last clip, rounded up, plus two bars for the tails of reverb and delay. */
const FREEZE_TAIL_BARS = 2;

/**
 * Freeze the selected track (Live's Freeze Track): its sound (clips, instrument, devices, effects, sends, pump, automation and pan; not the
 * fader) is rendered to a library sample in the folder "Eingefroren" which plays instead, so a heavy synth costs no CPU. The track keeps all
 * its data; editing what the render was made from thaws it again (`invalidateFrozen`). Exports always render the thawed project.
 */
export async function freezeSelectedTrack() {
  const { selectedTrackId } = getState();
  const project = getState().project;
  const track = project.tracks.find((t) => t.id === selectedTrackId);
  if (!track) return toast('Wähle zuerst eine Spur aus.');
  if (trackKind(track) === 'group') return toast('Eine Gruppe lässt sich nicht einfrieren: friere ihre Spuren einzeln ein.');
  if (track.frozen) return toast(`„${track.name}“ ist schon eingefroren.`);
  const clips = track.clips.filter((c) => !c.muted);
  if (!clips.length) return toast('Die Spur hat keine Clips zum Einfrieren.');
  const bars = Math.ceil(Math.max(...clips.map((c) => c.start + c.length))) + FREEZE_TAIL_BARS;
  const bar = startProgress('Spur einfrieren', 1);
  try {
    await bar.step(`${track.name} rendern`);
    engine.stop();
    // The pan goes into the render (wetProject takes it out, Live's mixer carries it there): see `playProject`.
    const wet = wetProject(thawProject(project), track);
    const baked = { ...wet, tracks: wet.tracks.map((t, i) => (i === 0 && track.fx?.pan ? { ...t, fx: { ...t.fx, pan: track.fx.pan } } : t)) };
    const data = await renderWav(baked, { from: 0, to: bars });
    const seconds = bars * (240 / project.bpm);
    const sample: Sample = { id: `freeze:${uid()}`, name: `${track.name} (eingefroren).wav`, category: track.category, folder: 'Eingefroren', duration: seconds, size: data.byteLength, bpm: project.bpm, addedAt: Date.now() };
    const stored = await storeSampleAudio(sample, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer, 'wav');
    setSamples([...getState().samples.filter((x) => x.id !== stored.id), stored]);
    updateProject((p) => mapTrack(p, track.id, (t) => ({ ...t, frozen: { sampleId: stored.id, bars } })));
    bar.advance(1);
    bar.finish(`„${track.name}“ ist eingefroren`);
    toast(`„${track.name}“ eingefroren: sie spielt jetzt als Audio. Änderst du ihren Klang, taut sie von selbst auf.`);
    await cleanupFrozenSamples(); // renders of earlier freezes that were thawed by an edit
  } catch (e) {
    bar.fail();
    toast(errorText(e), 'error');
  }
}

/** Thaw the selected track: its own clips, instrument and effects play again; the render leaves the library when no other track uses it. */
export async function unfreezeSelectedTrack() {
  const { selectedTrackId, project } = getState();
  const track = project.tracks.find((t) => t.id === selectedTrackId);
  if (!track?.frozen) return toast('Die Spur ist nicht eingefroren.');
  updateProject((p) => mapTrack(p, track.id, ({ frozen: _gone, ...t }) => t));
  toast(`„${track.name}“ ist aufgetaut.`);
  await cleanupFrozenSamples();
}

/**
 * Renders of frozen tracks that no stored project and no track uses any more (after an unfreeze, or when an edit thawed the track)
 * leave the library, so the "Eingefroren" folder does not fill up with megabytes nobody plays. Samples a copy of a project still
 * points at are kept.
 */
export async function cleanupFrozenSamples() {
  const candidates = getState().samples.filter((x) => x.id.startsWith('freeze:'));
  if (!candidates.length) return;
  const used = usedByProjects([...(await db.getProjects()), getState().project]);
  const orphans = candidates.filter((x) => !used.has(x.id));
  if (orphans.length) await removeSamples(orphans, deleteSample).catch(() => undefined);
}

/** Cmd/Ctrl+G: put the selected track into a new group track (Live's Group Tracks); on a group it adds nothing. */
export function groupSelectedTrack() {
  const { selectedTrackId } = getState();
  const track = getState().project.tracks.find((t) => t.id === selectedTrackId);
  if (!track) return toast('Wähle zuerst eine Spur aus.');
  if (trackKind(track) === 'group') return toast('Das ist schon eine Gruppe. Füge Spuren im Spur-Fenster hinzu.');
  let groupId: string | null = null;
  updateProject((p) => {
    const r = groupTracks(p, [track.id], 'Gruppe');
    groupId = r.groupId;
    return r.project;
  }, { reschedule: false });
  if (groupId) toast(`„${track.name}“ sitzt jetzt in einer Gruppe. Weitere Spuren fügst du im Spur-Fenster der Gruppe hinzu.`);
}

/** Cmd/Ctrl+Shift+G: dissolve the selected group (or the group of the selected track). The tracks stay, the group's devices go. */
export function ungroupSelectedTrack() {
  const { selectedTrackId, project } = getState();
  const track = project.tracks.find((t) => t.id === selectedTrackId);
  const groupId = track && (trackKind(track) === 'group' ? track.id : track.groupId);
  if (!groupId || !project.tracks.some((t) => t.id === groupId)) return toast('Wähle eine Gruppe oder eine Spur in einer Gruppe aus.');
  updateProject((p) => ungroup(p, groupId), { reschedule: false });
  setState({ selectedTrackId: track.id === groupId ? null : track.id });
}

/** Cmd/Ctrl+D: the selected clips, or the selected track when no clip is selected (like Live). */
export function duplicateSelection() {
  if (selectedClipIds().length) duplicateSelectedClip();
  else duplicateSelectedTrack();
}

/**
 * Remove a track (default: the selected one) and select its neighbour. An empty track goes at once; one with clips
 * asks first. Both ways answer with a toast, so a dismissed or blocked browser dialog is never a silent no-op.
 */
export async function deleteSelectedTrack(confirm: (title: string, message?: string) => Promise<boolean>, trackId?: string) {
  const { project, selectedTrackId } = getState();
  const id = trackId ?? selectedTrackId;
  const index = project.tracks.findIndex((t) => t.id === id);
  const track = project.tracks[index];
  if (!track) {
    toast('Keine Spur ausgewählt. Tippe zuerst auf eine Spur, dann auf „Löschen“.', 'error');
    return;
  }
  const clips = track.clips.length + track.slots.filter(Boolean).length;
  if (clips) {
    const message = `Die Spur enthält ${clips === 1 ? '1 Clip' : `${clips} Clips`}, die mit gelöscht werden.`;
    if (!(await confirm(`Spur „${track.name}“ löschen?`, message))) {
      toast('Spur nicht gelöscht', 'error');
      return;
    }
  }
  updateProject((p) => removeTrack(p, track.id));
  const rest = getState().project.tracks;
  setState({ selectedTrackId: rest[Math.min(index, rest.length - 1)]?.id ?? null, selectedClipId: null });
  toast(`Spur „${track.name}“ gelöscht`, 'info', { label: 'Rückgängig', run: undo });
}

let clipboard: ClipboardItem[] = [];

/** Copy the selected clips (Ctrl/Cmd+C). */
export function copySelectedClips() {
  clipboard = copyClips(getState().project, selectedClipIds());
  if (clipboard.length) toast(`${clipboard.length} ${clipboard.length === 1 ? 'Clip' : 'Clips'} kopiert`);
}

/** Cut the selected clips (Ctrl/Cmd+X): copied, then removed. */
export function cutSelectedClips() {
  clipboard = copyClips(getState().project, selectedClipIds());
  if (!clipboard.length) return;
  deleteSelectedClip();
  toast(`${clipboard.length} ${clipboard.length === 1 ? 'Clip' : 'Clips'} ausgeschnitten`);
}

/** Paste the copied clips at the playhead (Ctrl/Cmd+V), the block's top on the selected track when it fits. */
export function pasteClipsAtCursor() {
  if (!clipboard.length) {
    toast('Nichts kopiert: Clips auswählen und Strg/Cmd + C.');
    return;
  }
  const { project, cursor, selectedTrackId } = getState();
  const target = project.tracks.findIndex((t) => t.id === selectedTrackId);
  const r = pasteClips(project, clipboard, cursor, target >= 0 ? target : undefined);
  if (!r.ids.length) return;
  updateProject(() => r.project);
  setClipSelection(r.ids[0], r.ids.slice(1));
}

/** Loop region = the bars of the selected clips (Ctrl/Cmd+L, or a double tap on a clip). */
export function loopSelection() {
  const span = clipsSpan(getState().project, selectedClipIds());
  if (!span) return;
  updateProject((p) => ({ ...p, loop: { enabled: true, start: Math.floor(span.start), end: Math.max(Math.floor(span.start) + 1, Math.ceil(span.end)) } }), { reschedule: true });
}

/** Copies of the selected clips right after them (Ableton: Cmd+D); the copies become the selection. */
export function duplicateSelectedClip() {
  const ids = selectedClipIds();
  if (!ids.length) return;
  const r = duplicateClips(getState().project, ids);
  if (!r.ids.length) return;
  updateProject(() => r.project);
  setClipSelection(r.ids[0], r.ids.slice(1));
}

/**
 * Consolidate (Ableton: Cmd/Ctrl+J): the selected clip and the clips of its track that touch it become one clip. MIDI clips
 * merge their notes; audio clips are rendered (clip gain, fades, warping and looping included, track effects not) into a
 * new sample in the folder "Konsolidiert".
 */
export async function consolidateSelectedClip() {
  const project = thawProject(getState().project);
  const ids = selectedClipIds();
  if (!ids.length) {
    toast('Wähle einen Clip aus, dann Konsolidieren (Strg/Cmd + J).');
    return;
  }
  const groups = consolidateGroups(project.tracks, ids).filter((g) => {
    const track = project.tracks.find((t) => t.id === g.trackId)!;
    return !(track.clips.find((c) => c.id === g.run[0].id)?.notes && g.run.length < 2);
  });
  if (!groups.length) {
    toast('Nichts zu konsolidieren: MIDI-Clips brauchen einen zweiten Clip (Mehrfachauswahl oder direkt daneben).');
    return;
  }
  try {
    toast('Konsolidiere …');
    const replaced = new Map<string, { remove: Set<string>; merged: Clip }>();
    for (const { trackId, run } of groups) {
      const track = project.tracks.find((t) => t.id === trackId)!;
      let merged: Clip;
      if (run[0].notes) {
        merged = mergeMidiClips(run);
      } else {
        const { start, length } = runSpan(run);
        const bare = { ...track, clips: run, fx: undefined, devices: undefined, automation: undefined, volume: 1, muted: false, solo: false };
        const data = await renderWav({ ...project, tracks: [bare] }, { from: start, to: start + length });
        const sample: Sample = { id: `cons:${uid()}`, name: `${track.name} konsolidiert.wav`, category: track.category, bpm: project.bpm, folder: 'Konsolidiert', duration: (length * 240) / project.bpm, size: data.byteLength, addedAt: Date.now() };
        const stored = await storeSampleAudio(sample, data.buffer as ArrayBuffer, 'wav');
        setSamples([...getState().samples, stored]);
        merged = { id: uid(), sampleId: stored.id, start, length, offset: 0 };
      }
      replaced.set(trackId, { remove: new Set(run.map((c) => c.id)), merged });
    }
    updateProject((p) => ({ ...p, tracks: p.tracks.map((t) => { const r = replaced.get(t.id); return r ? { ...t, clips: [...t.clips.filter((c) => !r.remove.has(c.id)), r.merged] } : t; }) }));
    const first = [...replaced.values()][0].merged;
    setClipSelection(first.id, [...replaced.values()].slice(1).map((r) => r.merged.id));
    toast(`${groups.length === 1 ? '1 Clip' : `${groups.length} Clips`} konsolidiert`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Select every clip of the selected track (Ctrl/Cmd+A). */
export function selectAllClipsOfTrack() {
  const { project, selectedTrackId } = getState();
  const track = project.tracks.find((t) => t.id === selectedTrackId);
  if (!track?.clips.length) return;
  setClipSelection(track.clips[0].id, track.clips.slice(1).map((c) => c.id));
}

/** Split the selected clip at the playhead (Ableton: Cmd+E). */
export function splitSelectedClip() {
  const { project, cursor } = getState();
  const ids = selectedClipIds();
  if (!ids.length) return;
  const r = splitClips(project, ids, cursor);
  if (!r.ids.length) {
    toast('Tippe auf die Stelle im Clip, an der geschnitten werden soll, dann auf Teilen.');
    return;
  }
  updateProject(() => r.project);
  setClipSelection(r.ids[0], r.ids.slice(1));
}

/** Move the selected clip by `bars` (arrow keys: a beat, with Shift a bar). */
export function nudgeSelectedClip(bars: number) {
  const { project, selectedClipId } = getState();
  if (!selectedClipId) return;
  updateProject((p) => applyGroupEdit(p, groupEdit(project, selectedClipIds(), selectedClipId, 'move', bars, 0, Math.abs(bars))));
}

/**
 * Set the tempo a sample was recorded at. Clips warp from it to the project tempo
 * (re-pitch); `undefined` plays the sample at its own speed.
 */
export async function setSampleBpm(sample: Sample, bpm: number | undefined) {
  if (sample.bpm === bpm) return;
  recordHistory();
  await upsertSample({ ...sample, bpm });
  updateProject((p) => p); // no project change: only reschedules the audio
}

/**
 * Stretch a sample so one cycle takes `bars` bars (its tempo is set to fit; pitch stays in the "Tonhöhe halten" mode).
 * A clip that plays exactly one cycle of the old loop (8 bars -> 16 bars) grows with it, so the whole loop stays in it.
 */
export async function stretchClipToBars(sample: Sample, clipId: string, bars: number, bpm: number, oldBars: number | undefined) {
  const clip = findClip(getState().project, clipId)?.clip;
  await setSampleBpm(sample, bpm);
  if (clip && oldBars && !clip.notes && Math.abs(clip.length - oldBars) < 0.01 && clip.offset === 0) {
    updateProject((p) => updateClip(p, clipId, { length: bars }), { record: false });
  }
}

/** Estimate a sample's tempo from its audio; undefined when nothing repeats clearly (speech, pads). */
export async function detectSampleTempo(sample: Sample): Promise<TempoGuess | undefined> {
  const buffer = await engine.loadBuffer(sample.id);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  // A one-shot (kick, hit) has no tempo: measuring it gave junk like "~80" and turned a shot into a "loop".
  if (buffer.duration <= 1.2) return undefined;
  const guess = detectTempo(toMono(channels), buffer.sampleRate);
  return guess && { ...guess, bpm: snapTempo(guess.bpm, buffer.duration) };
}

/**
 * Give freshly imported loops without a tempo in their name one from their audio. Only confident
 * results are applied, and never to vocals (speech has no beat). Returns how many were set.
 */
export async function autoDetectTempos(added: Sample[]): Promise<number> {
  let set = 0;
  for (const sample of added) {
    if (sample.bpm || sample.category === 'vocal') continue;
    try {
      const guess = await detectSampleTempo(sample);
      if (!guess || guess.confidence < (guess.source === 'loop' ? 0.35 : 0.5)) continue;
      const current = getState().samples.find((x) => x.id === sample.id) ?? sample;
      await upsertSample({ ...current, bpm: guess.bpm });
      set++;
    } catch {
      /* undecodable: leave the sample as it is */
    }
  }
  return set;
}

/** Re-pitch (speed and pitch together) or stretch (pitch stays) when the sample follows the project tempo. */
export async function setSampleWarp(sample: Sample, warp: 'repitch' | 'stretch') {
  if ((sample.warp ?? 'repitch') === warp) return;
  recordHistory();
  await upsertSample({ ...sample, warp });
  updateProject((p) => p); // no project change: only reschedules the audio
}

export function scaleSelectedClip(factor: number) {
  const { project, selectedClipId } = getState();
  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  if (!found) return;
  updateProject((p) => updateClip(p, found.clip.id, scaleClip(found.clip, factor)));
}

/** Copy a session scene into the arrangement at the playhead. */
export async function sceneToArrangement(scene: number) {
  const { project, cursor } = getState();
  const start = Math.floor(cursor);
  let next = project;
  let maxLen = 0;
  for (const t of project.tracks) {
    const slot = t.slots[scene];
    if (!slot) continue;
    const sample = getState().samples.find((s) => s.id === slot.sampleId);
    const buffer = await engine.loadBuffer(slot.sampleId);
    const length = sampleLengthBars(buffer.duration, project.bpm, sample?.bpm);
    const len = Math.max(4, Math.ceil(4 / length) * length);
    maxLen = Math.max(maxLen, len);
    next = addClip(next, t.id, { id: uid(), sampleId: slot.sampleId, start, length: len, offset: 0 });
  }
  updateProject(() => next);
  setState({ cursor: start + maxLen });
  toast(`Szene ${scene + 1} ins Arrangement übernommen`);
}

import { fileSafe, regionOf, sizeText, type ExportRange } from './exportRange';

let exportRange: ExportRange = 'content';
/** What the export covers: the clip content (default) or the loop region. Kept while the app runs. */
export const getExportRange = () => exportRange;
export function setExportRange(range: ExportRange) {
  exportRange = range;
}

export function exportRegion(project = getState().project, range: ExportRange = exportRange) {
  return regionOf(project, range);
}

export { sizeText };
export type { ExportRange };

/** The file name the mixdown gets, shown before rendering. */
export function mixdownName(project = getState().project): string {
  return `${fileSafe(project.name, 'samplevx')} ${project.bpm}bpm.wav`;
}


async function renderWav(project: Project, region: { from: number; to: number }): Promise<Uint8Array> {
  const buffer = await engine.render(project, region);
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return new Uint8Array(encodeWav({ sampleRate: buffer.sampleRate, channels }));
}

export async function exportWav() {
  const mix = await renderMixdown();
  if (!mix) return;
  try {
    await saveFile(mix.data, mix.name, 'audio/wav', 'com.microsoft.waveform-audio');
    toast(`Export fertig: ${mix.name} (${sizeText(mix.data.byteLength)})`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** The mixdown of the export region as a WAV, or null (nothing to render, or the render failed: already told). */
export async function renderMixdown(): Promise<{ data: Uint8Array; name: string } | null> {
  const project = withoutReferences(thawProject(getState().project));
  if (!project.tracks.some((t) => t.clips.length)) {
    toast('Nichts zu exportieren – lege zuerst Clips ins Arrangement.');
    return null;
  }
  toast(`Export läuft: ${mixdownName(project)} …`);
  try {
    const data = await renderWav(project, exportRegion(project));
    return { data, name: mixdownName(project) };
  } catch (e) {
    toast(errorText(e), 'error');
    return null;
  }
}

/** True when this browser can hand a file to the system share sheet (iPhone Safari, Android Chrome). Native always can. */
export function canShareFiles(): boolean {
  if (Platform.OS !== 'web') return true;
  try {
    const probe = new globalThis.File([new Uint8Array(1)], 'probe.wav', { type: 'audio/wav' });
    return typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * Share a rendered mixdown (WhatsApp, AirDrop, Mail ...). On web this must run straight inside a tap:
 * browsers only open the share sheet with a fresh user gesture, so render first, then share on the next tap.
 * Falls back to a download where files can't be shared.
 */
export async function shareMixdown(mix: { data: Uint8Array; name: string }) {
  if (Platform.OS !== 'web' || !canShareFiles()) {
    await saveFile(mix.data, mix.name, 'audio/wav', 'com.microsoft.waveform-audio');
    return;
  }
  const file = new globalThis.File([mix.data as BlobPart], mix.name, { type: 'audio/wav' });
  try {
    await navigator.share({ files: [file], title: mix.name });
  } catch (e) {
    if ((e as Error)?.name !== 'AbortError') toast(errorText(e), 'error');
  }
}

export const stemsName = (project = getState().project) => `${fileSafe(project.name, 'samplevx')} ${project.bpm}bpm Stems.zip`;

/** One WAV per track (post-fader, mute and solo ignored), zipped: drag them straight into Ableton. */
export async function exportStems() {
  const project = withoutReferences(thawProject(getState().project));
  const region = exportRegion(project);
  const tracks = project.tracks.filter((t) => t.clips.some((c) => c.start < region.to && c.start + c.length > region.from));
  if (!tracks.length) {
    toast('Im Exportbereich liegen keine Clips.');
    return;
  }
  const bar = startProgress('Stems-Export', tracks.length + 0.3);
  try {
    const zip = new ZipParts();
    for (const [i, track] of tracks.entries()) {
      await bar.step(`Spur ${i + 1} von ${tracks.length}: ${track.name}`);
      const solo = { ...project, tracks: [{ ...track, muted: false, solo: false }] };
      zip.add(`${String(i + 1).padStart(2, '0')} ${fileSafe(track.name, 'Spur')}.wav`, await renderWav(solo, region));
      bar.advance(1);
    }
    await bar.step('ZIP schreiben');
    const zipName = stemsName(project);
    await saveParts(zip.finish(), zipName, 'application/zip', 'public.zip-archive');
    bar.finish(`Fertig: ${zipName}`);
    toast(`Export fertig: ${zipName} (${tracks.length} Spuren)`);
  } catch (e) {
    bar.fail();
    toast(errorText(e), 'error');
  }
}

/**
 * A Live project folder for Ableton Live 12 as one ZIP: the Live set (.als) with every track (volume, pan, sends), the clips
 * at their place, the MIDI notes (sequencer and arpeggiator applied), tempo and locators; the audio of every audio track as one
 * dry WAV without SAMPLEVX effects (Live's own plugins take over) in Samples/Imported; every MIDI track also as audio (what its
 * SAMPLEVX instrument sounds like, dry) so the set sounds like the song before an instrument is chosen; the samples of the
 * samplers in Samples/Sampler; a reference mixdown with the effects; and a text file with instrument and effects of each track
 * and the closest Live device. A track that cannot be rendered is left out and named in the info file, it does not stop the rest.
 * The ZIP is written in chunks without compression so a long project does not need its size twice in memory.
 */
/**
 * The Ableton Live project of the open project: as a ZIP to save (`'zip'`), or written into Google Drive as LOOPVX/Ableton/<name> Project
 * (`'drive'`), where Google Drive for desktop puts it on the Mac and the LOOPVX Bridge opens it in Live (Karl: "import my LOOPVX projects").
 */
export async function exportForAbleton(target: 'zip' | 'drive' = 'zip') {
  const { samples } = getState();
  const project = withoutReferences(thawProject(getState().project));
  const tracks = exportableTracks(project);
  if (!tracks.length) {
    toast('Nichts zu exportieren – lege zuerst Clips ins Arrangement.');
    return;
  }
  const bars = projectEndBars(project);
  const region = { from: 0, to: bars };
  const folder = `${fileSafe(project.name, 'samplevx')} Project`;
  const setName = `${fileSafe(project.name, 'samplevx')}.als`;
  const problems: string[] = [];
  // the work in steps: one per track, the reference mixdown (about as much as half the tracks), writing the files
  const wetCount = tracks.filter(hasEffects).length;
  const bar = startProgress('Ableton-Export', tracks.length + wetCount + Math.max(1, tracks.length * 0.6) + 0.5);
  try {
    const zip = new ZipParts();
    const driveFiles: ExportFile[] = [];
    const sink = target === 'drive' ? { add: (path: string, data: Uint8Array) => void driveFiles.push({ path, data }) } : zip;
    const listed: { track: (typeof tracks)[number]; file: string }[] = [];
    const alsTracks: AlsTrack[] = [];
    const now = Math.floor(Date.now() / 1000);
    /** Each sampler sample once in Samples/Sampler, with what Live's Simpler needs to find it (null = its audio is missing or has no readable length). */
    const samplerFiles = new Map<string, SimplerFile | null>();
    /** Sample id → file name actually written under Samples/Sampler. */
    const samplerNames = new Map<string, string>();
    /** MIDI tracks whose sampler became a Simpler in the set (the info file says so). */
    const simplerTracks = new Set<string>();
    /** Devices whose XML landed in the .als, per track. The info file is built from this, not from the device type. */
    const placed = new Map<string, ExportedDevices>();
    /** The wet version sits in the set but is switched off, with no pan or sends of its own (the effects are in the audio). */
    const WET_TRACK = { muted: true, pan: 0, sends: [0, 0] as [number, number] };
    /** A dry render of one track (no fader, effects, devices, automation or master chain; clip gain, fades, looping, instrument stay). */
    const renderDry = (track: (typeof tracks)[number]) => {
      const bare = { ...track, clips: track.clips.filter((c) => !c.muted), fx: undefined, devices: undefined, automation: undefined, volume: 1, muted: false, solo: false };
      return renderWav({ ...project, tracks: [bare], master: undefined }, region);
    };
    for (const [i, track] of tracks.entries()) {
      await bar.step(`Spur ${i + 1} von ${tracks.length}: ${track.name}`);
      const base = { name: track.name, color: liveColor(i), volume: track.volume, pan: track.fx?.pan ?? 0, sends: [track.fx?.reverb ?? 0, track.fx?.delay ?? 0] as [number, number] };
      const addAudio = (file: string, wav: Uint8Array, name: string, clips: { start: number; length: number }[], extra: Partial<AlsTrack> = {}) => {
        sink.add(`${folder}/Samples/Imported/${file}`, wav);
        const { frames, sampleRate } = wavInfo(wav);
        alsTracks.push({ ...base, ...extra, name, audio: { relPath: `Samples/Imported/${file}`, bytes: wav.byteLength, frames, sampleRate, modDate: now, totalBars: bars, clips } });
      };
      try {
        if (trackKind(track) === 'midi') {
          const file = trackFileName(i, track.name, 'mid');
          sink.add(`${folder}/MIDI/${file}`, writeMidiFile(midiTrackNotes(track), { bpm: project.bpm, lengthBars: Math.ceil(bars), name: track.name }));
          listed.push({ track, file });
          // the sample of a sampler goes along; a plain sampler (not a slicer) becomes Live's Simpler playing that file
          const sample = samplerSample(track, samples);
          if (sample && !samplerFiles.has(sample.id)) {
            const ext = /\.([a-z0-9]{2,5})$/i.exec(sample.name)?.[1]?.toLowerCase() ?? 'wav';
            try {
              const data = new Uint8Array(await sampleData(sample));
              try {
                // length comes from the audio that is written, never from Sample.duration
                const audio = await samplerAudioForLive(data, async (bytes) => {
                  const copy = new ArrayBuffer(bytes.byteLength);
                  new Uint8Array(copy).set(bytes);
                  const source = await previewSource(`${sample.id}-als`, copy, ext);
                  const buffer = await engine.decodePreview(source);
                  const channels: Float32Array[] = [];
                  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(new Float32Array(buffer.getChannelData(c)));
                  return { sampleRate: buffer.sampleRate, channels };
                });
                const name = uniqueSamplerName(samplerFileName(sample, audio.converted), samplerNames.values());
                const relPath = `Samples/Sampler/${name}`;
                sink.add(`${folder}/${relPath}`, audio.bytes);
                samplerNames.set(sample.id, name);
                samplerFiles.set(sample.id, { relPath, name, bytes: audio.bytes.byteLength, modDate: now, frames: audio.frames, sampleRate: audio.sampleRate });
              } catch (e) {
                const name = uniqueSamplerName(samplerFileName(sample), samplerNames.values());
                const relPath = `Samples/Sampler/${name}`;
                sink.add(`${folder}/${relPath}`, data);
                samplerNames.set(sample.id, name);
                samplerFiles.set(sample.id, null);
                problems.push(`Sampler-Sample „${sample.name}“ (Spur „${track.name}“): keine lesbare Länge (${errorText(e)}). Die Datei liegt in Samples/Sampler; ziehe sie auf die MIDI-Spur.`);
              }
            } catch {
              samplerFiles.set(sample.id, null);
              problems.push(`Sampler-Sample „${sample.name}“ (Spur „${track.name}“): Audio fehlt auf diesem Gerät. Datei → „Fehlende Samples laden“, dann noch einmal exportieren.`);
            }
          }
          const simplerFile = sample && !track.synth?.slices?.length ? samplerFiles.get(sample.id) : null;
          const simpler = simplerFile && track.synth ? simplerXml(simplerFile, track.synth, 0) : '';
          if (simpler) simplerTracks.add(track.id);
          // the effects sit where the sound is: behind the Simpler, else on the "(Audio)" track
          const chain = liveChain(track.devices, project.bpm, simpler ? 1 : 0);
          const midiClips = { clips: track.clips.filter((c) => !c.muted && c.notes).map((c) => ({ start: c.start, length: c.length, notes: clipNotes(track, c) })) };
          let devicesLanded = false;
          if (simpler) {
            alsTracks.push({ ...base, midi: midiClips, devices: simpler + chain.xml });
            devicesLanded = true;
          } else alsTracks.push({ ...base, midi: midiClips });
          // what the SAMPLEVX instrument sounds like, dry: an audio track right behind the MIDI track (switched off when the Simpler plays)
          try {
            addAudio(trackFileName(i, `${track.name} Audio`, 'wav'), await renderDry(track), `${track.name} (Audio)`, [{ start: 0, length: bars }], simpler ? { muted: true } : { devices: chain.xml });
            if (!simpler) devicesLanded = true;
          } catch (e) {
            problems.push(`Spur „${track.name}“: Audio-Version nicht gerendert (${errorText(e)}).`);
          }
          placed.set(track.id, devicesLanded ? { written: chain.translated, skipped: chain.skipped } : { written: [], skipped: [...chain.translated, ...chain.skipped] });
          if (hasEffects(track)) {
            await bar.step(`Spur ${i + 1} von ${tracks.length}: ${track.name} (wet)`);
            try {
              addAudio(trackFileName(i, `${track.name} Audio wet`, 'wav'), await renderWav(wetProject(project, track), region), `${track.name} (Audio wet)`, [{ start: 0, length: bars }], WET_TRACK);
            } catch (e) {
              problems.push(`Spur „${track.name}“: Wet-Version nicht gerendert (${errorText(e)}).`);
            }
            bar.advance(1);
          }
        } else {
          const file = trackFileName(i, track.name, 'wav');
          const pieces = track.clips.filter((c) => !c.muted).map((c) => ({ start: c.start, length: c.length }));
          const chain = liveChain(track.devices, project.bpm);
          addAudio(file, await renderDry(track), track.name, pieces, { devices: chain.xml });
          listed.push({ track, file });
          placed.set(track.id, { written: chain.translated, skipped: chain.skipped });
          // with SAMPLEVX effects on the track: the wet version too, switched off in the set (the dry one is the one to put plugins on)
          if (hasEffects(track)) {
            await bar.step(`Spur ${i + 1} von ${tracks.length}: ${track.name} (wet)`);
            try {
              addAudio(trackFileName(i, `${track.name} wet`, 'wav'), await renderWav(wetProject(project, track), region), `${track.name} (wet)`, pieces, WET_TRACK);
            } catch (e) {
              problems.push(`Spur „${track.name}“: Wet-Version nicht gerendert (${errorText(e)}).`);
            }
            bar.advance(1);
          }
        }
      } catch (e) {
        problems.push(`Spur „${track.name}“ nicht exportiert (${errorText(e)}). Fehlt ein Sample, hilft Datei → „Fehlende Samples laden“.`);
      }
      bar.advance(1);
    }
    if (!alsTracks.length) throw new Error(problems[0] ?? 'Es konnte keine Spur exportiert werden.');
    await bar.step('Referenz-Mixdown (alle Spuren mit Effekten)');
    try {
      sink.add(`${folder}/Referenz Mixdown.wav`, await renderWav(project, region));
    } catch (e) {
      problems.push(`Referenz-Mixdown nicht gerendert (${errorText(e)}).`);
    }
    bar.advance(Math.max(1, tracks.length * 0.6));
    await bar.step('Live-Set und ZIP schreiben');
    const masterChain = liveChain(project.master?.devices, project.bpm);
    const masterDevices = masterChain.xml || undefined;
    sink.add(`${folder}/${setName}`, buildLiveSet({ bpm: project.bpm, tracks: alsTracks, markers: (project.markers ?? []).map((m) => ({ bar: m.bar, name: m.name })), masterDevices }));
    sink.add(`${folder}/Projekt-Info.txt`, strToU8(projectInfoText(project, samples, listed, problems, simplerTracks, { tracks: placed, master: { written: masterChain.translated, skipped: masterChain.skipped }, samplerNames })));
    sink.add(`${folder}/LIES MICH.txt`, strToU8(readmeText(project, bars, folder)));
    const issues = problems.length ? `, aber ${problems.length} Problem${problems.length > 1 ? 'e' : ''} (siehe Projekt-Info.txt)` : '';
    if (target === 'drive') {
      const where = await saveExportToDrive(driveFiles, (done, total, name) => bar.step(`In Google Drive: ${done + 1} von ${total}: ${name}`));
      bar.finish(`Fertig${issues || ': in Google Drive'}`);
      toast(`In Google Drive gespeichert: ${where}${issues}. Mit Google Drive für Desktop liegt es auf dem Mac: in der SAMPLEVX Bridge (Seite „Projekte“) öffnen.`, problems.length ? 'error' : undefined);
      return;
    }
    await saveParts(zip.finish(), `${fileSafe(project.name, 'samplevx')} ${project.bpm}bpm Ableton.zip`, 'application/zip', 'public.zip-archive');
    bar.finish(problems.length ? `Fertig${issues}` : 'Fertig: ZIP gespeichert');
    toast(problems.length ? `Ableton-Paket fertig, aber ${problems.length} Problem${problems.length > 1 ? 'e' : ''}: siehe „Projekt-Info.txt“.` : 'Ableton-Paket fertig: ZIP entpacken, die .als in Live 12 öffnen (siehe „LIES MICH.txt“).', problems.length ? 'error' : undefined);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Save a sample's original audio file (e.g. an AI vocal) to the device. */
export async function downloadSample(sample: Sample) {
  try {
    const data = new Uint8Array(await sampleData(sample));
    const ext = (/\.([a-z0-9]{2,5})$/i.exec(sample.name)?.[1] ?? 'wav').toLowerCase();
    await saveFile(data, sample.name, ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : 'application/octet-stream', 'public.audio');
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Save a project and the audio of every sample it uses as one ".loopvx" file. */
export async function exportProjectFile(project: Project) {
  const ids = usedSampleIds(project);
  const packed: PackedSample[] = [];
  const missing: string[] = [];
  // Audio the device cache no longer holds is fetched from Drive, and nothing is trimmed while the backup reads it: a recording or an
  // AI vocal (no original Drive file) left out here would be lost from the backup.
  const unpin = pinAudio(ids);
  try {
    for (const sample of getState().samples.filter((x) => ids.has(x.id))) {
      try {
        packed.push({ sample, data: new Uint8Array(await sampleData(sample)) });
      } catch {
        missing.push(sample.name);
      }
    }
  } finally {
    unpin();
  }
  if (missing.length) toast(`Ohne Audio gesichert: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ' …' : ''}`, 'error');
  try {
    await saveFile(packProject(project, packed), `${fileSafe(project.name, 'samplevx')}.loopvx`, 'application/zip', 'public.zip-archive');
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Open a ".loopvx" file: its samples join the library, the project opens (as a copy if it already exists here). */
export async function importProjectFile() {
  try {
    const picked = await pickFile();
    if (!picked) return;
    const { project, samples } = unpackProject(new Uint8Array(picked.data));
    const have = new Set(getState().samples.map((x) => x.id));
    for (const { sample, data } of samples) {
      if (have.has(sample.id)) continue;
      if (!data.length) {
        await db.putSample({ ...sample, uri: undefined }); // Drive sample without audio: fetched when it is first played
        continue;
      }
      const ext = (/\.([a-z0-9]{2,5})$/i.exec(sample.name)?.[1] ?? 'wav').toLowerCase();
      await storeSampleAudio(sample, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer, ext);
    }
    setSamples(await db.getSamples());
    const exists = (await db.getProjects()).some((x) => x.id === project.id);
    const opened = exists ? { ...project, id: uid(), name: `${project.name} (Kopie)` } : project;
    const saved = { ...opened, updatedAt: Date.now() };
    await db.putProject(saved);
    await openProject(saved);
    toast(`„${saved.name}“ geöffnet${samples.length ? ` (${samples.length} Samples)` : ''}.`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Save a copy of a project next to it and open the copy (e.g. to try the AI arrangement without touching the original). */
export async function duplicateProject(project: Project) {
  try {
    const copy = copyProject(project);
    await db.putProject(copy);
    await openProject(copy);
    toast(`„${copy.name}“ angelegt und geöffnet.`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

// ---------------- MIDI ----------------

/** A new, empty MIDI clip (4 bars) on a track at the playhead, selected and opened in the piano roll. */
export function createMidiClipOnTrack(trackId: string) {
  const track = getState().project.tracks.find((t) => t.id === trackId);
  if (!track || trackKind(track) !== 'midi') {
    toast('Das ist eine Audio-Spur. Lege eine MIDI-Spur an (Spur + MIDI) oder ändere den Spurtyp einer leeren Spur.');
    return;
  }
  const clip = createMidiClip(Math.floor(getState().cursor), 4);
  updateProject((p) => addClip(p, trackId, clip));
  setState({ selectedClipId: clip.id, selectedTrackId: trackId, panel: 'piano' });
}

/** Load a .mid file as a MIDI clip on a track at the playhead (all its tracks and channels merged). */
export async function importMidiToTrack(trackId: string) {
  try {
    const picked = await pickFile();
    if (!picked) return;
    const { notes, lengthBars } = readMidiFile(new Uint8Array(picked.data));
    if (!notes.length) {
      toast('In der MIDI-Datei sind keine Noten.', 'error');
      return;
    }
    const clip = { ...createMidiClip(Math.floor(getState().cursor), lengthBars), notes };
    updateProject((p) => addClip(p, trackId, clip));
    setState({ selectedClipId: clip.id, selectedTrackId: trackId, panel: 'piano' });
    toast(`${notes.length} Noten aus „${picked.name}“ importiert.`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/**
 * A .mid dropped from the desktop: a MIDI clip on the track it was dropped on (a MIDI track), else the selected MIDI track,
 * else a new MIDI track (always, with `newTrack`); at `bar` (the drop point) or the playhead.
 */
export function dropMidiData(name: string, data: ArrayBuffer, trackId?: string, bar?: number, newTrack = false) {
  const { notes, lengthBars } = readMidiFile(new Uint8Array(data));
  if (!notes.length) return toast('In der MIDI-Datei sind keine Noten.', 'error');
  const { project, selectedTrackId } = getState();
  const midi = (id?: string | null) => project.tracks.find((t) => t.id === id && trackKind(t) === 'midi');
  const target = newTrack ? undefined : (midi(trackId) ?? midi(selectedTrackId));
  const clip = { ...createMidiClip(Math.floor(bar ?? getState().cursor), lengthBars), notes };
  const label = name.replace(/\.[a-z0-9]+$/i, '');
  if (target) {
    updateProject((p) => addClip(p, target.id, clip));
    setState({ selectedClipId: clip.id, selectedTrackId: target.id });
  } else {
    const track = { ...createMidiTrack(project.sceneCount, label), clips: [clip] };
    updateProject((p) => ({ ...p, tracks: [...p.tracks, track] }));
    setState({ selectedClipId: clip.id, selectedTrackId: track.id });
  }
  toast(`${notes.length} Noten aus „${name}“ importiert.`);
}

/** Save a MIDI clip as a .mid file (for Ableton, Serum and co.). */
export async function exportMidiClip(clip: Clip, name: string) {
  try {
    const { project } = getState();
    const file = writeMidiFile(clip.notes ?? [], { bpm: project.bpm, lengthBars: clip.length, name });
    await saveFile(file, `${fileSafe(project.name, 'samplevx')} ${fileSafe(name, 'MIDI')}.mid`, 'audio/midi', 'public.midi-audio');
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Web: download through a link. Native: write to the cache and open the share sheet. */
async function saveFile(data: Uint8Array, name: string, mimeType: string, uti: string) {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mimeType }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(data);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name, UTI: uti });
}

/** Like `saveFile` for a file that comes in chunks: the browser builds its Blob from them without joining them first. */
async function saveParts(parts: Uint8Array[], name: string, mimeType: string, uti: string) {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob(parts as BlobPart[], { type: mimeType }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  await saveFile(joinParts(parts), name, mimeType, uti);
}

/** A sample dropped on a MIDI track's instrument: the sampler takes it (or replaces the instrument), one undo step, played once. */
export function loadSampleIntoSampler(trackId: string, sampleId: string) {
  const { project, samples } = getState();
  const track = project.tracks.find((t) => t.id === trackId);
  const sample = samples.find((x) => x.id === sampleId);
  if (!track || !sample) return;
  if (trackKind(track) !== 'midi') return toast('Der Sampler sitzt auf MIDI-Spuren: zieh das Sample auf eine MIDI-Spur.');
  if (track.synth?.wave === 'kickbuilder') {
    // A Kick Builder keeps its layers: the sample fills the layer of its type (else the first empty one, else Body).
    const synth = track.synth;
    const type = sampleTypeOf(sample);
    const part = KICK_PARTS.find((k) => KICK_PART_TYPE[k] === type) ?? KICK_PARTS.find((k) => !kickLayerOf(synth, k).sampleId) ?? 'body';
    updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, synth: t.synth && withKickLayer(t.synth, part, { sampleId, muted: false }) })));
    toast(`${sample.name.replace(/\.[a-z0-9]+$/i, '')} → Kick Builder ${KICK_PART_LABEL[part]} auf ${track.name}`);
    return;
  }
  updateProject((p) => mapTrack(p, trackId, (t) => withSamplerSample(t, sampleId)));
  const synth = getState().project.tracks.find((t) => t.id === trackId)?.synth;
  if (synth) void engine.previewNote(synth, synth.sampleRoot ?? 60);
  toast(`${sample.name.replace(/\.[a-z0-9]+$/i, '')} → Sampler auf ${track.name}`);
}

export interface AuditionInfo {
  bpm?: number;
  /** The tempo was found just now by listening (and stored on the sample). */
  detected: boolean;
}

/**
 * Audition a library sample in the project tempo, like Live's browser: a loop without a tempo is measured first (confident
 * results are stored on the sample, so the next clip warps right too), then it plays warped and, while the song runs, joins
 * on the next bar.
 */
export async function auditionSample(sample: Sample): Promise<AuditionInfo> {
  let current = sample;
  let detected = false;
  // Library rows read loop/shot from the length; samples without one (Drive imports) showed "Loop" until first played.
  if (current.duration === undefined) {
    const length = await engine.loadBuffer(sample.id).then((b) => b.duration).catch(() => undefined);
    if (length) {
      current = { ...(getState().samples.find((x) => x.id === sample.id) ?? sample), duration: length };
      await upsertSample(current);
    }
  }
  if (!current.bpm && current.category !== 'vocal' && (current.duration === undefined || current.duration > 1.2)) {
    const guess = await detectSampleTempo(current).catch(() => null);
    if (guess && guess.confidence >= (guess.source === 'loop' ? 0.35 : 0.5)) {
      current = { ...(getState().samples.find((x) => x.id === sample.id) ?? sample), bpm: guess.bpm };
      await upsertSample(current);
      detected = true;
    }
  }
  await engine.preview(current, getState().project.bpm);
  return { bpm: current.bpm, detected };
}

/**
 * "Tonart nach Kick": measures the tuned fundamental of the project's kick loop (the first audio clip on a kick track, else on the selected
 * track), sets the project key to it and moves the pitched MIDI tracks along (`matchKey`). One undo step.
 */
export async function matchKeyToKick() {
  try {
    const { project, samples, selectedTrackId } = getState();
    const byId = new Map(samples.map((x) => [x.id, x]));
    const kickClip = (t: Track) => t.clips.find((c) => c.sampleId && !c.notes);
    const track = project.tracks.find((t) => t.id === selectedTrackId && kickClip(t)) ?? project.tracks.find((t) => kickClip(t) && (t.category === 'kick' || byId.get(kickClip(t)!.sampleId)?.category === 'kick'));
    const clip = track && kickClip(track);
    if (!clip) return toast('Keine Kick-Spur mit Audio gefunden: wähle eine Spur mit dem Kick-Loop.', 'error');
    toast('Messe den Grundton der Kick …');
    const buffer = await engine.loadBuffer(clip.sampleId);
    const root = lowRoot(buffer.getChannelData(0), buffer.sampleRate);
    if (!root || root.strength < 3) return toast('In der Kick ist kein klarer Grundton zu hören (kein Rumble). Stell die Tonart von Hand ein.', 'error');
    // From the project as it is now, not the snapshot before the kick loaded: edits made meanwhile stay. updateProject records the one undo step.
    // Another project opened while the kick loaded: its tracks must not move by this project's kick.
    if (getState().project.id !== project.id) return;
    const types = new Map(getState().samples.map((x) => [x.id, x]));
    const typeOf = (id: string) => {
      const sample = types.get(id);
      return sample && sampleTypeOf(sample);
    };
    let out!: ReturnType<typeof matchKey>;
    updateProject((p) => (out = matchKey(p, root.pitchClass, typeOf)).project);
    const move = out.shift ? `, ${out.moved} MIDI-Spur(en) um ${out.shift > 0 ? '+' : ''}${out.shift} Halbtöne verschoben` : '';
    toast(`Kick-Grundton ${root.name} (${root.cents > 0 ? '+' : ''}${root.cents} ct): Tonart ${out.key}${move}.`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Bars of audio the melody detection reads at most (about a minute and a half at 155 BPM): longer parts take too long on a phone. */
const MELODY_MAX_BARS = 64;

/**
 * Audio → MIDI (issue #63): the selected audio clip becomes a MIDI clip at the same place on a new MIDI track right below (notes snapped
 * to 16ths, the pitch moved like the clip plays it); the audio clip stays as it is. One undo step. `mode` 'melody' reads one line (lead, synth stem), 'chords' reads several pitches at once (stabs, pads, chord loops),
 * 'auto' runs the chord analysis and takes chords when most of its pieces hold two or more pitches, else the melody.
 */
export async function audioClipToMidi(mode: MidiMode = 'auto') {
  try {
    const { project, selectedClipId, samples } = getState();
    const found = selectedClipId ? findClip(project, selectedClipId) : null;
    if (!found || found.clip.notes) return toast('Wähle einen Audio-Clip mit einer Melodie (Lead-Loop oder Synth-Stem).');
    const { clip, track } = found;
    const sample = samples.find((x) => x.id === clip.sampleId);
    if (!sample) return toast('Das Sample des Clips ist nicht in der Library.', 'error');
    toast(mode === 'chords' ? 'Erkenne die Akkorde …' : mode === 'melody' ? 'Erkenne die Melodie …' : 'Erkenne Melodie oder Akkorde …');
    const buffer = await engine.loadBuffer(sample.id);
    // The analysis blocks the thread for seconds on long loops; a cached buffer resolves at once, so give the toast a frame first.
    await new Promise((r) => setTimeout(r, 30));
    const nativeSpb = secondsPerBar(sample.bpm ?? project.bpm);
    const sampleBars = buffer.duration / nativeSpb;
    const loopBars = sample.bpm ? sampleLengthBars(buffer.duration, project.bpm, sample.bpm) : sampleBars;
    // A loop is read whole and repeated over the clip; a longer file only from the clip's offset on.
    const whole = loopBars <= MELODY_MAX_BARS;
    const from = whole ? 0 : clip.offset % loopBars;
    const bars = whole ? loopBars : Math.min(MELODY_MAX_BARS, clip.length, sampleBars - from);
    const a = Math.floor(from * nativeSpb * buffer.sampleRate);
    const b = Math.min(buffer.length, Math.ceil((from + bars) * nativeSpb * buffer.sampleRate));
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).subarray(a, b));
    const mono = channels.length === 1 ? channels[0] : channels[0].map((v, i) => (v + channels[1][i]) / 2);
    // Chords: pieces at least half a 16th of the sample's own tempo apart (a loop is quantised; closer peaks are one attack).
    const chordEvents = mode === 'melody' ? [] : chordNotes(mono, buffer.sampleRate, { minGap: nativeSpb / 32 });
    const used = pickMode(mode, polyphony(chordEvents));
    const events = used === 'chords' ? chordEvents : melodyNotes(mono, buffer.sampleRate);
    const notes = clipMelody(
      events,
      {
        nativeSpb,
        analysedFrom: from,
        loopBars: whole ? loopBars : 0,
        offsetBars: clip.offset,
        lengthBars: clip.length,
        semitones: clipSemitones(clip.pitch, sample.warp, project.bpm, sample.bpm),
      },
      used === 'chords',
    );
    if (!notes.length) return toast(used === 'chords' ? 'Keine Akkorde erkannt (Drums oder Geräusche?).' : 'Keine Melodie erkannt. Das klappt mit einer Melodielinie (Lead, Synth-Stem) oder mit „Als Akkorde“, nicht mit Drums.', 'error');
    const label = sample.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 24);
    const midiTrack = applyPreset(createMidiTrack(project.sceneCount, `${label} ${used === 'chords' ? 'Akkorde' : 'MIDI'}`), presetById(used === 'chords' ? 'chord-stab' : 'tl-classic')!);
    const midiClip = { ...createMidiClip(clip.start, clip.length), notes };
    const made = { ...midiTrack, clips: [midiClip] };
    updateProject((p) => {
      // Right below the source track; at the end when that track was removed while the audio was analysed.
      const found = p.tracks.findIndex((t) => t.id === track.id);
      const at = found < 0 ? p.tracks.length - 1 : found;
      return { ...p, tracks: [...p.tracks.slice(0, at + 1), made, ...p.tracks.slice(at + 1)] };
    });
    setState({ selectedTrackId: made.id, selectedClipId: midiClip.id, panel: 'piano' });
    const what = used === 'chords' ? `${new Set(notes.map((n) => n.start)).size} Akkorde (${notes.length} Noten)` : `${notes.length} Noten als Melodie`;
    toast(`${what} erkannt auf „${made.name}“.${mode === 'auto' ? ` Automatisch als ${used === 'chords' ? 'Akkorde' : 'Melodie'} gelesen; im Clip-Panel kannst du es anders wählen.` : ''} Prüfe sie in der Piano Roll.`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}
