import type { Note } from '../types';
import { toPhrases, type Phrase } from './melodyCorpus';
import { bestIdeas, densityWeight, generateMelody, learnModel, MIN_SCORE_DENSITY, overlap, scoreIdea } from './melodyModel';
import { scaleOf } from './melody';
import { seededRandom } from './patterns';

const n = (pitch: number, start: number, length = 1 / 16): Note => ({ pitch, start, length, velocity: 0.8 });

// a corpus of Karl-like riffs: 2-bar cells, mostly the root, a few neighbours, 5-8 notes a bar, in different keys
function riffCorpus(count: number): Phrase[] {
  const rand = seededRandom(7);
  const out: Phrase[] = [];
  const rhythms = [[0, 2, 6, 8, 10, 14], [0, 3, 6, 8, 11, 12, 14], [0, 2, 4, 8, 10, 12], [0, 6, 8, 10, 12, 13, 14]];
  const pals = [[0, 0, 3, 7], [0, 0, -2, 3], [0, 5, 7, 0], [0, 1, 0, 3]];
  for (let i = 0; i < count; i++) {
    const root = 60 + Math.floor(rand() * 12);
    const rA = rhythms[i % 4];
    const rB = rhythms[(i + 1) % 4];
    const pal = pals[i % 4];
    const notes: Note[] = [];
    for (let bar = 0; bar < 4; bar++) {
      const r = bar % 2 ? rB : rA;
      r.forEach((s, k) => notes.push(n(root + pal[(k + bar) % pal.length], bar + s / 16)));
    }
    out.push(...toPhrases(notes, { name: `Loop ${i}`, source: 'loop', from: `s${i}`, key: `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][root % 12]} minor` }));
  }
  return out;
}

describe('melody model', () => {
  const corpus = riffCorpus(12);
  const model = learnModel(corpus);
  const opts = { root: 5, scale: 'minor' as const, bars: 8, seed: 42 };

  it('learns density, range and the steps of the corpus', () => {
    expect(model.density.mean).toBeGreaterThan(5);
    expect(model.density.mean).toBeLessThan(8);
    expect(Object.keys(model.trans1).length).toBeGreaterThan(2);
    expect(model.degHist[0]).toBeGreaterThan(model.degHist[1]);
  });

  it('writes in the project key, in the corpus density, the same for the same seed', () => {
    const a = generateMelody(model, opts);
    const b = generateMelody(model, opts);
    expect(a.notes).toEqual(b.notes);
    const pcs = new Set(scaleOf('minor').steps.map((s) => (5 + s) % 12));
    pcs.add((5 + 1) % 12); // the flat second the corpus uses (alt)
    for (const x of a.notes) expect(pcs.has(x.pitch % 12)).toBe(true);
    const perBar = a.notes.length / 8;
    expect(perBar).toBeGreaterThan(3.5);
    expect(perBar).toBeLessThan(10);
    expect(Math.max(...a.notes.map((x) => x.start + x.length))).toBeLessThanOrEqual(8);
  });

  it('repeats its riff: bar 3 plays bar 1 and the phrase ends resolved', () => {
    const { phrase } = generateMelody(model, { ...opts, seed: 3 });
    const bar = (b: number) => phrase.filter((x) => Math.floor(x.step / 16) === b).map((x) => x.step % 16);
    expect(bar(2)).toEqual(bar(0));
    const last = phrase[phrase.length - 1];
    expect([0, 4]).toContain(((last.deg % 7) + 7) % 7);
  });

  it('keeps the best four, different from each other, and never a copy of a learned phrase', () => {
    const ideas = bestIdeas(model, opts);
    expect(ideas).toHaveLength(4);
    for (let i = 0; i < ideas.length; i++) for (let j = i + 1; j < ideas.length; j++) expect(overlap(ideas[i].phrase, ideas[j].phrase)).toBeLessThanOrEqual(0.6);
    for (const idea of ideas) expect(Number.isFinite(scoreIdea(model, idea.phrase))).toBe(true);
    // a learned phrase itself scores as a copy
    expect(scoreIdea(model, corpus[0].notes)).toBe(-Infinity);
  });

  it('prefers a resolved riff over a random jumpy line', () => {
    const good = generateMelody(model, { ...opts, seed: 11 }).phrase;
    const rand = seededRandom(5);
    const jumpy = Array.from({ length: 30 }, (_, i) => ({ step: i * 2, len: 1, deg: Math.floor(rand() * 20) - 5, alt: 0, vel: 0.8 }));
    expect(scoreIdea(model, good)).toBeGreaterThan(scoreIdea(model, jumpy));
  });
});

// ---------------------------------------------------------------- density weighting (sparse stem phrases count less)
describe('melody model: density weighting', () => {
  // dense 4-bar riff: A B A B' with a 16th fill on the last beat of bar 4 (like the hard-techno pack)
  const denseRiff = (i: number): Phrase[] => {
    const root = 57 + (i % 12);
    const a = [0, 3, 6, 10, 12];
    const b = [0, 2, 6, 8, 10, 14];
    const notes: Note[] = [];
    for (const bar of [0, 2]) a.forEach((s, k) => notes.push(n(root + [0, 0, 3, 0, 7][k], bar + s / 16)));
    b.forEach((s, k) => notes.push(n(root + [0, 3, 5, 3, 0, 7][k], 1 + s / 16)));
    b.filter((s) => s < 12).forEach((s, k) => notes.push(n(root + [0, 3, 5, 3, 0][k], 3 + s / 16)));
    [12, 13, 14, 15].forEach((s) => notes.push(n(root + (s === 15 ? 7 : 0), 3 + s / 16)));
    return toPhrases(notes, { name: `Riff ${i}`, source: 'loop', from: `d${i}`, key: 'A minor' });
  };
  // sparse stem phrase: 6 long notes over 4 bars
  const sparseStem = (i: number): Phrase[] => {
    const root = 60 + (i % 5);
    const steps = [0, 7, 16, 25, 35, 48];
    const notes = steps.map((s, k) => n(root + [0, 3, 7, 0, 10, 3, 7, 0][k], s / 16, 6 / 16));
    return toPhrases(notes, { name: `Stem ${i}`, source: 'stem', from: `t${i}`, key: 'A minor' });
  };
  const riffs = Array.from({ length: 12 }, (_, i) => denseRiff(i)).flat();
  const stems = Array.from({ length: 14 }, (_, i) => sparseStem(i)).flat();
  const mix = [...riffs.slice(0, 1), ...stems];
  const npbOf = (ps: Phrase[]) => ps.reduce((s, p) => s + p.notes.length / p.bars, 0) / ps.length;
  const seeds = Array.from({ length: 10 }, (_, s) => 1000 + s * 31);
  const meanBestNpb = (m: ReturnType<typeof learnModel>, closeness: number) => {
    const xs: number[] = [];
    for (const root of [9, 5, 2, 7]) for (const seed of seeds) for (const idea of bestIdeas(m, { root, scale: 'minor', bars: 4, seed, closeness }, 4, 48)) xs.push(idea.phrase.length / 4);
    return xs.reduce((s, x) => s + x, 0) / xs.length;
  };

  const sumCounts = (c: Record<string, Record<number, number>>) => Object.values(c).reduce((s, row) => s + Object.values(row).reduce((t, x) => t + x, 0), 0);
  const sumRec = (r: Record<number, number>) => Object.values(r).reduce((s, x) => s + x, 0);

  it('weights a phrase by its notes per bar: sparse stems 0.25, a ~6-note riff 1, very busy at most 1.5', () => {
    const mk = (notes: number, bars: number) => ({ ...stems[0], bars, notes: Array.from({ length: notes }, (_, i) => ({ step: i, len: 1, deg: 0, alt: 0, vel: 0.8 })) });
    expect(densityWeight(mk(4, 4))).toBe(0.25); // 1 note/bar -> clamped up to 0.25
    expect(densityWeight(mk(12, 4))).toBe(0.5); // 3 notes/bar
    expect(densityWeight(mk(24, 4))).toBe(1); // 6 notes/bar
    expect(densityWeight(mk(60, 4))).toBe(1.5); // 15 notes/bar -> clamped
  });

  it('the test corpora look like the real situation: mostly sparse stems plus one dense riff', () => {
    expect(npbOf(stems)).toBeLessThan(2.5);
    expect(npbOf(riffs)).toBeGreaterThan(5);
  });

  it('on a mostly-sparse corpus the best ideas get denser (both chips)', () => {
    // main 828d60f on these corpora: stems 1.90 / 1.69, mix 2.13 / 1.95 notes per bar (Nah dran / Frei)
    const stemModel = learnModel(stems);
    const mixModel = learnModel(mix);
    for (const closeness of [0.85, 0.35]) {
      expect(meanBestNpb(stemModel, closeness)).toBeGreaterThan(1.95);
      expect(meanBestNpb(mixModel, closeness)).toBeGreaterThan(2.4);
    }
  });

  it('scores against at least 4 notes per bar, so a dense candidate is not punished for a sparse corpus', () => {
    const m = learnModel(stems);
    expect(m.density.mean).toBeLessThan(MIN_SCORE_DENSITY);
    const denseIdea = generateMelody(learnModel(riffs), { root: 9, scale: 'minor', bars: 4, seed: 5 }).phrase;
    expect(denseIdea.length / 4).toBeGreaterThan(4);
    // scoring with the floor equals scoring with a corpus whose density mean is exactly the floor
    const floored = { ...m, density: { ...m.density, mean: MIN_SCORE_DENSITY } };
    expect(scoreIdea(m, denseIdea)).toBe(scoreIdea(floored, denseIdea));
  });

  it('learnModel counts kept ideas twice and does not weight phrases by density', () => {
    const stem = stems[0];
    const riff = riffs[0];
    expect(densityWeight(stem)).toBeLessThan(densityWeight(riff));
    const plain = learnModel([stem]);
    const kept = learnModel([{ ...stem, source: 'kept' }]);
    expect(sumCounts(kept.trans1)).toBeCloseTo(2 * sumCounts(plain.trans1));
    expect(sumRec(kept.start)).toBeCloseTo(2 * sumRec(plain.start));
    // one sparse stem + one dense riff: each phrase's transitions count once, whatever its density
    const both = learnModel([stem, riff]);
    expect(sumCounts(both.trans1)).toBeCloseTo(sumCounts(plain.trans1) + sumCounts(learnModel([riff]).trans1));
    expect(sumRec(both.start)).toBeCloseTo(sumRec(plain.start) + sumRec(learnModel([riff]).start));
  });

  it('stays deterministic for a seed', () => {
    const m = learnModel(mix);
    const o = { root: 2, scale: 'minor' as const, bars: 4, seed: 1234, closeness: 0.85 };
    expect(bestIdeas(m, o)).toEqual(bestIdeas(m, o));
    expect(generateMelody(m, o)).toEqual(generateMelody(m, o));
  });

  it('leaves a dense-only corpus roughly unchanged', () => {
    const m = learnModel(riffs);
    expect(m.density.mean).toBeGreaterThan(MIN_SCORE_DENSITY); // the scoring floor does not apply
    for (const p of riffs) expect(densityWeight(p)).toBeGreaterThan(0.75);
    for (const closeness of [0.85, 0.35]) {
      const x = meanBestNpb(m, closeness);
      expect(x).toBeGreaterThan(5);
      expect(x).toBeLessThan(8);
    }
  });
});
