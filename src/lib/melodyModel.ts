import type { Note } from '../types';
import type { ScaleName } from './melody';
import { phraseOffset, rootNear, type Phrase, type PhraseNote } from './melodyCorpus';
import { degreeToPitch, tidy } from './noteTools';
import { seededRandom } from './patterns';

// The local melody model (pure, tested): learned from the corpus of the user's own phrases (melodyCorpus.ts), it writes new
// melodies in the same style: rhythm cells of two bars taken (or recombined) from the phrases, pitches walked by a Markov chain
// over scale-degree steps that knows the beat position and the phrase position, the phrase shaped A B A B' with a resolved end.
// `bestIdeas` writes many candidates and keeps the ones that fit the user's style best, with musical rules from his pack
// measurements (2-bar repetition, root on the one, no wild leaps, 2–5 pitch classes) and never a copy of a learned phrase.

const STEPS = 16;
const MAX_INT = 9;
const INTS = Array.from({ length: 2 * MAX_INT + 1 }, (_, i) => i - MAX_INT);

type Counts = Record<string, Record<number, number>>;

export interface Stat {
  mean: number;
  sd: number;
}

export interface MelodyModel {
  phrases: Phrase[];
  /** next degree step by (previous step, beat position, phrase position) */
  trans2: Counts;
  /** next degree step by (beat position, phrase position) */
  trans1: Counts;
  /** first degree of a phrase */
  start: Record<number, number>;
  /** how often each degree (mod 7) is played, and how often a degree is raised out of the scale */
  degHist: number[];
  altHist: number[];
  density: Stat;
  range: Stat;
  pcs: Stat;
  minDeg: number;
  maxDeg: number;
  register: number;
  offset: number;
}

/** Enough to learn from? (at least a few phrases) */
export const MIN_PHRASES = 3;

const posOf = (step: number) => (step % 4 === 0 ? 'b' : step % 2 === 0 ? 'e' : 's');

/**
 * Density weight of a learned phrase (notes per bar): a sparse stem phrase (1-2 notes/bar) counts 0.25, a hard-techno riff
 * (about 6 notes/bar) counts 1, a very busy one up to 1.5. Used only when generateMelody picks the phrase whose rhythm (and
 * contour) an idea takes, so a corpus of mostly stems with a few riffs picks the riffs' rhythms more often. The transition
 * counts in learnModel stay unweighted apart from the 'kept' x2: weighting them there lowered the held-out likelihood and the
 * B' pitch match in the eval.
 */
export const DENSITY_TARGET = 6;
export function densityWeight(p: Phrase): number {
  const perBar = p.bars > 0 ? p.notes.length / p.bars : 0;
  return Math.max(0.25, Math.min(1.5, perBar / DENSITY_TARGET));
}

/** Scoring: when the learned corpus is sparser than this (notes per bar), score ideas against this density instead. */
export const MIN_SCORE_DENSITY = 4;

const phaseOf = (step: number, bars: number) => (Math.floor(step / STEPS) >= bars - 1 ? 'L' : step < STEPS / 4 ? 'S' : 'M');
const clampInt = (i: number) => Math.max(-MAX_INT, Math.min(MAX_INT, i));
const mod7 = (d: number) => ((d % 7) + 7) % 7;
const add = (c: Counts, key: string, v: number, w = 1) => {
  const row = (c[key] ??= {});
  row[v] = (row[v] ?? 0) + w;
};

function stat(xs: number[]): Stat {
  if (!xs.length) return { mean: 0, sd: 1 };
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
  return { mean, sd: Math.max(sd, 0.5) };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** Semitone span and pitch-class count of a phrase (in natural minor: the shape, not the key). */
function shape(notes: PhraseNote[]) {
  const semis = notes.map((n) => degreeToPitch(n.deg, 0, 'minor') + n.alt);
  return { range: Math.max(...semis) - Math.min(...semis), pcs: new Set(semis.map((x) => ((x % 12) + 12) % 12)).size };
}

/** Learns the model from the phrases (kept ideas count twice). */
export function learnModel(phrases: Phrase[]): MelodyModel {
  const trans2: Counts = {};
  const trans1: Counts = {};
  const start: Record<number, number> = {};
  const degHist = new Array(7).fill(0);
  const altHist = new Array(7).fill(0);
  const dens: number[] = [];
  const ranges: number[] = [];
  const pcs: number[] = [];
  let minDeg = Infinity;
  let maxDeg = -Infinity;
  for (const p of phrases) {
    const w = p.source === 'kept' ? 2 : 1;
    const ns = [...p.notes].sort((a, b) => a.step - b.step);
    start[ns[0].deg] = (start[ns[0].deg] ?? 0) + w;
    for (let i = 0; i < ns.length; i++) {
      const n = ns[i];
      degHist[mod7(n.deg)] += w;
      if (n.alt) altHist[mod7(n.deg)] += w;
      minDeg = Math.min(minDeg, n.deg);
      maxDeg = Math.max(maxDeg, n.deg);
      if (i === 0) continue;
      const int = clampInt(n.deg - ns[i - 1].deg);
      const pos = posOf(n.step);
      const ph = phaseOf(n.step, p.bars);
      add(trans1, `${pos}|${ph}`, int, w);
      if (i >= 2) add(trans2, `${clampInt(ns[i - 1].deg - ns[i - 2].deg)}|${pos}|${ph}`, int, w);
    }
    dens.push(ns.length / p.bars);
    const sh = shape(ns);
    ranges.push(sh.range);
    pcs.push(sh.pcs);
  }
  return {
    phrases,
    trans2,
    trans1,
    start,
    degHist,
    altHist,
    density: stat(dens),
    range: stat(ranges),
    pcs: stat(pcs),
    minDeg: Number.isFinite(minDeg) ? minDeg : -2,
    maxDeg: Number.isFinite(maxDeg) ? maxDeg : 7,
    register: median(phrases.map((p) => p.register)) || 60,
    offset: median(phrases.map((p) => phraseOffset(p, 'minor'))),
  };
}

function pickWeighted<T>(items: [T, number][], rand: () => number): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of items) {
    r -= w;
    if (r <= 0) return v;
  }
  return items[items.length - 1][0];
}

/** Probability of each next step, from the longer context when it has been seen often enough. */
function stepWeights(m: MelodyModel, prev: number | null, step: number, bars: number): Record<number, number> {
  const pos = posOf(step);
  const ph = phaseOf(step, bars);
  const two = prev === null ? undefined : m.trans2[`${prev}|${pos}|${ph}`];
  const one = m.trans1[`${pos}|${ph}`] ?? m.trans1[`${pos}|M`];
  const sum = (r?: Record<number, number>) => (r ? Object.values(r).reduce((s, x) => s + x, 0) : 0);
  const base = sum(two) >= 3 ? two! : one && sum(one) > 0 ? one : { 0: 3, 1: 2, [-1]: 2, 2: 1, [-2]: 1 };
  return base;
}

/** log P(step | context) with add-0.5 smoothing (scoring). */
function stepLogP(m: MelodyModel, prev: number | null, int: number, step: number, bars: number): number {
  const w = stepWeights(m, prev, step, bars);
  const total = Object.values(w).reduce((s, x) => s + x, 0) + 0.5 * INTS.length;
  return Math.log(((w[clampInt(int)] ?? 0) + 0.5) / total);
}

interface Cell {
  step: number;
  len: number;
  vel: number;
  deg: number;
}

/** One bar of a phrase (steps relative to the bar), with its degrees. */
function barOf(p: Phrase, bar: number): Cell[] {
  return p.notes
    .filter((n) => n.step >= bar * STEPS && n.step < (bar + 1) * STEPS)
    .sort((a, b) => a.step - b.step)
    .map((n) => ({ step: n.step - bar * STEPS, len: n.len, vel: n.vel, deg: n.deg }));
}

const usableBars = (p: Phrase) => Array.from({ length: p.bars }, (_, b) => b).filter((b) => barOf(p, b).length >= 1);

export interface GenOpts {
  root: number;
  scale: ScaleName;
  bars: number;
  seed: number;
  /** 0..1: how close to the learned phrases (1 = their rhythms and contours, 0 = free recombination) */
  closeness?: number;
}

export interface Idea {
  notes: Note[];
  /** the phrase whose rhythm it took */
  from: string;
  /** the idea's first 4 bars in phrase form (scoring, novelty) */
  phrase: PhraseNote[];
}

/** Writes one melody in the learned style. */
export function generateMelody(m: MelodyModel, o: GenOpts): Idea {
  const rand = seededRandom(o.seed);
  const close = Math.max(0, Math.min(1, o.closeness ?? 0.6));
  const temp = 1.25 - 0.55 * close;
  // source phrases: kept x2, weighted by density (dense riffs are picked more often as the rhythm source)
  const weighted = m.phrases.map((p) => [p, (p.source === 'kept' ? 2 : 1) * densityWeight(p)] as [Phrase, number]);
  const src = pickWeighted(weighted, rand);
  const other = pickWeighted(weighted, rand);
  const sb = usableBars(src);
  const ob = usableBars(other);
  // the two-bar cell: the source's first two bars, or one of them with a bar of another phrase (recombination)
  let a = barOf(src, sb[0] ?? 0);
  let b = barOf(src, sb[1] ?? sb[0] ?? 0);
  if (rand() > close && ob.length) b = barOf(other, ob[Math.floor(rand() * ob.length)]);
  if (rand() > 0.5 + close / 2 && ob.length) a = barOf(other, ob[0]);
  if (!a.length) a = b;
  if (!b.length) b = a;
  // bar 4 = bar 2 with a 16th fill on its last beat (sometimes)
  const fill = rand() < 0.45;
  const b2: Cell[] = fill ? [...b.filter((c) => c.step < 12), ...[12, 13, 14, 15].map((s) => ({ step: s, len: 1, vel: 0.85, deg: 0 }))] : b.map((c) => ({ ...c }));
  const bars4: Cell[][] = [a, b, a, b2].map((bar) => bar.map((c) => ({ ...c })));

  const lo = m.minDeg - 1;
  const hi = m.maxDeg + 1;
  const reflect = (d: number) => (d < lo ? lo + (lo - d) : d > hi ? hi - (d - hi) : d);
  let prevInt: number | null = null;
  let deg = rand() < close ? (src.notes.slice().sort((x, y) => x.step - y.step)[0]?.deg ?? 0) : pickWeighted(Object.entries(m.start).map(([d, w]) => [Number(d), w] as [number, number]), rand);
  const walk = (cells: Cell[], barIndex: number, first: boolean) => {
    for (let i = 0; i < cells.length; i++) {
      const step = barIndex * STEPS + cells[i].step;
      if (first && i === 0) {
        cells[i].deg = deg;
        continue;
      }
      const w = stepWeights(m, prevInt, step, 4);
      const int = pickWeighted(Object.entries(w).map(([k, v]) => [Number(k), Math.pow(v, 1 / temp)] as [number, number]), rand);
      const next = reflect(deg + int);
      prevInt = clampInt(next - deg);
      deg = next;
      cells[i].deg = deg;
    }
  };
  // borrow the source's contour for bar 1 when close (its rhythm is the source's too)
  const srcA = barOf(src, sb[0] ?? 0);
  if (close > 0.5 && rand() < close * 0.7 && srcA.length === bars4[0].length) {
    const shift = deg - srcA[0].deg;
    bars4[0].forEach((c, i) => (c.deg = srcA[i].deg + shift));
    deg = bars4[0][bars4[0].length - 1].deg;
    prevInt = bars4[0].length > 1 ? clampInt(deg - bars4[0][bars4[0].length - 2].deg) : null;
  } else walk(bars4[0], 0, true);
  walk(bars4[1], 1, false);
  // bar 3 repeats bar 1 (the riff comes back), sometimes with its last note moved
  bars4[2] = bars4[0].map((c) => ({ ...c }));
  if (rand() < 0.35 && bars4[2].length > 1) {
    const last = bars4[2][bars4[2].length - 1];
    last.deg = reflect(last.deg + (rand() < 0.5 ? 1 : -1));
  }
  deg = bars4[2][bars4[2].length - 1].deg;
  walk(bars4[3], 3, false);
  // the end resolves: the last note on the nearest root or fifth
  const end = bars4[3][bars4[3].length - 1];
  if (end) {
    const o7 = 7 * Math.floor(end.deg / 7);
    const cands = [o7 - 7, o7 - 3, o7, o7 + 4, o7 + 7];
    end.deg = cands.reduce((best, d) => (Math.abs(d - end.deg) < Math.abs(best - end.deg) ? d : best), cands[0]);
  }

  const phrase: PhraseNote[] = bars4.flatMap((bar, bi) =>
    bar.map((c) => {
      const d7 = mod7(c.deg);
      const altP = m.degHist[d7] ? m.altHist[d7] / m.degHist[d7] : 0;
      return { step: bi * STEPS + c.step, len: Math.max(1, Math.min(c.len, STEPS - c.step)), deg: c.deg, alt: altP > 0.15 && rand() < altP ? 1 : 0, vel: c.vel };
    }),
  );
  // never longer than the gap to the next note
  for (let i = 0; i < phrase.length - 1; i++) phrase[i].len = Math.max(1, Math.min(phrase[i].len, phrase[i + 1].step - phrase[i].step));

  const ref = rootNear(m.register, o.root, m.offset);
  const four = phrase.map((n) => ({ pitch: degreeToPitch(n.deg, ref, o.scale) + n.alt, start: n.step / STEPS, length: n.len / STEPS, velocity: n.vel }));
  const notes: Note[] = [];
  for (let at = 0; at < o.bars; at += 4) for (const n of four) if (at + n.start < o.bars) notes.push({ ...n, start: at + n.start });
  return { notes: tidy(notes, o.bars), from: src.name, phrase };
}

/** Share of one phrase's notes (step + degree) found in the other (0..1). */
export function overlap(a: PhraseNote[], b: PhraseNote[]): number {
  if (!a.length || !b.length) return 0;
  const key = (n: PhraseNote) => `${n.step % (4 * STEPS)}:${n.deg}`;
  const set = new Set(b.map(key));
  let hit = 0;
  for (const n of a) if (set.has(key(n))) hit++;
  return hit / Math.max(a.length, b.length);
}

/** Overlap with a learned phrase regardless of the octave the idea sits in (degrees shifted so both start alike). */
function copyOf(idea: PhraseNote[], p: Phrase): number {
  const ps = p.notes.filter((n) => n.step < 4 * STEPS);
  if (!ps.length) return 0;
  const shift = idea[0].deg - [...ps].sort((x, y) => x.step - y.step)[0].deg;
  return overlap(idea, ps.map((n) => ({ ...n, deg: n.deg + shift })));
}

export const COPY_LIMIT = 0.8;

/** How well an idea fits the learned style (higher = better; -Infinity = a copy of a learned phrase). */
export function scoreIdea(m: MelodyModel, idea: PhraseNote[]): number {
  if (idea.length < 2) return -Infinity;
  for (const p of m.phrases) if (copyOf(idea, p) > COPY_LIMIT) return -Infinity;
  const ns = [...idea].sort((a, b) => a.step - b.step);
  let ll = 0;
  for (let i = 1; i < ns.length; i++) ll += stepLogP(m, i >= 2 ? clampInt(ns[i - 1].deg - ns[i - 2].deg) : null, ns[i].deg - ns[i - 1].deg, ns[i].step, 4);
  ll /= ns.length - 1;
  const z = (x: number, s: Stat) => Math.min(3, Math.abs(x - s.mean) / s.sd);
  // a sparse corpus would otherwise reward sparse ideas: never score against a density target below MIN_SCORE_DENSITY
  const density: Stat = { mean: Math.max(m.density.mean, MIN_SCORE_DENSITY), sd: m.density.sd };
  const sh = shape(ns);
  let score = ll * 1.5 - 0.6 * z(ns.length / 4, density) - 0.4 * z(sh.range, m.range) - 0.4 * z(sh.pcs, m.pcs);
  if (ns[0].step === 0) score += 0.4;
  if (mod7(ns[0].deg) === 0) score += 0.4;
  const last = ns[ns.length - 1];
  if (mod7(last.deg) === 0 || mod7(last.deg) === 4) score += 0.4;
  for (let i = 1; i < ns.length; i++) {
    const semis = Math.abs(degreeToPitch(ns[i].deg, 0, 'minor') + ns[i].alt - degreeToPitch(ns[i - 1].deg, 0, 'minor') - ns[i - 1].alt);
    if (semis > 7 && semis !== 12) score -= 0.6;
  }
  if (sh.pcs < 2 || sh.pcs > 5) score -= 1;
  return score;
}

/**
 * The best `n` ideas out of many candidates: written by the model, scored for the style, no copies, and different from each other.
 */
export function bestIdeas(m: MelodyModel, o: GenOpts, n = 4, tries = 48): Idea[] {
  const scored = Array.from({ length: tries }, (_, i) => {
    const idea = generateMelody(m, { ...o, seed: (o.seed + i * 7919) >>> 0 });
    return { idea, score: scoreIdea(m, idea.phrase) };
  })
    .filter((x) => Number.isFinite(x.score))
    .sort((a, b) => b.score - a.score);
  const out: Idea[] = [];
  for (const { idea } of scored) {
    if (out.length >= n) break;
    if (out.some((o2) => overlap(idea.phrase, o2.phrase) > 0.6)) continue;
    out.push(idea);
  }
  for (const { idea } of scored) {
    if (out.length >= n) break;
    if (!out.includes(idea)) out.push(idea);
  }
  return out;
}
