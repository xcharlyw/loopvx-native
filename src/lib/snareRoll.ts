import type { Clip } from '../types';
import type { Section } from './arranger';
import { uid } from './project';

// The snare build into a drop, made from one snare sample when the library has no ready-made snare build: half notes, then quarters,
// eighths and sixteenths, getting louder, so the roll speeds up towards the drop the way it is usually done. Pure, so it is tested.

/** The audio track the snare build goes on (the ready-made build sample uses the same one). */
export const SNARE_TRACK = 'Snare Build';

/** Hits per bar in the four quarters of a roll: 1/2, 1/4, 1/8 and 1/16 notes. */
export const ROLL_STAGES = [2, 4, 8, 16] as const;
/** Longest roll in bars (the last four bars before the drop). */
export const ROLL_BARS = 4;

export interface RollHit {
  /** Bars from the roll's start. */
  at: number;
  /** Bars until the next hit (the hit may ring this long at most). */
  step: number;
  /** Clip gain: -18 dB at the start up to about 0 dB at the drop. */
  gainDb: number;
}

/** The hits of a roll of `bars` bars: its first quarter in 1/2 notes, then 1/4, 1/8 and 1/16 for the last quarter. */
export function rollHits(bars: number): RollHit[] {
  const out: RollHit[] = [];
  if (!(bars > 0)) return out;
  let t = 0;
  while (t < bars - 1e-9) {
    const p = t / bars;
    const step = 1 / ROLL_STAGES[Math.min(ROLL_STAGES.length - 1, Math.floor(p * ROLL_STAGES.length + 1e-9))];
    out.push({ at: t, step: Math.min(step, bars - t), gainDb: Math.round((-18 + 18 * p) * 10) / 10 });
    t += step;
  }
  return out;
}

/** A roll to place: where it starts (0-based bar), how long, and the sample with its length in bars (a hit never rings into the next one). */
export interface SnareRoll {
  sampleId: string;
  bar: number;
  bars: number;
  /** The sample's own length in bars, to keep a hit from looping inside its clip. */
  hitBars?: number;
}

/** The clips of one roll, one short audio clip per hit. */
export function rollClips(roll: SnareRoll): Clip[] {
  return rollHits(roll.bars).map((h) => ({
    id: uid(),
    sampleId: roll.sampleId,
    start: roll.bar + h.at,
    length: Math.max(1 / 64, Math.min(h.step, roll.hitBars ?? h.step)),
    offset: 0,
    gainDb: h.gainDb,
  }));
}

/** A roll into every drop that follows a section, as long as that section allows (at most `ROLL_BARS`). */
export function snareRolls(sections: Section[], snare: { id: string; bars?: number }): SnareRoll[] {
  const out: SnareRoll[] = [];
  sections.forEach((sec, i) => {
    if ((sec.id !== 'drop' && sec.id !== 'drop2') || i === 0) return;
    const bars = Math.min(ROLL_BARS, Math.floor(sections[i - 1].bars));
    if (bars < 1) return;
    out.push({ sampleId: snare.id, bar: sec.start - bars, bars, ...(snare.bars ? { hitBars: snare.bars } : {}) });
  });
  return out;
}
