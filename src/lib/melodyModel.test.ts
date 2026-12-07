import type { Note } from '../types';
import { toPhrases, type Phrase } from './melodyCorpus';
import { bestIdeas, generateMelody, learnModel, overlap, scoreIdea } from './melodyModel';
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
