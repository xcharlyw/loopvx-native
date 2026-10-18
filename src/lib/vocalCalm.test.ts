import { calmSplit, MAX_CALM, pauseSeconds } from './vocalCalm';

describe('calmSplit', () => {
  it('keeps the knob as stability up to 100 % without pauses', () => {
    expect(calmSplit(0.35)).toEqual({ stability: 0.35, pauseBeats: 0 });
    expect(calmSplit(1)).toEqual({ stability: 1, pauseBeats: 0 });
  });

  it('adds two beats of silence per 100 % beyond 100 %', () => {
    expect(calmSplit(2)).toEqual({ stability: 1, pauseBeats: 2 });
    expect(calmSplit(3)).toEqual({ stability: 1, pauseBeats: 4 });
    expect(calmSplit(1.5)).toEqual({ stability: 1, pauseBeats: 1 });
  });

  it('clamps and falls back', () => {
    expect(calmSplit(9).pauseBeats).toBe(2 * (MAX_CALM - 1));
    expect(calmSplit(-1)).toEqual({ stability: 0, pauseBeats: 0 });
    expect(calmSplit(undefined)).toEqual({ stability: 0.5, pauseBeats: 0 });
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
