import type { Project, SampleType, Track } from '../types';
import { keyPitch } from './libraryFilter';
import { transposeNotes } from './project';

// "Tonart nach Kick": the project key becomes the key of the kick loop's tuned fundamental, and the melodic MIDI tracks move with it by the
// fewest semitones, so bass, chords and lead play in the key the kick rings on. Pure, tested.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Instruments whose notes are pads or slices, not pitches: moving them would change the sound, not the key. */
const UNPITCHED = new Set(['kit909', 'kick', 'noise', 'kickbuilder']);
/** Sample types a sampler plays as a drum hit (Kick Shot, Closed Hihat …): their notes are a rhythm on C3, not a melody. Bass and rumble stay tonal. */
const DRUM_SHOTS = new Set<SampleType>(['kick', 'punch', 'drums', 'schranz', 'body', 'attack', 'gate', 'closedhat', 'openhat', 'top', 'clap', 'snare', 'ride', 'fx', 'perc', 'groove']);

/** A sampler track playing a drum hit: a one-shot sampler, a track loaded as a drum type, or a sampler whose sample is a drum type. */
function drumSampler(t: Track, sampleType?: (sampleId: string) => SampleType | undefined): boolean {
  if (t.synth?.wave !== 'sample') return false;
  if (t.synth.oneShot) return true;
  const type = t.sampleType ?? (t.synth.sampleId ? sampleType?.(t.synth.sampleId) : undefined);
  return !!type && DRUM_SHOTS.has(type);
}

const signed = (n: number) => {
  const w = ((n % 12) + 12) % 12;
  return w > 6 ? w - 12 : w;
};

/**
 * Semitones from the current key to `pitchClass` as a minor root, -5..+6. A major key counts from its relative minor (C major = A minor),
 * because the new key is always minor: C major -> A minor needs no move at all.
 */
export function keyShift(projectKey: string, pitchClass: number): number {
  const key = keyPitch(projectKey);
  const from = !key ? pitchClass : key.mode === 'major' ? key.root + 9 : key.root;
  return signed(pitchClass - from);
}

/** The project in `<root> minor` with every pitched MIDI clip moved by the shift. `moved` counts the tracks that changed. */
export function matchKey(
  project: Project,
  pitchClass: number,
  sampleType?: (sampleId: string) => SampleType | undefined,
): { project: Project; key: string; shift: number; moved: number } {
  const key = `${NAMES[((pitchClass % 12) + 12) % 12]} minor`;
  const shift = keyShift(project.key, pitchClass);
  let moved = 0;
  const tracks = project.tracks.map((t) => {
    const pitched = !!t.synth && !UNPITCHED.has(t.synth.wave) && !t.synth.slices?.length && !drumSampler(t, sampleType);
    if (!shift || !pitched || !t.clips.some((c) => c.notes?.length)) return t;
    moved++;
    return { ...t, clips: t.clips.map((c) => (c.notes ? { ...c, notes: transposeNotes(c.notes, shift) } : c)) };
  });
  return { project: { ...project, key, tracks }, key, shift, moved };
}
