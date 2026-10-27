import type { Project } from '../types';
import { keyPitch } from './libraryFilter';
import { transposeNotes } from './project';

// "Tonart nach Kick": the project key becomes the key of the kick loop's tuned fundamental, and the melodic MIDI tracks move with it by the
// fewest semitones, so bass, chords and lead play in the key the kick rings on. Pure, tested.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Instruments whose notes are pads or slices, not pitches: moving them would change the sound, not the key. */
const UNPITCHED = new Set(['kit909', 'kick', 'noise', 'kickbuilder']);

const signed = (n: number) => {
  const w = ((n % 12) + 12) % 12;
  return w > 6 ? w - 12 : w;
};

/** Semitones from the current project key's root to `pitchClass`, -5..+6. */
export function keyShift(projectKey: string, pitchClass: number): number {
  const from = keyPitch(projectKey)?.root ?? pitchClass;
  return signed(pitchClass - from);
}

/** The project in `<root> minor` with every pitched MIDI clip moved by the shift. `moved` counts the tracks that changed. */
export function matchKey(project: Project, pitchClass: number): { project: Project; key: string; shift: number; moved: number } {
  const key = `${NAMES[((pitchClass % 12) + 12) % 12]} minor`;
  const shift = keyShift(project.key, pitchClass);
  let moved = 0;
  const tracks = project.tracks.map((t) => {
    const pitched = !!t.synth && !UNPITCHED.has(t.synth.wave) && !t.synth.slices?.length;
    if (!shift || !pitched || !t.clips.some((c) => c.notes?.length)) return t;
    moved++;
    return { ...t, clips: t.clips.map((c) => (c.notes ? { ...c, notes: transposeNotes(c.notes, shift) } : c)) };
  });
  return { project: { ...project, key, tracks }, key, shift, moved };
}
