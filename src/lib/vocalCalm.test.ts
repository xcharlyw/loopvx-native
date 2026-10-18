import { calmSplit, MAX_CALM, stretchedBpm } from './vocalCalm';

describe('calmSplit', () => {
  it('keeps the knob as stability up to 100 % without stretching', () => {
    expect(calmSplit(0.35)).toEqual({ stability: 0.35, stretch: 1 });
    expect(calmSplit(1)).toEqual({ stability: 1, stretch: 1 });
  });

  it('stretches the take beyond 100 %: 200 % twice, 300 % three times as long', () => {
    expect(calmSplit(2)).toEqual({ stability: 1, stretch: 2 });
    expect(calmSplit(3)).toEqual({ stability: 1, stretch: 3 });
    expect(calmSplit(1.5)).toEqual({ stability: 1, stretch: 1.5 });
  });

  it('clamps and falls back', () => {
    expect(calmSplit(9).stretch).toBe(MAX_CALM);
    expect(calmSplit(-1)).toEqual({ stability: 0, stretch: 1 });
    expect(calmSplit(undefined)).toEqual({ stability: 0.5, stretch: 1 });
  });
});

describe('stretchedBpm', () => {
  it('makes a clip play at 1/stretch speed', () => {
    expect(150 / stretchedBpm(150, 2)).toBeCloseTo(0.5, 5);
    expect(150 / stretchedBpm(150, 3)).toBeCloseTo(1 / 3, 3);
  });
});
