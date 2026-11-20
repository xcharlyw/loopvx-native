import { foldRange, packRiff, pitchClasses } from './melody';
import { generatePattern, seededRandom } from './patterns';
import type { Note } from '../types';

const o = (seed: number, bars = 8, root = 5) => ({ root, scale: 'minor' as const, bars, rand: seededRandom(seed) });
const barNotes = (ns: Note[], bar: number) => ns.filter((n) => n.start >= bar - 1e-9 && n.start < bar + 1 - 1e-9).map((n) => [Math.round((n.start - bar) * 16), n.pitch]);

// Measured on 20 MIDI loops of Karl's 160 BPM pack: 5-9 notes a bar, median move 0-2 semitones, 2-5 different notes, within ~an octave,
// the rhythm repeating every two bars.
describe('packRiff (the hook)', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    it(`seed ${seed}: like the pack riffs, in key`, () => {
      const ns = packRiff(o(seed));
      const pcs = pitchClasses(5, 'minor');
      expect(ns.every((n) => pcs.has(n.pitch % 12))).toBe(true);
      const perBar = new Set(ns.map((n) => Math.round(n.start * 16))).size / 8;
      expect(perBar).toBeGreaterThanOrEqual(4);
      expect(perBar).toBeLessThanOrEqual(10);
      const ps = ns.map((n) => n.pitch);
      expect(Math.max(...ps) - Math.min(...ps)).toBeLessThanOrEqual(14);
      const moves = ns.slice(1).map((n, i) => Math.abs(n.pitch - ns[i].pitch)).sort((a, b) => a - b);
      expect(moves[Math.floor(moves.length / 2)]).toBeLessThanOrEqual(7); // steps; the fifth-and-octave riffs move further
      expect(new Set(ps.map((p) => p % 12)).size).toBeGreaterThanOrEqual(2);
      expect(new Set(ps.map((p) => p % 12)).size).toBeLessThanOrEqual(5);
      // two-bar cell: bars 1 and 3 equal, bars 2 and 4 equal; the second bar starts like the first
      expect(barNotes(ns, 2)).toEqual(barNotes(ns, 0));
      expect(barNotes(ns, 3)).toEqual(barNotes(ns, 1));
      expect(barNotes(ns, 1).filter(([s]) => s < 8)).toEqual(barNotes(ns, 0).filter(([s]) => s < 8));
      // the last bar of the phrase ends with a 16th fill
      expect(barNotes(ns, 7).filter(([s]) => s >= 12).map(([s]) => s)).toEqual([12, 13, 14, 15]);
    });
  }
  it('is the "hook" style of the generator', () => {
    expect(generatePattern('hook', { root: 5, bars: 4, seed: 3 })).toEqual(packRiff(o(3, 4)));
  });
});

describe('foldRange', () => {
  it('folds a line into one register by octaves', () => {
    const ns = [60, 84, 72, 91].map((pitch, i) => ({ pitch, start: i / 16, length: 1 / 16, velocity: 1 }));
    expect(foldRange(ns, 14).map((n) => n.pitch)).toEqual([60, 72, 72, 67]);
  });
  it('keeps arps, prog and trance leads within an octave and a bit', () => {
    for (const style of ['arp', 'prog', 'trance', 'rollarp'] as const) {
      const ps = generatePattern(style, { root: 5, bars: 8, seed: 1 }).map((n) => n.pitch);
      expect(Math.max(...ps) - Math.min(...ps)).toBeLessThanOrEqual(14);
    }
  });
});
