// The device only caches audio: Google Drive holds every sample. When the cache grows past its limit the samples used longest ago go,
// but never one that is not confirmed in Drive with a copy of the same size (an empty or cut-short Drive file is no copy), one the
// open project plays, or one in `keep`. Pure, tested.

export interface CacheEntry {
  id: string;
  bytes: number;
  /** When the sample was last played or loaded (0 = unknown, goes first). */
  usedAt: number;
}

/** Ids to remove from the device, oldest use first, until the rest fits `limit` bytes. */
export function planEviction(entries: CacheEntry[], driveSizes: ReadonlyMap<string, number>, keep: ReadonlySet<string>, limit: number): string[] {
  let total = entries.reduce((sum, e) => sum + e.bytes, 0);
  const out: string[] = [];
  const candidates = entries.filter((e) => e.bytes > 0 && driveSizes.get(e.id) === e.bytes && !keep.has(e.id)).sort((a, b) => a.usedAt - b.usedAt || b.bytes - a.bytes);
  for (const e of candidates) {
    if (total <= limit) break;
    out.push(e.id);
    total -= e.bytes;
  }
  return out;
}
