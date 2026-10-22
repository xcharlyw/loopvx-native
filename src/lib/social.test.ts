import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { friends, patchSocial, useFriends, useSocial } from './social';

jest.mock('./supabase', () => ({ supabase: jest.fn(), getSession: jest.fn(async () => null) }));
jest.mock('./store', () => ({ getState: jest.fn(), setState: jest.fn(), toast: jest.fn() }));

describe('useFriends', () => {
  beforeEach(() => patchSocial({ following: ['a', 'b', 'c'], followers: ['b', 'c', 'd'] }));

  it('renders once and keeps the same array while nothing changes (no render loop, React #185)', () => {
    const seen: string[][] = [];
    const Probe = () => {
      seen.push(useFriends());
      return null;
    };
    let root!: ReturnType<typeof create>;
    act(() => {
      root = create(createElement(Probe));
    });
    act(() => patchSocial({ unread: { r1: 1 } })); // unrelated change
    act(() => root.update(createElement(Probe)));
    expect(seen[0]).toEqual(['b', 'c']);
    expect(new Set(seen).size).toBe(1);
    expect(seen.length).toBeLessThan(5);
  });

  it('follows a new mutual follow', () => {
    const seen: string[][] = [];
    const Probe = () => {
      seen.push(useFriends());
      return null;
    };
    act(() => {
      create(createElement(Probe));
    });
    act(() => patchSocial({ followers: ['a', 'b', 'c'] }));
    expect(seen[seen.length - 1]).toEqual(['a', 'b', 'c']);
  });

  it('documents why the selector form is forbidden: it is a new array on every call', () => {
    expect(useSocial).toBeDefined();
    const st = { following: ['a'], followers: ['a'] } as Parameters<typeof friends>[0];
    expect(friends(st)).not.toBe(friends(st));
  });
});
