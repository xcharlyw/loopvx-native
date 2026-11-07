import { planEviction } from './cachePlan';

const e = (id: string, bytes: number, usedAt: number) => ({ id, bytes, usedAt });
/** The Drive copies and their sizes, the same as the device copies unless said otherwise. */
const drive = (entries: [string, number][]) => new Map(entries);

describe('planEviction', () => {
  const all = drive([['a', 40], ['b', 40], ['c', 40]]);
  it('does nothing under the limit', () => {
    expect(planEviction([e('a', 10, 1), e('b', 10, 2)], drive([['a', 10], ['b', 10]]), new Set(), 100)).toEqual([]);
  });
  it('removes the least recently used first until it fits', () => {
    expect(planEviction([e('a', 40, 3), e('b', 40, 1), e('c', 40, 2)], all, new Set(), 80)).toEqual(['b']);
    expect(planEviction([e('a', 40, 3), e('b', 40, 1), e('c', 40, 2)], all, new Set(), 40)).toEqual(['b', 'c']);
  });
  it('never removes what is not in Drive or what is kept', () => {
    expect(planEviction([e('a', 50, 1), e('b', 50, 2), e('x', 50, 0)], drive([['a', 50], ['b', 50]]), new Set(['a']), 10)).toEqual(['b']);
  });
  it('never removes the only good copy when the Drive copy is empty or cut short', () => {
    const entries = [e('empty', 50, 0), e('short', 50, 1), e('ok', 50, 2)];
    expect(planEviction(entries, drive([['empty', 0], ['short', 31], ['ok', 50]]), new Set(), 0)).toEqual(['ok']);
  });
});
