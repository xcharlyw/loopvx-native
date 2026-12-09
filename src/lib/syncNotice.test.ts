import { problemsText, problemsToast, retryDue, RETRY_AFTER_MS, type SyncProblem } from './syncNotice';

describe('sync problem notices (issue #157)', () => {
  const p: SyncProblem[] = [
    { id: 'k', name: 'Kick.wav', kind: 'failed' },
    { id: 'v', name: 'Vox.wav', kind: 'missing' },
    { id: 'h', name: 'Hat.wav', kind: 'missing' },
  ];

  it('never toasts on an automatic sync, only when the user asked', () => {
    expect(problemsToast(p, false)).toBeUndefined();
    expect(problemsToast(p, true)).toContain('3 Sample(s) nicht synchronisiert');
    expect(problemsToast([], true)).toBeUndefined();
  });

  it('sums the problems up in one short line', () => {
    expect(problemsText([])).toBeUndefined();
    expect(problemsText(p)).toBe('3 Sample(s) nicht synchronisiert (1 nicht hochgeladen, 2 ohne Audio).');
  });

  it('waits before an automatic sync retries a failed upload', () => {
    expect(retryDue(undefined, 1000, false)).toBe(true);
    expect(retryDue(1000, 1000 + RETRY_AFTER_MS - 1, false)).toBe(false);
    expect(retryDue(1000, 1000 + RETRY_AFTER_MS, false)).toBe(true);
    expect(retryDue(1000, 1001, true)).toBe(true);
  });
});
