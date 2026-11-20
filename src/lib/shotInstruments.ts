import { withSamplerSample } from '../audio/presets';
import type { Sample, SampleType, Track } from '../types';
import { matchesAll } from './browser';
import { isMaterial } from './kit';
import { parseKey } from './project';
import { sampleFormOf, sampleTypeOf } from './sampleType';

// Synth one-shots of the user's packs as playable instruments (Karl: "the presets sound cheap, nothing like Serum 2": the browser synth
// cannot reach a rendered Serum sound, his pack one-shots are one). Pure: which library samples qualify, how they are grouped, on which
// note a shot sounds unchanged, and the sampler track it becomes.

export interface ShotGroup {
  title: string;
  types: SampleType[];
}

/** The groups the browser lists, the screeches and leads first (what Karl asked for), then the basses, then pads and the rest. */
export const SHOT_GROUPS: ShotGroup[] = [
  { title: 'Screech & Lead (deine Shots)', types: ['screech', 'lead', 'acid', 'seq', 'melodic'] },
  { title: 'Reese & Bass (deine Shots)', types: ['bass'] },
  { title: 'Pads (deine Shots)', types: ['pad'] },
];
const SHOT_TYPES = new Set(SHOT_GROUPS.flatMap((g) => g.types));

/** A pack one-shot of a melodic sound (not a loop, not drums, no stems, renders or vocals). */
export function isSynthShot(s: Sample, bpm: number): boolean {
  if (!isMaterial(s)) return false;
  const type = sampleTypeOf(s);
  return !!type && SHOT_TYPES.has(type) && sampleFormOf(s, bpm) === 'shot';
}

/** The library's synth shots by group, favourites first, then by name; the browser's search words filter. */
export function shotGroups(samples: Sample[], bpm: number, words: string[] = []): { title: string; items: Sample[] }[] {
  const shots = samples.filter((s) => isSynthShot(s, bpm) && matchesAll([s.name, s.folder, s.key], words));
  const order = (a: Sample, b: Sample) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' });
  return SHOT_GROUPS.map((g) => ({ title: g.title, items: shots.filter((s) => g.types.includes(sampleTypeOf(s)!)).sort(order) })).filter((g) => g.items.length > 0);
}

/**
 * The note on which a shot sounds unchanged: its key's root around C3 (a shot named "…_F" is an F; above F# it folds down, so the
 * register stays near the sample's own), else C3 like every sampler. With it a riff in the project key plays the shot in tune.
 */
export function shotRoot(s: Pick<Sample, 'key'>): number {
  if (!s.key) return 60;
  const { root } = parseKey(s.key);
  return 60 + (root > 6 ? root - 12 : root);
}

/**
 * The shot as the track's instrument: a sampler on its root note that follows the note length (a held lead or reese note holds, the next
 * note cuts the shot instead of the whole shot ringing over the riff), with a short release so the cut does not click.
 */
export function shotInstrument(track: Track, s: Sample): Track {
  const t = withSamplerSample(track, s.id);
  return { ...t, synth: { ...t.synth!, sampleRoot: shotRoot(s), oneShot: false, attack: 0.002, release: 0.06 } };
}

/** The track name for a shot: what it is ("Screech Shot", "Bass Shot"). */
export function shotTrackName(s: Sample): string {
  const type = sampleTypeOf(s) ?? 'lead';
  const label: Partial<Record<SampleType, string>> = { screech: 'Screech', lead: 'Lead', acid: 'Acid', seq: 'Seq', melodic: 'Melodic', bass: 'Bass', pad: 'Pad' };
  return `${label[type] ?? 'Synth'} Shot`;
}
