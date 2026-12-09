// What the sync tells the user about samples it could not upload (issue #157: "Nicht synchronisiert" came with every sync). Pure, tested.

export interface SyncProblems {
  /** Upload or metadata write failed (network, Drive refused): tried again next sync. */
  failed: string[];
  /** The audio is neither on this device nor reachable in Drive: nothing this device can upload. */
  missing: string[];
}

const list = (names: string[]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` und ${names.length - 3} weitere` : ''}`;

/** One line for the sync status (Einstellungen), or undefined when all went up. */
export function problemsText(p: SyncProblems): string | undefined {
  const parts: string[] = [];
  if (p.failed.length) parts.push(`${p.failed.length} Sample(s) nicht hochgeladen (nächster Versuch beim nächsten Abgleich): ${list(p.failed)}`);
  if (p.missing.length) {
    parts.push(`${p.missing.length} Sample(s) ohne Audio auf diesem Gerät und in Drive: ${list(p.missing)}. Auf dem Gerät, das sie hat, synchronisieren, oder in der Library löschen.`);
  }
  return parts.length ? parts.join(' ') : undefined;
}

/** A stable key of a problem set: the same problems are toasted once, not on every sync. */
export function problemsKey(p: SyncProblems): string {
  return [...p.failed.map((n) => `f:${n}`), ...p.missing.map((n) => `m:${n}`)].sort().join('\n');
}

/** The toast to show after a sync: always on a manual sync, otherwise only when the problems changed since the last toast. */
export function problemsToast(p: SyncProblems, lastKey: string, manual: boolean): { text?: string; key: string } {
  const key = problemsKey(p);
  if (!key) return { key };
  if (!manual && key === lastKey) return { key };
  const n = p.failed.length + p.missing.length;
  return { key, text: `${n} Sample(s) nicht synchronisiert: ${list([...p.failed, ...p.missing])}. Details unter Einstellungen.` };
}
