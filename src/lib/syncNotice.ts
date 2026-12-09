// What the sync tells the user about samples it could not upload (issue #157: "Nicht synchronisiert" came again and
// again). Automatic syncs never toast these: they only fill the status in Einstellungen, where the samples can be
// repaired. Pure, tested.

export interface SyncProblem {
  id: string;
  name: string;
  /**
   * failed = the upload or metadata write failed (retried later).
   * missing = confirmed absent: not on this device and Drive answered 404/410 or an empty file. Einstellungen may offer removal.
   * unchecked = the audio could not be checked (offline, 5xx, rate limit). Retried later; never offered for removal.
   */
  kind: 'failed' | 'missing' | 'unchecked';
}

/** After a failed upload an automatic sync waits this long before it tries that sample again (a manual sync always tries). */
export const RETRY_AFTER_MS = 10 * 60_000;

const list = (names: string[]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` und ${names.length - 3} weitere` : ''}`;

/** Whether a sample whose upload failed at `lastFail` is tried again now. */
export function retryDue(lastFail: number | undefined, now: number, manual: boolean): boolean {
  return manual || lastFail === undefined || now - lastFail >= RETRY_AFTER_MS;
}

/** One short line for the sync status (Einstellungen), or undefined when all went up. */
export function problemsText(problems: SyncProblem[]): string | undefined {
  if (!problems.length) return undefined;
  const missing = problems.filter((p) => p.kind === 'missing').length;
  const unchecked = problems.filter((p) => p.kind === 'unchecked').length;
  const failed = problems.length - missing - unchecked;
  const parts: string[] = [];
  if (failed) parts.push(`${failed} nicht hochgeladen`);
  if (missing) parts.push(`${missing} ohne Audio`);
  if (unchecked) parts.push(`${unchecked} konnte nicht geprüft werden, später erneut versuchen`);
  return `${problems.length} Sample(s) nicht synchronisiert (${parts.join(', ')}).`;
}

/** The status line and list after the user removed some problem samples. The warning is rebuilt so it cannot keep a stale count. */
export function withoutProblems(problems: SyncProblem[] | undefined, removedIds: Iterable<string>): { problems: SyncProblem[]; warning?: string } {
  const gone = new Set(removedIds);
  const left = (problems ?? []).filter((p) => !gone.has(p.id));
  return { problems: left, warning: problemsText(left) };
}

/** Only a confirmed miss may be deleted from the library. Everything else is a retry. */
export function canRemoveProblem(kind: SyncProblem['kind']): boolean {
  return kind === 'missing';
}

/** Short label in the Einstellungen list. Unchecked samples say to retry, not that the audio is gone. */
export function problemKindText(kind: SyncProblem['kind']): string {
  if (kind === 'missing') return 'ohne Audio';
  if (kind === 'unchecked') return 'konnte nicht geprüft werden, später erneut versuchen';
  return 'nicht hochgeladen';
}

/** The toast after a sync: only when the user asked for the sync ("Jetzt synchronisieren"), never on automatic ones. */
export function problemsToast(problems: SyncProblem[], manual: boolean): string | undefined {
  if (!manual || !problems.length) return undefined;
  return `${problems.length} Sample(s) nicht synchronisiert: ${list(problems.map((p) => p.name))}. Details unter Einstellungen.`;
}
