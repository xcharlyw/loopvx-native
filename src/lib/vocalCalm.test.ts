import { calmSplit, MAX_CALM, pauseSeconds } from './vocalCalm';

describe('calmSplit', () => {
  it('keeps the knob as stability up to 100 % without pauses or slowing', () => {
    expect(calmSplit(0.35)).toEqual({ stability: 0.35, pauseBeats: 0, slow: 1 });
    expect(calmSplit(1)).toEqual({ stability: 1, pauseBeats: 0, slow: 1 });
  });

  it('beyond 100 % speaks a bit slower and rests one beat per 100 %', () => {
    expect(calmSplit(2)).toEqual({ stability: 1, pauseBeats: 1, slow: 0.9 });
    expect(calmSplit(3)).toEqual({ stability: 1, pauseBeats: 2, slow: 0.8 });
    expect(calmSplit(1.5)).toEqual({ stability: 1, pauseBeats: 0.5, slow: 0.95 });
  });

  it('clamps and falls back', () => {
    expect(calmSplit(9)).toEqual(calmSplit(MAX_CALM));
    expect(calmSplit(-1)).toEqual({ stability: 0, pauseBeats: 0, slow: 1 });
    expect(calmSplit(undefined)).toEqual({ stability: 0.5, pauseBeats: 0, slow: 1 });
  });
});

describe('pauseSeconds', () => {
  it('turns beats into seconds at the project tempo', () => {
    expect(pauseSeconds(2, 150)).toBe(0.8);
    expect(pauseSeconds(4, 120)).toBe(2);
  });

  it('is zero without beats or a tempo', () => {
    expect(pauseSeconds(0, 150)).toBe(0);
    expect(pauseSeconds(2, 0)).toBe(0);
  });
});
