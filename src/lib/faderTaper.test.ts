import { faderGain, faderRatio } from './faderTaper';

describe('faderTaper', () => {
  it('is its own inverse over the whole travel', () => {
    for (const max of [1.2, 1.5]) for (let r = 0; r <= 1.0001; r += 0.05) expect(faderRatio(faderGain(r, max), max)).toBeCloseTo(Math.min(r, 1), 5);
  });
  it('ends at silence and at the top gain', () => {
    expect(faderGain(0, 1.5)).toBe(0);
    expect(faderGain(1, 1.5)).toBeCloseTo(1.5, 6);
    expect(faderRatio(0, 1.5)).toBe(0);
    expect(faderRatio(1.5, 1.5)).toBeCloseTo(1, 6);
  });
  it('gives the range below 0 dB most of the travel', () => {
    const at = (db: number) => faderRatio(Math.pow(10, db / 20), 1.5);
    expect(at(0)).toBeGreaterThan(0.85);
    expect(at(-6)).toBeGreaterThan(0.7);
    expect(at(-12)).toBeGreaterThan(0.5);
    expect(at(-24)).toBeGreaterThan(0.3);
    // a plain linear fader had -12 dB at 17 % of the travel
    expect(at(-12)).toBeGreaterThan(0.17 * 3);
  });
  it('is monotonic', () => {
    let last = -1;
    for (let r = 0; r <= 1; r += 0.01) {
      const g = faderGain(r, 1.5);
      expect(g).toBeGreaterThanOrEqual(last);
      last = g;
    }
  });
});
