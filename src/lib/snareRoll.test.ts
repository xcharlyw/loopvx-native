import type { Section } from './arranger';
import { ROLL_BARS, rollClips, rollHits, snareRolls } from './snareRoll';

const sec = (id: Section['id'], start: number, bars: number): Section => ({ id, label: id, start, bars });

describe('rollHits', () => {
  it('speeds up in four stages: 1/2, 1/4, 1/8 and 1/16 notes over four bars', () => {
    const hits = rollHits(4);
    const inBar = (n: number) => hits.filter((h) => h.at >= n && h.at < n + 1);
    expect(inBar(0)).toHaveLength(2);
    expect(inBar(1)).toHaveLength(4);
    expect(inBar(2)).toHaveLength(8);
    expect(inBar(3)).toHaveLength(16);
    expect(inBar(0)[0].step).toBe(0.5);
    expect(inBar(3)[0].step).toBe(1 / 16);
  });

  it('never gets slower, covers the whole roll and gets louder', () => {
    const hits = rollHits(4);
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i].step).toBeLessThanOrEqual(hits[i - 1].step);
      expect(hits[i].gainDb).toBeGreaterThanOrEqual(hits[i - 1].gainDb);
      expect(hits[i].at).toBeCloseTo(hits[i - 1].at + hits[i - 1].step, 9);
    }
    const last = hits[hits.length - 1];
    expect(last.at + last.step).toBeCloseTo(4, 9);
    expect(hits[0].gainDb).toBe(-18);
    expect(last.gainDb).toBeGreaterThan(-2);
  });

  it('also works for shorter rolls and for nothing', () => {
    const one = rollHits(1);
    expect(one[0]).toMatchObject({ at: 0, step: 0.5 });
    expect(one.map((h) => h.step)).toEqual([...one.map((h) => h.step)].sort((a, b) => b - a)); // only ever faster
    expect(one[one.length - 1].at + one[one.length - 1].step).toBeCloseTo(1, 9);
    expect(rollHits(0)).toEqual([]);
    const two = rollHits(2);
    expect(two[0].step).toBe(0.5);
    expect(two[two.length - 1].step).toBe(1 / 16);
  });
});

describe('rollClips', () => {
  it('makes one clip per hit that never rings into the next hit or loops its sample', () => {
    const clips = rollClips({ sampleId: 's1', bar: 28, bars: 4, hitBars: 0.1 });
    expect(clips).toHaveLength(30);
    expect(clips[0].start).toBe(28);
    expect(clips.every((c) => c.sampleId === 's1' && c.start >= 28 && c.start < 32)).toBe(true);
    expect(clips.every((c) => c.length <= 0.1 + 1e-9)).toBe(true);
    // the 1/2 hits are cut at the sample's own length, the 1/16 hits at their gap
    expect(clips[0].length).toBeCloseTo(0.1, 9);
    expect(clips[clips.length - 1].length).toBeCloseTo(1 / 16, 9);
  });
});

describe('snareRolls', () => {
  it('puts a four-bar roll into every drop that follows a section', () => {
    const rolls = snareRolls([sec('intro', 0, 16), sec('build', 16, 16), sec('drop', 32, 32), sec('break', 64, 16), sec('build2', 80, 8), sec('drop2', 88, 32)], { id: 'snare', bars: 0.2 });
    expect(rolls).toEqual([
      { sampleId: 'snare', bar: 28, bars: ROLL_BARS, hitBars: 0.2 },
      { sampleId: 'snare', bar: 84, bars: ROLL_BARS, hitBars: 0.2 },
    ]);
  });

  it('shortens the roll to the section before the drop and skips a drop at the very start', () => {
    expect(snareRolls([sec('build', 0, 2), sec('drop', 2, 16)], { id: 's' })[0]).toEqual({ sampleId: 's', bar: 0, bars: 2 });
    expect(snareRolls([sec('drop', 0, 16)], { id: 's' })).toEqual([]);
  });
});
