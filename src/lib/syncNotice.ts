// What the sync tells the user about samples it could not upload (issue #157: "Nicht synchronisiert" came again and
// again). Automatic syncs never toast these: they only fill the status in Einstellungen, where the samples can be
// repaired. Pure, tested.

export interface SyncProblem {
  id: string;
  name: string;
  /** failed = the upload or metadata write failed (network, Drive refused); missing = no audio on this device or in Drive. */
  kind: 'failed' | 'missing';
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
  const failed = problems.length - missing;
  const parts: string[] = [];
  if (failed) parts.push(`${failed} nicht hochgeladen`);
  if (missing) parts.push(`${missing} ohne Audio`);
  return `${problems.length} Sample(s) nicht synchronisiert (${parts.join(', ')}).`;
}

/** The toast after a sync: only when the user asked for the sync ("Jetzt synchronisieren"), never on automatic ones. */
export function problemsToast(problems: SyncProblem[], manual: boolean): string | undefined {
  if (!manual || !problems.length) return undefined;
  return `${problems.length} Sample(s) nicht synchronisiert: ${list(problems.map((p) => p.name))}. Details unter Einstellungen.`;
}
