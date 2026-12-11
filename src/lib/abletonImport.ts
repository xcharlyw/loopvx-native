import { categoryHint } from '../audio/category';
import type { Clip, Note, Project, Sample, Track } from '../types';
import { createMidiTrack, createProject, createTrack, uid } from './project';

// An arrangement sent from Ableton Live by the LOOPVX Bridge ("An LOOPVX senden", ableton/src/loopvx-live.js `sendset`) turned into a
// SAMPLEVX project: tempo, key, locators as markers, every track with its clips. MIDI clips carry their notes; audio clips find their
// sample in the library by file name (the Bridge sends the clip's file path), the ones not found are listed so the user can import them.

export interface AbletonClip {
  start: number;
  end: number;
  name?: string;
  muted?: boolean;
  /** Audio clips: the file's path on the Mac. */
  file?: string;
  /** Where the clip starts in its content, in beats. */
  startMarker?: number;
  looping?: boolean;
  loopStart?: number;
  loopEnd?: number;
  /** MIDI clips: notes in beats, relative to the content's start. */
  notes?: { pitch: number; time: number; duration: number; velocity: number; mute?: boolean }[];
}

export interface AbletonSet {
  name?: string;
  tempo?: number;
  bpb?: number;
  key?: string | null;
  cues?: { time: number; name: string }[];
  tracks?: { name?: string; midi?: boolean; color?: number; clips?: AbletonClip[] }[];
}

const baseName = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.[a-z0-9]{2,5}$/i, '').trim().toLowerCase();

/** Live's track colour (an RGB integer) as "#rrggbb". */
export function liveHex(color: number | undefined, fallback: string): string {
  const c = Number(color);
  return Number.isFinite(c) && c > 0 ? `#${(c & 0xffffff).toString(16).padStart(6, '0')}` : fallback;
}

/** The notes of a MIDI clip in bars from the clip's start, repeated over the clip when it loops, cut at its end. */
export function clipNotes(c: AbletonClip, bpb: number): Note[] {
  const lengthBeats = c.end - c.start;
  const from = c.looping ? (c.loopStart ?? 0) : (c.startMarker ?? 0);
  const loopLen = c.looping && c.loopEnd !== undefined && c.loopStart !== undefined ? c.loopEnd - c.loopStart : 0;
  const out: Note[] = [];
  for (const n of c.notes ?? []) {
    if (n.mute || !(n.duration > 0)) continue;
    const t0 = n.time - from;
    for (let rep = 0; ; rep++) {
      const t = t0 + rep * loopLen;
      if (t >= lengthBeats - 1e-6 || (rep > 0 && !loopLen)) break;
      if (t >= -1e-6) {
        // a note never rings past the clip's end, nor past the loop end inside a looping clip
        const len = Math.min(n.duration, lengthBeats - t, loopLen ? loopLen - t0 : Infinity);
        out.push({ pitch: Math.max(0, Math.min(127, Math.round(n.pitch))), start: Math.max(0, t) / bpb, length: len / bpb, velocity: Math.max(0.05, Math.min(1, (n.velocity ?? 100) / 127)) });
      }
      if (!loopLen) break;
    }
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** The SAMPLEVX project of a set from Live, the audio files the library did not have, and how many audio clips found their sample. */
export function projectFromAbleton(set: AbletonSet, samples: Sample[]): { project: Project; missing: string[]; matched: number } {
  const bpb = set.bpb && set.bpb > 0 ? set.bpb : 4;
  const tracksIn = (set.tracks ?? []).filter((t) => (t.clips ?? []).length > 0);
  const starts = tracksIn.flatMap((t) => (t.clips ?? []).map((c) => c.start));
  const origin = starts.length ? Math.floor(Math.min(...starts) / bpb) * bpb : 0;
  const byName = new Map<string, Sample>();
  for (const s of samples) if (!byName.has(baseName(s.name))) byName.set(baseName(s.name), s);
  const base = createProject((set.name || 'Aus Ableton').slice(0, 60), Math.round((set.tempo || 150) * 100) / 100, set.key || 'E minor');
  const missing = new Set<string>();
  let matched = 0;
  const tracks: Track[] = tracksIn.map((t) => {
    const name = (t.name || 'Spur').slice(0, 40);
    if (t.midi) {
      const track = createMidiTrack(base.sceneCount, name);
      const clips: Clip[] = (t.clips ?? []).map((c) => ({ id: uid(), sampleId: '', start: (c.start - origin) / bpb, length: (c.end - c.start) / bpb, offset: 0, notes: clipNotes(c, bpb), ...(c.muted ? { muted: true } : {}) }));
      return { ...track, color: liveHex(t.color, track.color), clips };
    }
    const track = createTrack(categoryHint(name) ?? 'other', base.sceneCount, name);
    const clips: Clip[] = [];
    for (const c of t.clips ?? []) {
      const sample = c.file ? byName.get(baseName(c.file)) : undefined;
      if (!sample) {
        if (c.file) missing.add(c.file.split(/[\\/]/).pop()!);
        continue;
      }
      matched++;
      clips.push({ id: uid(), sampleId: sample.id, start: (c.start - origin) / bpb, length: (c.end - c.start) / bpb, offset: Math.max(0, (c.startMarker ?? 0) / bpb), ...(c.muted ? { muted: true } : {}) });
    }
    return { ...track, color: liveHex(t.color, track.color), clips };
  });
  const markers = (set.cues ?? [])
    .filter((c) => c.time >= origin)
    .map((c) => ({ id: uid(), bar: Math.round(((c.time - origin) / bpb) * 4) / 4, name: (c.name || 'Marker').slice(0, 24) }));
  const end = Math.max(8, ...tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)));
  const project: Project = { ...base, tracks: tracks.length ? tracks : base.tracks, ...(markers.length ? { markers } : {}), loop: { enabled: false, start: 0, end: Math.min(end, 8) } };
  return { project, missing: [...missing], matched };
}
