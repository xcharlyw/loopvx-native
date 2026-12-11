import { applyNoteFx } from '../audio/notefx';
import { deviceDef } from '../audio/devices';
import { encodeWav } from '../audio/wav';
import type { Clip, Device, DeviceType, Note, Project, Sample, Track } from '../types';
import { TRANSLATED } from './als/devices';
import { groupMembers, groupOf, trackKind } from './project';
import { notesText } from './sessionNotes';

// Export for Ableton Live: the project's audio without SAMPLEVX effects, the MIDI of every MIDI track as one .mid from bar 1,
// a reference mixdown and a text file with everything that does not travel (tempo, key, markers, faders, the instrument and
// effect settings with the Live device that comes closest). In the set the sampler is a Simpler and EQ, Compressor,
// Saturator, Echo, Reverb, Filter and Utility are Live's own devices with their knobs (`als/devices.ts`). Pure parts only.

/** The Live device that comes closest to each SAMPLEVX device. */
export const LIVE_DEVICE: Record<DeviceType, string> = {
  eq: 'EQ Eight',
  comp: 'Compressor',
  sat: 'Saturator',
  echo: 'Echo',
  reverb: 'Reverb',
  chorus: 'Chorus-Ensemble',
  filter: 'Auto Filter',
  limiter: 'Limiter',
  utility: 'Utility',
  transient: 'Drum Buss (Regler „Transients“)',
  kickstart: 'Kickstart 2 (Plugin) oder Compressor mit Sidechain auf die Kick',
  shaper: 'ShaperBox (Plugin) oder Auto Pan / Auto Filter',
  splice: '(nichts: nur ein Platz für Splice-Sounds)',
  meter: '(nichts: nur eine Anzeige, z. B. Youlean / MiniMeters)',
};

const fileSafe = (name: string, fallback: string) => name.replace(/[^\w\s+.-]/g, ' ').replace(/\s+/g, ' ').trim() || fallback;

/** "03 Synth Lead.wav": the number keeps the track order, the name is safe for every file system. */
export const trackFileName = (index: number, name: string, ext: 'wav' | 'mid'): string => `${String(index + 1).padStart(2, '0')} ${fileSafe(name, 'Spur')}.${ext}`;

/**
 * All notes of a MIDI track from bar 0 of the arrangement, as they sound: the sequencer and the arpeggiator are already applied,
 * every note is cut at the end of its clip, deactivated clips are left out.
 */
export function midiTrackNotes(track: Track): Note[] {
  const fx = { arp: track.arp, seq: track.seq };
  const notes: Note[] = [];
  for (const clip of track.clips) {
    if (clip.muted || !clip.notes) continue;
    for (const n of applyNoteFx(clip.notes, fx, clip.length)) {
      if (n.start >= clip.length - 1e-9) continue;
      notes.push({ ...n, start: n.start + clip.start, length: Math.min(n.length, clip.length - n.start) });
    }
  }
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** The notes of one MIDI clip as they sound (sequencer and arpeggiator applied), relative to the clip start, cut at its end. */
export function clipNotes(track: Track, clip: Clip): Note[] {
  if (!clip.notes) return [];
  return applyNoteFx(clip.notes, { arp: track.arp, seq: track.seq }, clip.length)
    .filter((n) => n.start < clip.length - 1e-9)
    .map((n) => ({ ...n, length: Math.min(n.length, clip.length - n.start) }));
}

/** Live's colour indices that look different from each other, handed out in track order. */
const LIVE_COLORS = [26, 13, 20, 8, 36, 48, 3, 56, 30, 17, 41, 25];
export const liveColor = (index: number): number => LIVE_COLORS[index % LIVE_COLORS.length];

/** What the WAV that `encodeWav` writes holds (16-bit PCM): frames and sample rate, read from its header. */
export function wavInfo(wav: Uint8Array): { frames: number; sampleRate: number } {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const channels = v.getUint16(22, true);
  const sampleRate = v.getUint32(24, true);
  const bytesPerFrame = channels * (v.getUint16(34, true) / 8);
  return { frames: Math.floor((wav.byteLength - 44) / bytesPerFrame), sampleRate };
}

/**
 * Frames and rate of a WAV, read chunk by chunk (library files often carry extra chunks before "data").
 * Null when the bytes are not a WAV or the length cannot be read from the file itself. Saved metadata is never used.
 */
export function audioFileInfo(bytes: Uint8Array): { frames: number; sampleRate: number } | null {
  const tag = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  if (bytes.length >= 12 && tag(0) === 'RIFF' && tag(8) === 'WAVE') {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let rate = 0;
    let frameBytes = 0;
    for (let at = 12; at + 8 <= bytes.length; ) {
      const size = v.getUint32(at + 4, true);
      if (tag(at) === 'fmt ' && at + 24 <= bytes.length) {
        rate = v.getUint32(at + 12, true);
        frameBytes = v.getUint16(at + 20, true);
      } else if (tag(at) === 'data' && rate && frameBytes) {
        const frames = Math.floor(Math.min(size, bytes.length - at - 8) / frameBytes);
        return frames > 0 ? { frames, sampleRate: rate } : null;
      }
      at += 8 + size + (size % 2);
    }
  }
  return null;
}

/** PCM a decoder hands back for a sampler file that is not a readable WAV. */
export interface SamplerPcm {
  sampleRate: number;
  channels: Float32Array[];
}

/**
 * The file a Simpler gets, and the length its sample end and loop points must use.
 * A readable WAV is kept and measured from its own data. Anything else (mp3, aif, a WAV whose length cannot be read)
 * is decoded and written as 16-bit WAV. `Sample.duration` is not an input: a missing or wrong saved length cannot
 * make the Simpler silent or cut the sample short.
 */
export async function samplerAudioForLive(bytes: Uint8Array, decode: (bytes: Uint8Array) => Promise<SamplerPcm>): Promise<{ bytes: Uint8Array; frames: number; sampleRate: number; converted: boolean }> {
  const header = audioFileInfo(bytes);
  if (header) return { bytes, frames: header.frames, sampleRate: header.sampleRate, converted: false };
  const pcm = await decode(bytes);
  const frames = pcm.channels[0]?.length ?? 0;
  if (!pcm.sampleRate || frames < 1 || pcm.channels.some((c) => c.length < frames)) throw new Error('Sample ohne lesbare Länge');
  const wav = new Uint8Array(encodeWav({ sampleRate: pcm.sampleRate, channels: pcm.channels }));
  const info = wavInfo(wav);
  if (info.frames < 1 || !info.sampleRate) throw new Error('Sample ohne lesbare Länge');
  return { bytes: wav, frames: info.frames, sampleRate: info.sampleRate, converted: true };
}

/**
 * Whether a track has SAMPLEVX effects that deserve a "wet" version next to the dry one: a device that is on, the DJ filter, drive,
 * a reverb or delay send, the pump or automation. A pan alone is not a plugin.
 */
export function hasEffects(track: Track): boolean {
  const fx = track.fx;
  return !!(fx?.filter || fx?.drive || fx?.reverb || fx?.delay || fx?.pump || (track.devices ?? []).some((d) => d.on && d.type !== 'splice') || track.automation?.length);
}

/**
 * The project for the wet render of one track: its effects, sends, pump and automation stay, the fader and the pan do not (Live's
 * mixer carries them). A sidechain source is kept silent (volume 0) so the pump still ducks on its hits, not on every beat.
 */
export function wetProject(project: Project, track: Track): Project {
  const mine: Track = { ...track, clips: track.clips.filter((c) => !c.muted), volume: 1, muted: false, solo: false, fx: track.fx ? { ...track.fx, pan: 0 } : undefined };
  const source = track.fx?.pumpFrom ? project.tracks.find((t) => t.id === track.fx?.pumpFrom && t.id !== track.id) : undefined;
  const silent: Track[] = source ? [{ ...source, clips: source.clips.filter((c) => !c.muted), volume: 0, muted: false, solo: false, devices: undefined, automation: undefined, fx: undefined }] : [];
  return { ...project, tracks: [mine, ...silent], master: undefined };
}

/** A track that has something to export: at least one clip that is not deactivated. */
export const exportableTracks = (project: Project): Track[] => project.tracks.filter((t) => t.clips.some((c) => !c.muted));

const dbText = (volume: number) => (volume <= 0.0005 ? '-inf dB' : `${(20 * Math.log10(volume)).toFixed(1)} dB`);

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Ableton's naming: 60 = C3. */
export const noteName = (pitch: number): string => `${NOTE_NAMES[((Math.round(pitch) % 12) + 12) % 12]}${Math.floor(Math.round(pitch) / 12) - 2}`;

/** The file name a sampler's sample gets in the export. `asWav` forces ".wav" after a non-WAV was decoded. */
export function samplerFileName(sample: Pick<Sample, 'name'>, asWav = false): string {
  const ext = asWav ? 'wav' : (/\.([a-z0-9]{2,5})$/i.exec(sample.name)?.[1]?.toLowerCase() ?? 'wav');
  return `${fileSafe(sample.name.replace(/\.[a-z0-9]{2,5}$/i, ''), 'Sample')}.${ext}`;
}

/**
 * A sampler file name that is not already used in this export. "Kick.wav" taken becomes "Kick (2).wav", then "Kick (3).wav".
 * Compared without case, because the ZIP is unpacked on a case-insensitive disk. A decoded mp3 and a wav of the same name
 * would otherwise both land on Samples/Sampler/Kick.wav and one Simpler would play the wrong file.
 */
export function uniqueSamplerName(name: string, used: Iterable<string>): string {
  const taken = new Set([...used].map((n) => n.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  let next = `${base} (${n})${ext}`;
  while (taken.has(next.toLowerCase())) next = `${base} (${++n})${ext}`;
  return next;
}

/** The sample a MIDI track's sampler plays, or undefined (other instruments, or the sample is gone). */
export const samplerSample = <T extends Pick<Sample, 'id'>>(track: Track, samples: T[]): T | undefined => (track.synth?.wave === 'sample' ? samples.find((x) => x.id === track.synth?.sampleId) : undefined);

/** The instrument of a MIDI track in a few words, for the info file. `fileName` is the file actually written under Samples/Sampler. */
export function instrumentText(track: Track, samples: Pick<Sample, 'id' | 'name'>[], simpler = false, fileName?: string): string {
  const s = track.synth;
  if (!s) return 'kein Instrument gesetzt';
  if (s.wave === 'kit909') return '909-Drum-Maschine (Noten wie im Drum Rack: Kick C1 = 36, Snare D1, Clap D#1, Hats F#1/A#1)';
  if (s.wave === 'kick') return 'synthetischer Kick';
  if (s.wave === 'noise') return 'Rauschen durch einen Hochpass (Hats, Snares, Riser)';
  if (s.wave === 'sample') {
    const sample = samples.find((x) => x.id === s.sampleId);
    if (!sample) return 'Sampler (das Sample ist nicht mehr in der Library)';
    const file = fileName ?? samplerFileName(sample);
    const extra = [`Grundton ${noteName(s.sampleRoot ?? 60)}`, s.tune ? `${s.tune > 0 ? '+' : ''}${s.tune} Cent` : '', s.gainDb ? `${s.gainDb > 0 ? '+' : ''}${s.gainDb} dB` : '', s.oneShot ? 'One-Shot' : ''].filter(Boolean).join(', ');
    if (simpler) return `Sampler mit „${sample.name}“ (${extra}): im Set als Simpler mit diesem Sample und diesen Einstellungen (Datei: Samples/Sampler/${file}).`;
    return `Sampler mit „${sample.name}“ (Datei: Samples/Sampler/${file}; ${extra}). Zieh die Datei auf die MIDI-Spur, Live macht einen Simpler daraus: sein Grundton ist ebenfalls C3, bei One-Shot den Modus „One-Shot“ wählen.`;
  }
  const parts = [`Oszillator ${s.wave}`];
  if (s.tableA) parts.push(`Wavetable ${s.tableA}`);
  if (s.unison && s.unison > 1) parts.push(`Unison ${s.unison}`);
  parts.push(`Filter ${Math.round(s.cutoff)} Hz`);
  return `${parts.join(', ')} (in der Set-Spur „… (Audio)“ als Audio mitgeliefert)`;
}

/** Devices the export put into the .als (`written`) and the ones it left out (`skipped`). */
export interface ExportedDevices {
  written: Device[];
  skipped: Device[];
}

/** What the Ableton export actually wrote, so Projekt-Info.txt does not claim a device is in the set when it is not. */
export interface InfoExport {
  tracks?: ReadonlyMap<string, ExportedDevices>;
  master?: ExportedDevices;
  /** Sample id → file name actually written under Samples/Sampler. */
  samplerNames?: ReadonlyMap<string, string>;
}

/** One device in the info file. "im Set" only when that device's XML was written into the .als. */
export function deviceHint(d: Device, inSet = false): string {
  const name = `${deviceDef(d.type).label}${d.on ? '' : ' (aus)'}`;
  const live = TRANSLATED[d.type];
  if (inSet && live) return `${name} → im Set als ${live}${d.on ? '' : ' (ausgeschaltet)'}, Regler übernommen`;
  if (d.type === 'meter' || d.type === 'splice') return `${name} → ${LIVE_DEVICE[d.type]}`;
  if (live) return `${name} → nicht ins Set geschrieben, selbst einsetzen: ${live}`;
  return `${name} → nicht übersetzt, selbst einsetzen: ${LIVE_DEVICE[d.type]}`;
}

/** Device lines from the devices that were written and, separately, the ones that were not. Without `exported`, nothing is claimed as in the set. */
export function deviceReportLines(devices: Device[] | undefined, exported?: ExportedDevices): string[] {
  const written = exported?.written ?? [];
  const writtenIds = new Set(written.map((d) => d.id));
  const skipped = (exported ? exported.skipped : (devices ?? []).filter((d) => !writtenIds.has(d.id))).filter((d) => d.type !== 'meter' && d.type !== 'splice');
  const out: string[] = [];
  for (const d of written) out.push(deviceHint(d, true));
  for (const d of devices ?? []) {
    if ((d.type === 'meter' || d.type === 'splice') && !writtenIds.has(d.id)) out.push(deviceHint(d));
  }
  if (skipped.length) {
    out.push('Nicht ins Set übernommen:');
    for (const d of skipped) out.push(deviceHint(d));
  }
  return out;
}

/** What the track's own effects and sends were, and what to put into Live for them. Device lines come from `exported`. */
export function trackEffectHints(track: Track, exported?: ExportedDevices): string[] {
  const out: string[] = [];
  const fx = track.fx;
  if (fx?.filter) out.push(`DJ-Filter ${fx.filter < 0 ? 'Tiefpass' : 'Hochpass'} ${Math.round(Math.abs(fx.filter) * 100)} % → Auto Filter`);
  if (fx?.drive) out.push(`Drive ${Math.round(fx.drive * 100)} % → Saturator`);
  if (fx?.reverb) out.push(`Hall-Send ${Math.round(fx.reverb * 100)} % → Send an eine Return-Spur mit Reverb`);
  if (fx?.delay) out.push(`Delay-Send ${Math.round(fx.delay * 100)} % → Send an eine Return-Spur mit Echo`);
  if (fx?.pump) out.push(`Pump ${Math.round(fx.pump * 100)} % (${fx.pumpFrom ? 'auf eine andere Spur' : 'auf jeden Beat'}) → ${LIVE_DEVICE.kickstart}`);
  out.push(...deviceReportLines(track.devices, exported));
  if (track.automation?.length) out.push(`Automation (${track.automation.map((a) => a.param).join(', ')}) wird nicht mit exportiert`);
  return out;
}

/** Everything that does not travel in the files, as plain German text. */
export function projectInfoText(project: Project, samples: Pick<Sample, 'id' | 'name'>[], files: { track: Track; file: string }[], problems: string[] = [], simplerTracks: ReadonlySet<string> = new Set(), facts: InfoExport = {}): string {
  const lines: string[] = [];
  lines.push(`${project.name}`, '', `Tempo: ${project.bpm} BPM, 4/4`, `Tonart: ${project.key}${project.scale ? `, Skala ${project.scale}` : ''}`, '');
  if (project.markers?.length) {
    lines.push('Marker (Locators):');
    for (const m of [...project.markers].sort((a, b) => a.bar - b.bar)) lines.push(`  Takt ${Math.floor(m.bar) + 1}: ${m.name}`);
    lines.push('');
  }
  lines.push('Spuren:');
  for (const { track, file } of files) {
    const midi = trackKind(track) === 'midi';
    lines.push('', `${file}  (${midi ? 'MIDI' : 'Audio'})`);
    lines.push(`  Name in SAMPLEVX: ${track.name}`, `  Lautstärke: ${dbText(track.volume)}${track.fx?.pan ? `, Pan ${track.fx.pan < 0 ? 'L' : 'R'} ${Math.round(Math.abs(track.fx.pan) * 100)} %` : ''}`);
    if (midi) lines.push(`  Instrument: ${instrumentText(track, samples, simplerTracks.has(track.id), track.synth?.sampleId ? facts.samplerNames?.get(track.synth.sampleId) : undefined)}`);
    if (hasEffects(track)) lines.push(`  Wet-Version (mit den SAMPLEVX-Effekten, in Live stummgeschaltet): ${file.replace(/\.(wav|mid)$/, midi ? ' Audio wet.wav' : ' wet.wav')}`);
    if (midi && (track.seq?.on || track.arp?.on)) lines.push(`  ${track.seq?.on ? 'Sequencer' : 'Arpeggiator'} ist schon in die Noten eingerechnet: in Live keinen eigenen Arpeggiator davorsetzen.`);
    for (const hint of trackEffectHints(track, facts.tracks?.get(track.id))) lines.push(`  - ${hint}`);
    const group = groupOf(project, track);
    if (group) lines.push(`  Gehört zur Gruppe „${group.name}“ (siehe unten).`);
  }
  const groups = project.tracks.filter((t) => trackKind(t) === 'group');
  if (groups.length) {
    lines.push('', 'Gruppen (in Live selbst gruppieren: Spuren markieren, Cmd+G):');
    for (const g of groups) {
      lines.push(`  - „${g.name}“: ${groupMembers(project, g.id).map((m) => m.name).join(', ') || 'leer'}; Lautstärke ${dbText(g.volume)}`);
      // A group is not a track in the set, so none of its devices were written.
      for (const hint of trackEffectHints(g)) lines.push(`      ${hint}`);
    }
    lines.push('  Die Effekte und der Fader einer Gruppe stecken nur im „Referenz Mixdown.wav“, nicht in den einzelnen Spurdateien.');
  }
  if (problems.length) {
    lines.push('', 'NICHT EXPORTIERT / PROBLEME:');
    for (const p of problems) lines.push(`  - ${p}`);
  }
  const masterLines = deviceReportLines(project.master?.devices, facts.master);
  if (masterLines.length) {
    lines.push('', 'Master-Effekte:');
    for (const hint of masterLines) lines.push(`  - ${hint}`);
  }
  // the project's checklist (SESSION NOTES) travels with the export, so it is in front of you in Live
  if (project.notes) lines.push('', notesText(project.notes, project));
  return lines.join('\n') + '\n';
}

export function readmeText(project: Project, bars: number, folder: string): string {
  return `${project.name} für Ableton Live 12

So geht es:
1. ZIP entpacken. Im Ordner „${folder}“ liegt „${project.name.replace(/[^\w\s+.-]/g, ' ').replace(/\s+/g, ' ').trim() || 'samplevx'}.als“: mit Doppelklick in Live 12 öffnen. Den Ordner nicht umbenennen oder verschieben, die Audiodateien liegen in „Samples/Imported“.
2. Im Set sind schon da: Tempo ${project.bpm} BPM, alle Spuren mit Name, Lautstärke und Pan, die Clips an ihrer Stelle (${Math.ceil(bars)} Takte), die MIDI-Noten, die Marker und die zwei Sends (A Reverb, B Delay) mit dem Hall- und Delay-Anteil aus SAMPLEVX.
   - Effekte: EQ, Compressor, Saturator, Echo, Reverb, Filter und Utility aus SAMPLEVX sind im Set schon Live-Geräte (EQ Eight, Compressor, Saturator, Echo, Reverb, Auto Filter, Utility) mit den Reglern aus SAMPLEVX, auch auf dem Master. Was Live so nicht hat (Transient Shaper, Kickstart, ShaperBox, Chorus, Limiter), steht in „Projekt-Info.txt“ mit dem Gerät, das du selbst einsetzen kannst.
   - Audiospuren: die Audiodatei ohne SAMPLEVX-Effekte („dry“), die Effekte als Live-Geräte dahinter. Hatte eine Spur Effekte, steht dahinter zusätzlich eine stummgeschaltete Spur „… (wet)“ mit dem Klang inklusive Effekten, Hall- und Delay-Anteil (ohne Lautstärke und Pan): zum Vergleichen oder falls du den SAMPLEVX-Klang behalten willst.
   - Sampler-Spuren: die MIDI-Spur spielt einen Simpler mit dem Sample aus „Samples/Sampler“ (Grundton, Tune, Lautstärke, One-Shot, Hüllkurve und Filter aus SAMPLEVX), die Effekte dahinter. Die Audiospur „… (Audio)“ dahinter ist zum Vergleichen da und ausgeschaltet.
   - Andere MIDI-Spuren (Synth, Drums): mit Noten (Sequencer und Arpeggiator sind schon eingerechnet), aber ohne Instrument, denn den SAMPLEVX-Synth gibt es in Live nicht. Damit du es hörst, steht direkt dahinter eine Audiospur „… (Audio)“ mit dem SAMPLEVX-Klang dieser Spur und den Effekten als Live-Geräte. Willst du stattdessen ein Ableton-Instrument (Wavetable, Operator, Serum 2 …): Instrument auf die MIDI-Spur ziehen und die Audiospur „(Audio)“ ausschalten.
3. „Referenz Mixdown.wav“ ist der fertige Mix aus SAMPLEVX mit allen Effekten, zum Vergleichen (nicht im Set).
4. „Projekt-Info.txt“ listet pro Spur Instrument und Effekte aus SAMPLEVX: was im Set schon übersetzt ist und was nicht. Automation, DJ-Filter, Drive und Pump werden nicht übertragen (sie stecken in der Wet-Version).

Falls Live das Set nicht öffnet oder Dateien als fehlend meldet: die Audiodateien liegen in „Samples/Imported“ und die MIDI-Dateien in „MIDI“. Ziehe sie bei Takt 1 in ein neues Set auf ${project.bpm} BPM (die Audiodateien sind schon auf dieses Tempo gedehnt).
`;
}
