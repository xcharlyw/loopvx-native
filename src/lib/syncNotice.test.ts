import { problemsKey, problemsText, problemsToast } from './syncNotice';

describe('sync problem notices (issue #157)', () => {
  const p = { failed: ['Kick.wav'], missing: ['Vox.wav', 'Hat.wav'] };

  it('toasts a problem set once, again only when it changes or on a manual sync', () => {
    const first = problemsToast(p, '', false);
    expect(first.text).toContain('3 Sample(s) nicht synchronisiert');
    expect(problemsToast(p, first.key, false).text).toBeUndefined();
    expect(problemsToast(p, first.key, true).text).toBeDefined();
    expect(problemsToast({ ...p, failed: [] }, first.key, false).text).toBeDefined();
    expect(problemsToast({ failed: [], missing: [] }, first.key, false)).toEqual({ key: '' });
  });

  it('keys ignore the order of names', () => {
    expect(problemsKey({ failed: [], missing: ['b', 'a'] })).toBe(problemsKey({ failed: [], missing: ['a', 'b'] }));
  });

  it('explains missing audio and shortens long lists', () => {
    expect(problemsText({ failed: [], missing: [] })).toBeUndefined();
    expect(problemsText(p)).toContain('ohne Audio auf diesem Gerät');
    expect(problemsText({ failed: ['1', '2', '3', '4', '5'], missing: [] })).toContain('und 2 weitere');
  });
});
