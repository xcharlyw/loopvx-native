import type { MelodyNote } from '../audio/pitchTrack';
import type { Note } from '../types';

// Audio to MIDI (issue #63): the melody found in an audio clip's sample, placed as notes of a MIDI clip at the same spot. Pure, tested.

export interface ClipMap {
  /** Seconds per bar of the sample itself (its own tempo): sample time is measured in these. */
  nativeSpb: number;
  /** Where the analysed audio starts in the sample, in its bars. */
  analysedFrom: number;
  /** One loop of the sample in bars, when the whole loop was analysed (the clip repeats it); 0 = no repeating. */
  loopBars: number;
  /** The clip's offset into the sample and its length, in bars. */
  offsetBars: number;
  lengthBars: number;
  /** What the clip moves the pitch by: its own `pitch`, else the re-pitch warp (12 · log2 of the tempo ratio), rounded. */
  semitones: number;
}

const GRID = 16; // notes snap to 16ths

/**
 * The notes of the clip: every event at each place it sounds in the clip, snapped to 16ths. A melody (`poly` false) plays one note at a
 * time; chords (`poly` true) keep every pitch of a 16th, and only notes of the same pitch cut each other.
 */
export function clipMelody(events: MelodyNote[], m: ClipMap, poly = false): Note[] {
  const placed: Note[] = [];
  for (const e of events) {
    const at = m.analysedFrom + e.start / m.nativeSpb; // in sample bars
    const len = (e.end - e.start) / m.nativeSpb;
    const reps = m.loopBars > 0 ? Math.ceil((m.offsetBars + m.lengthBars) / m.loopBars) + 1 : 1;
    for (let k = -1; k < reps; k++) {
      const clipBar = at - m.offsetBars + (m.loopBars > 0 ? k * m.loopBars : 0);
      const start = Math.round(clipBar * GRID) / GRID;
      if (start < 0 || start >= m.lengthBars - 1e-9) continue;
      const length = Math.max(1, Math.round(len * GRID)) / GRID;
      const pitch = Math.max(0, Math.min(127, e.pitch + m.semitones));
      placed.push({ pitch, start, length: Math.min(length, m.lengthBars - start), velocity: e.velocity });
      if (m.loopBars <= 0) break;
    }
  }
  placed.sort((a, b) => a.start - b.start || b.velocity - a.velocity);
  const out: Note[] = [];
  if (poly) {
    const lastOf = new Map<number, Note>();
    for (const n of placed) {
      const last = lastOf.get(n.pitch);
      if (last && Math.abs(last.start - n.start) < 1e-9) continue; // the same pitch twice on one 16th
      if (last && last.start + last.length > n.start) last.length = Math.max(1 / GRID, n.start - last.start);
      const note = { ...n };
      out.push(note);
      lastOf.set(n.pitch, note);
    }
    return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  }
  for (const n of placed) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.start - n.start) < 1e-9) continue; // two events on one 16th: keep the louder
    if (last && last.start + last.length > n.start) last.length = Math.max(1 / GRID, n.start - last.start);
    out.push({ ...n });
  }
  return out;
}

export type MidiMode = 'auto' | 'melody' | 'chords';

/** A chord analysis counts as chords when at least this share of its pieces holds two or more pitches. */
export const CHORD_SHARE = 0.4;

/** Which reading to use: the one asked for, or in auto mode chords when the chord analysis found mostly several pitches at once. */
export function pickMode(mode: MidiMode, chordPolyphony: number): 'melody' | 'chords' {
  if (mode !== 'auto') return mode;
  return chordPolyphony >= CHORD_SHARE ? 'chords' : 'melody';
}

/** The semitones a clip's playback moves its sample by: the clip's pitch (stretched), else the re-pitch warp of a sample with a tempo. */
export function clipSemitones(clipPitch: number | undefined, warp: 'repitch' | 'stretch' | undefined, projectBpm: number, sampleBpm?: number): number {
  if (clipPitch !== undefined) return Math.round(clipPitch);
  if (warp === 'stretch' || !sampleBpm) return 0;
  return Math.round(12 * Math.log2(projectBpm / sampleBpm));
}
