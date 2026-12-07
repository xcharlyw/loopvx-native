import { chunkPlan, overlapBefore, stitchInto } from './stemChunks';

describe('stem chunks', () => {
  it('covers the tune with overlapping pieces', () => {
    const plan = chunkPlan(250, 1, 60, 4);
    expect(plan).toEqual([
      { start: 0, end: 60 },
      { start: 56, end: 116 },
      { start: 112, end: 172 },
      { start: 168, end: 228 },
      { start: 224, end: 250 },
    ]);
    expect(overlapBefore(plan, 0)).toBe(0);
    expect(overlapBefore(plan, 4)).toBe(4);
    expect(chunkPlan(30, 1, 60, 4)).toEqual([{ start: 0, end: 30 }]);
    expect(chunkPlan(60, 1, 60, 4)).toEqual([{ start: 0, end: 60 }]);
  });

  it('crossfades so the pieces of a signal add back to the signal', () => {
    const sr = 100;
    const total = 1234;
    const signal = Float32Array.from({ length: total }, (_, i) => Math.sin(i / 7) + 0.3);
    const plan = chunkPlan(total, sr, 3, 0.4);
    const out = new Float32Array(total);
    plan.forEach((c, i) => stitchInto(out, signal.slice(c.start, c.end), c.start, overlapBefore(plan, i), i + 1 < plan.length ? overlapBefore(plan, i + 1) : 0));
    for (let i = 0; i < total; i++) expect(out[i]).toBeCloseTo(signal[i], 5);
  });
});
