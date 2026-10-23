import type { Clip, Sample } from '../types';
import { uid } from './project';

// One-shots in the arrangement. An audio clip loops its sample over its whole length, so a single kick or clap on a 32-bar clip
// repeats at its own (short, off-grid) length: a machine-gun roll instead of a groove (Karl: "the kick does not hit on the one, it
// runs like 16ths, and it plays a clap instead of a hat"). One-shots are placed on the beat grid instead, one short clip per hit.

export type DrumHit = 'kick' | 'clap' | 'hat';

const words = (name: string) => name.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').split(/[^a-z0-9]+/).filter(Boolean);

/** A one-shot (a single hit), not a loop: by its name ("shot", "one shot", "hit", "single"; "loop" wins) or by being shorter than 3/4 bar. */
export function isOneShot(sample: Pick<Sample, 'name' | 'duration' | 'bpm'>, projectBpm: number): boolean {
  const w = words(sample.name);
  if (w.includes('loop') || w.includes('loops')) return false;
  if (w.some((x) => x === 'shot' || x === 'oneshot' || x === 'shots' || x === 'hit' || x === 'single') || /one[\s_-]?shot/i.test(sample.name)) return true;
  if (!sample.duration) return false;
  return sampleBars(sample, projectBpm)! < 0.75;
}

/** How many bars the sample lasts in the project (a sample with a tempo is warped to it, one without plays at its own speed). */
export function sampleBars(sample: Pick<Sample, 'duration' | 'bpm'>, projectBpm: number): number | undefined {
  if (!sample.duration) return undefined;
  return (sample.duration * (sample.bpm ?? projectBpm)) / 240;
}

/** Which drum a one-shot is: its name first (kick / clap, snare, rim / hat, ride, shaker ...), else what the track is for. */
export function drumHitOf(sampleName: string, fallback: DrumHit): DrumHit {
  const w = words(sampleName).join(' ');
  if (/\b(kick|kicks|bd|bassdrum)\b/.test(w)) return 'kick';
  if (/\b(clap|claps|snare|snares|snr|rim|rimshot)\b/.test(w)) return 'clap';
  if (/\b(hat|hats|hihat|hihats|hh|oh|ch|ride|shaker|cymbal|tamb)\b/.test(w)) return 'hat';
  return fallback;
}

/** Where a hit plays inside a bar (in bars) and how long it may ring before the next one: four on the floor, claps on 2 and 4, hats on the off-beats. */
export const HIT_GRID: Record<DrumHit, { at: number[]; gap: number }> = {
  kick: { at: [0, 0.25, 0.5, 0.75], gap: 0.25 },
  clap: { at: [0.25, 0.75], gap: 0.5 },
  hat: { at: [0.125, 0.375, 0.625, 0.875], gap: 0.25 },
};

/**
 * One clip per hit over [start, start + length): the source clip's sample, gain and fades, each as long as the sample (never longer
 * than the gap to the next hit, so it never loops within itself and never overlaps the next one).
 */
export function hitClips(source: Pick<Clip, 'sampleId'> & Partial<Pick<Clip, 'gainDb' | 'fadeIn' | 'fadeOut' | 'offset'>>, hit: DrumHit, start: number, length: number, bars?: number): Clip[] {
  const grid = HIT_GRID[hit];
  const len = Math.max(1 / 64, Math.min(grid.gap, bars ?? grid.gap));
  const out: Clip[] = [];
  for (let bar = 0; bar < length - 1e-9; bar++) {
    for (const at of grid.at) {
      const pos = bar + at;
      if (pos >= length - 1e-9) continue;
      out.push({ id: uid(), sampleId: source.sampleId, start: start + pos, length: Math.min(len, length - pos), offset: source.offset ?? 0, ...(source.gainDb !== undefined ? { gainDb: source.gainDb } : {}) });
    }
  }
  return out;
}
