import { engine } from '../audio/engine';
import { midiOut } from '../audio/midiOut';
import { clampChannel, clampOffset, midiOutOf, pickOutput, type MidiPort } from '../audio/midiOutMath';
import { CC_TARGETS, NoteRecorder, applyCc, learnCc, parseMidiMessage, type CcTarget } from './midiIn';
import { midiSupported, openMidi, type MidiHandle } from './midiAccess';
import { mapTrack, trackKind, trackSynth } from './project';
import { db } from '../storage/db';
import { errorText, getState, setCcMap, setState, toast, updateProject } from './store';
import type { MidiOutSettings, Track } from '../types';

let handle: MidiHandle | null = null;

/** A take being played in: where it began on the timeline, the audio-clock time of that bar line, and how much earlier to place notes. */
let take: { rec: NoteRecorder; trackId: string; startBar: number; barStart: number; latencyBars: number } | null = null;

/** Keys held on the controller that play the external instrument: note -> the channel its note on went to. */
const thru = new Map<number, number>();

const setMidi = (patch: Partial<ReturnType<typeof getState>['midi']>) => setState({ midi: { ...getState().midi, ...patch } });

/** Read the ports again (a device was plugged in or pulled) and point the output at the right one. */
function refreshPorts() {
  const outputs = handle?.outputs() ?? [];
  const out = pickOutput(outputs, getState().midi.outPref);
  setMidi({ inputs: handle?.inputs() ?? [], outputs, out });
  const h = handle;
  midiOut.setSender(h && out ? (bytes, delayMs) => h.send(out.id, bytes, delayMs) : null);
}

/** The track the controller plays: the selected MIDI track. */
function playTrack() {
  const { project, selectedTrackId } = getState();
  const track = project.tracks.find((t) => t.id === selectedTrackId);
  return track && trackKind(track) === 'midi' ? track : undefined;
}

function onMessage(data: Uint8Array) {
  const m = parseMidiMessage(data);
  if (m.type === 'other') return;
  const state = getState();
  if (m.type === 'cc') {
    if (state.midi.learn) {
      const target = state.midi.learn;
      setCcMap(learnCc(state.ccMap, m.controller, target));
      setMidi({ learn: null, last: `CC ${m.controller} steuert jetzt ${CC_TARGETS.find((t) => t.id === target)?.label}` });
      return;
    }
    const target = state.ccMap[m.controller];
    const track = state.project.tracks.find((t) => t.id === state.selectedTrackId);
    if (!target || !track) return;
    updateProject((p) => applyCc(p, track.id, target, m.value), { reschedule: false, merge: true });
    return;
  }
  const track = playTrack();
  if (!track) {
    if (m.type === 'noteOn') setMidi({ last: 'Wähle eine MIDI-Spur aus, dann spielt das Keyboard sie.' });
    return;
  }
  // A track that plays an external instrument passes the keys on to it (and only also plays its own sound when that is on).
  const out = midiOutOf(track);
  if (m.type === 'noteOn') {
    setMidi({ last: `Note ${m.note} auf „${track.name}“` });
    if (out && midiOut.connected) {
      thru.set(m.note, out.channel);
      midiOut.noteOn(out.channel, m.note, m.velocity);
    }
    if (!out || out.internal) void engine.liveNoteOn(state.project, track, m.note, m.velocity);
    if (take && take.trackId === track.id && engine.contextTime() >= take.barStart - 0.02) take.rec.noteOn(m.note, m.velocity, engine.position() - take.latencyBars);
  } else {
    const channel = thru.get(m.note);
    if (channel !== undefined) {
      thru.delete(m.note);
      midiOut.noteOff(channel, m.note);
    }
    engine.liveNoteOff(m.note);
    if (take && take.trackId === track.id) take.rec.noteOff(m.note, engine.position() - take.latencyBars);
  }
}

/** Connect the controllers and the outputs (asks the browser for permission). Remembers the choice for the next start. */
export async function enableMidi() {
  if (handle) return;
  try {
    // Opened inside a tap in the panel: also starts the audio so played notes can sound.
    await engine.unlock().catch(() => undefined);
    handle = await openMidi(onMessage, refreshPorts);
    setMidi({ enabled: true, last: '' });
    refreshPorts();
    void db.setKv('midiEnabled', true);
  } catch (e) {
    handle = null;
    midiOut.setSender(null);
    setMidi({ enabled: false, inputs: [], outputs: [], out: null });
    toast(errorText(e), 'error');
  }
}

export function disableMidi() {
  midiOut.releaseHeld();
  midiOut.setSender(null);
  thru.clear();
  handle?.close();
  handle = null;
  engine.liveAllOff();
  setMidi({ enabled: false, inputs: [], outputs: [], out: null, learn: null });
  void db.setKv('midiEnabled', false);
}

/** At start: note whether this build can do MIDI and reconnect when it was on last time. */
export async function bootMidi() {
  const supported = midiSupported();
  const [pref, offset] = await Promise.all([db.getKv<MidiPort | null>('midiOutPort'), db.getKv<number>('midiOutOffsetMs')]);
  const outOffsetMs = clampOffset(typeof offset === 'number' ? offset : 0);
  midiOut.setOffset(outOffsetMs);
  setMidi({ supported, outOffsetMs, outPref: pref && typeof pref.id === 'string' && typeof pref.name === 'string' ? { id: pref.id, name: pref.name } : null });
  if (supported && (await db.getKv<boolean>('midiEnabled'))) await enableMidi();
}

export function startLearn(target: CcTarget | null) {
  setMidi({ learn: target, last: target ? `Bewege jetzt einen Regler für ${CC_TARGETS.find((t) => t.id === target)?.label} …` : '' });
}

// ---------------------------------------------------------------- MIDI output (external instruments)

/** Send to this output from now on; null = pick one automatically. A per-device preference. */
export function chooseMidiOutput(port: MidiPort | null) {
  setMidi({ outPref: port });
  void db.setKv('midiOutPort', port);
  refreshPorts();
}

/** Shift the sent notes against the audio: negative = earlier (a synth that answers late), positive = later. */
export function setMidiOutOffset(ms: number) {
  const outOffsetMs = clampOffset(ms);
  midiOut.setOffset(outOffsetMs);
  setMidi({ outOffsetMs });
  void db.setKv('midiOutOffsetMs', outOffsetMs);
}

/** A short C3 on `channel`, to hear that the cable, the port and the channel are right. */
export function testMidiOutput(channel = 1) {
  if (!midiOut.connected) {
    toast(getState().midi.enabled ? 'Kein MIDI-Ausgang gefunden. Stecke das Gerät an (USB) oder verbinde es per Bluetooth.' : 'Schalte zuerst MIDI ein.');
    return;
  }
  midiOut.tap(clampChannel(channel), 60, 0.8, 300);
}

/** Every note off on all channels: for a note that hangs. */
export function midiPanic() {
  thru.clear();
  midiOut.panic();
}

/** Change a track's external-instrument settings; switching it on also connects MIDI when that is still off (inside the tap). */
export function setTrackMidiOut(trackId: string, patch: Partial<MidiOutSettings>) {
  updateProject((p) =>
    mapTrack(p, trackId, (t) => {
      const next = { on: false, channel: 1, ...t.midiOut, ...patch };
      return { ...t, midiOut: { ...next, channel: clampChannel(next.channel) } };
    }),
  );
  if (patch.on && !handle && midiSupported()) void enableMidi();
}

/**
 * A note tapped in the piano roll: on the external instrument when the track plays one (through the port, at once), and on the
 * track's own instrument unless that is silenced.
 */
export function hearTrackNote(track: Track, pitch: number) {
  const out = midiOutOf(track);
  if (out && midiOut.connected) midiOut.tap(out.channel, pitch);
  // Without a connected output the built-in sound still answers, so a tap is never silent.
  if (!out || out.internal || !midiOut.connected) void engine.previewNote(trackSynth(track), pitch);
}

let warned = false;

/** Before play: say once when a track is set to an external instrument but nothing is connected (it would simply be silent). */
export function warnMidiOutMissing() {
  if (warned || midiOut.connected) return;
  const track = getState().project.tracks.find((t) => midiOutOf(t));
  if (!track) return;
  warned = true;
  toast(
    !midiSupported()
      ? `„${track.name}“ sendet an ein externes Gerät, aber hier gibt es kein MIDI (am iPhone nur in der installierten App, sonst Chrome am PC).`
      : `„${track.name}“ sendet an ein externes Gerät, aber kein MIDI-Ausgang ist verbunden: Optionen → MIDI.`,
  );
}

// ---------------------------------------------------------------- MIDI takes (used by the record button)

export const midiConnected = () => !!handle && getState().midi.inputs.length > 0;

/** Start collecting the notes played from now on; notes before `barStart` (the count-in) are ignored. */
export function beginNoteTake(trackId: string, startBar: number, barStart: number, latencyBars: number) {
  take = { rec: new NoteRecorder(startBar), trackId, startBar, barStart, latencyBars };
}

/** The notes of the take (held ones closed at `endBar`); null when none is running. */
export function endNoteTake(endBar: number, quantize: boolean) {
  const t = take;
  take = null;
  return t ? { notes: t.rec.finish(endBar - t.latencyBars, quantize), startBar: t.startBar } : null;
}

export const noteTakeRunning = () => !!take;
