import type { MelodyNote } from '../audio/pitchTrack';
import type { Note, Sample } from '../types';
import type { DriveFile } from './drive';
import { isMaterial } from './kit';
import type { Phrase } from './melodyCorpus';
import { stemKindOf } from './referenceArrange';
import { sampleFormOf, sampleTypeOf } from './sampleType';

// What the melody training can learn from (pure, tested): which library loops and stems, how MIDI files in Drive group
// into folders, and audio → MIDI events turned into bars.

/** Library types that carry a melody worth learning. */
const MELODIC = new Set(['lead', 'acid', 'melodic', 'seq', 'screech', 'pad', 'bass']);

const learned = (corpus: Phrase[]) => new Set(corpus.map((p) => p.from));

/** The user's synth loops (own material, a loop, a melodic type) not learned yet. */
export function trainableLoops(samples: Sample[], corpus: Phrase[], projectBpm: number): Sample[] {
  const done = learned(corpus);
  return samples.filter((s) => {
    if (done.has(s.id) || !isMaterial(s)) return false;
    const type = sampleTypeOf(s);
    return !!type && MELODIC.has(type) && sampleFormOf(s, projectBpm) === 'loop';
  });
}

/** Synth stems of separated tunes ("Stems Export/<tune>/<tune> - Synth + FX …") not learned yet. */
export function synthStems(samples: Sample[], corpus: Phrase[]): Sample[] {
  const done = learned(corpus);
  return samples.filter((s) => !done.has(s.id) && stemKindOf(s.name) === 'synth');
}

/** The Drive query for MIDI files (any folder the read scope reaches). */
export const MIDI_QUERY = "(name contains '.mid' or mimeType = 'audio/midi' or mimeType = 'audio/x-midi')";

export interface MidiFolder {
  id: string;
  files: DriveFile[];
  /** files not learned yet */
  fresh: number;
}

/** MIDI files grouped by their folder (most files first). */
export function midiFolders(files: DriveFile[], corpus: Phrase[]): MidiFolder[] {
  const done = learned(corpus);
  const by = new Map<string, DriveFile[]>();
  for (const f of files) {
    if (!/\.midi?$/i.test(f.name) && !/midi/i.test(f.mimeType ?? '')) continue;
    const parent = f.parents?.[0] ?? 'root';
    by.set(parent, [...(by.get(parent) ?? []), f]);
  }
  return [...by]
    .map(([id, fs]) => ({ id, files: fs.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })), fresh: fs.filter((f) => !done.has(f.id)).length }))
    .sort((a, b) => b.files.length - a.files.length);
}

/** Audio → MIDI events (seconds) as notes in bars at a tempo. */
export function eventsToNotes(events: MelodyNote[], bpm: number): Note[] {
  const spb = 240 / bpm;
  return events.map((e) => ({ pitch: e.pitch, start: e.start / spb, length: Math.max(1 / 32, (e.end - e.start) / spb), velocity: e.velocity }));
}
