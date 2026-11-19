import { pitchClasses, reworkAnthem, schranzRiff, SCALES, type MelodyOpts } from './melody';
import { generatePattern } from './patterns';
import { seededRandom } from './patterns';
import { GENRES } from './genre';
import { parsePlan } from './arrangePlan';

const opts = (seed: number, scale: MelodyOpts['scale'] = 'minor', bars = 8): MelodyOpts => ({ root: 5, scale, bars, rand: seededRandom(seed) });
const step = (start: number) => Math.round(start * 16);

describe('Schranz riff', () => {
  it('stays in key in every scale and never hits on the beat', () => {
    for (const sc of SCALES)
      for (let seed = 1; seed < 20; seed++) {
        const notes = schranzRiff(opts(seed, sc.id));
        const key = pitchClasses(5, sc.id);
        expect(notes.every((n) => key.has(((n.pitch % 12) + 12) % 12))).toBe(true);
        expect(notes.every((n) => step(n.start) % 4 !== 0)).toBe(true); // the kick is left alone
      }
  });
  it('repeats its rhythm every bar and drops the fourth bar an octave', () => {
    const notes = schranzRiff(opts(4));
    const bar = (b: number) => notes.filter((n) => Math.floor(n.start + 1e-9) === b);
    expect(bar(1).map((n) => step(n.start) - 16)).toEqual(bar(0).map((n) => step(n.start)));
    const lowest = (b: number) => Math.min(...bar(b).map((n) => n.pitch));
    expect(lowest(3)).toBe(lowest(0) - 12);
  });
  it('uses the flat second as tension in the Phrygian scale', () => {
    const notes = schranzRiff(opts(2, 'phrygian'));
    const pcs = new Set(notes.map((n) => (((n.pitch - 5) % 12) + 12) % 12));
    expect(pcs.has(1)).toBe(true);
  });
});

describe('rework anthem', () => {
  it('is in key, with long notes, and ends each 8-bar phrase on the root', () => {
    for (let seed = 1; seed < 20; seed++) {
      const notes = reworkAnthem(opts(seed));
      const key = pitchClasses(5, 'minor');
      expect(notes.every((n) => key.has(((n.pitch % 12) + 12) % 12))).toBe(true);
      expect(notes.every((n) => n.length >= 1 / 4 - 1e-9)).toBe(true);
      const last = notes.filter((n) => n.start < 8 - 1e-9).sort((a, b) => a.start - b.start).pop()!;
      expect((((last.pitch - 5) % 12) + 12) % 12).toBe(0);
    }
  });
});

describe('Schranz and Baile drums', () => {
  it('kit-schranz: kick on every beat, the clap only on beat 4 of every second bar, toks between', () => {
    const notes = generatePattern('kit-schranz', { root: 0, bars: 2, seed: 3 });
    expect(notes.filter((n) => n.pitch === 36).map((n) => step(n.start))).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
    expect(notes.filter((n) => n.pitch === 39).map((n) => step(n.start))).toEqual([28]);
    expect(notes.filter((n) => n.pitch === 37).every((n) => step(n.start) % 4 !== 0)).toBe(true);
  });
  it('kit-baile: the tamborzão on the toms over four-on-the-floor', () => {
    const notes = generatePattern('kit-baile', { root: 0, bars: 1, seed: 1 });
    expect(notes.filter((n) => n.pitch === 36)).toHaveLength(4);
    expect(notes.filter((n) => [41, 45, 48].includes(n.pitch)).map((n) => step(n.start))).toEqual([0, 3, 6, 10, 12]);
  });
});

describe('Schranz genre', () => {
  it('builds with the Schranz riff and drums, and the AI plan may name them', () => {
    expect(GENRES.schranz.lead).toBe('schranz');
    expect(GENRES.schranz.drums).toBe('kit-schranz');
    const plan = parsePlan({ scope: 'full', sections: [{ type: 'intro', bars: 16 }, { type: 'drop', bars: 32 }], styles: { lead: 'schranz', drums: 'kit-baile' } });
    expect(plan?.styles?.lead).toBe('schranz');
    expect(plan?.styles?.drums).toBe('kit-baile');
  });
});
