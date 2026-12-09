import { canRemoveProblem, problemKindText, problemsText, problemsToast, retryDue, withoutProblems, RETRY_AFTER_MS, type SyncProblem } from './syncNotice';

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

  it('words a sample that could not be checked as a retry, without the delete hint', () => {
    const unchecked: SyncProblem = { id: 'u', name: 'Loop.wav', kind: 'unchecked' };
    const text = problemsText([unchecked]);
    expect(text).toContain('konnte nicht geprüft werden, später erneut versuchen');
    expect(text).not.toContain('ohne Audio');
    expect(text).not.toContain('löschen');
    expect(text).not.toContain('Entfernen');
    expect(problemKindText('unchecked')).toBe('konnte nicht geprüft werden, später erneut versuchen');
    expect(problemKindText('missing')).toBe('ohne Audio');
    expect(canRemoveProblem('missing')).toBe(true);
    expect(canRemoveProblem('unchecked')).toBe(false);
    expect(canRemoveProblem('failed')).toBe(false);
  });

  it('rebuilds the warning after some problem samples are removed, so the count cannot stay stale', () => {
    const next = withoutProblems(p, ['v']);
    expect(next.problems.map((x) => x.id)).toEqual(['k', 'h']);
    expect(next.warning).toBe(problemsText(next.problems));
    expect(next.warning).toBe('2 Sample(s) nicht synchronisiert (1 nicht hochgeladen, 1 ohne Audio).');
    expect(next.warning).not.toContain('3 Sample');
    expect(withoutProblems(p, ['k', 'v', 'h'])).toEqual({ problems: [], warning: undefined });
    const mixed = withoutProblems([...p, { id: 'u', name: 'Loop.wav', kind: 'unchecked' }], ['v', 'h']);
    expect(mixed.warning).toContain('konnte nicht geprüft werden, später erneut versuchen');
    expect(mixed.warning).not.toContain('ohne Audio');
  });

  it('waits before an automatic sync retries a failed upload', () => {
    expect(retryDue(undefined, 1000, false)).toBe(true);
    expect(retryDue(1000, 1000 + RETRY_AFTER_MS - 1, false)).toBe(false);
    expect(retryDue(1000, 1000 + RETRY_AFTER_MS, false)).toBe(true);
    expect(retryDue(1000, 1001, true)).toBe(true);
  });
});
