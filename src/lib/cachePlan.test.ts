import { planEviction } from './cachePlan';

const e = (id: string, bytes: number, usedAt: number) => ({ id, bytes, usedAt });

describe('planEviction', () => {
  const all = new Set(['a', 'b', 'c']);
  it('does nothing under the limit', () => {
    expect(planEviction([e('a', 10, 1), e('b', 10, 2)], all, new Set(), 100)).toEqual([]);
  });
  it('removes the least recently used first until it fits', () => {
    expect(planEviction([e('a', 40, 3), e('b', 40, 1), e('c', 40, 2)], all, new Set(), 80)).toEqual(['b']);
    expect(planEviction([e('a', 40, 3), e('b', 40, 1), e('c', 40, 2)], all, new Set(), 40)).toEqual(['b', 'c']);
  });
  it('never removes what is not in Drive or what is kept', () => {
    expect(planEviction([e('a', 50, 1), e('b', 50, 2), e('x', 50, 0)], new Set(['a', 'b']), new Set(['a']), 10)).toEqual(['b']);
  });
});
