// The library's key filter (Karl: "filter by key not working: minor, major, C, C# …"): a note and/or a mode, independent of the project key.

export const KEY_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export type KeyMode = 'minor' | 'major';
export interface KeyPick {
  note?: string;
  mode?: KeyMode;
}

const FLAT: Record<string, string> = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };

/** "F# minor" → { note: 'F#', mode: 'minor' }; "Bb" → { note: 'A#' } (a key without a mode fits both). */
export function splitKey(key: string | undefined): KeyPick | undefined {
  const m = /^\s*([A-Ga-g])([#b]?)\s*(.*)$/.exec(key ?? '');
  if (!m) return undefined;
  const raw = m[1].toUpperCase() + m[2];
  const note = FLAT[raw] ?? raw;
  const rest = m[3].toLowerCase();
  const mode: KeyMode | undefined = rest.startsWith('min') || rest === 'm' ? 'minor' : rest.startsWith('maj') ? 'major' : undefined;
  return { note, mode };
}

/** A sample passes when its key has the picked note and mode; a key without a mode passes any mode, a sample without a key passes nothing once a pick is set. */
export function keyPicked(key: string | undefined, pick: KeyPick): boolean {
  if (!pick.note && !pick.mode) return true;
  const k = splitKey(key);
  if (!k) return false;
  if (pick.note && k.note !== pick.note) return false;
  if (pick.mode && k.mode && k.mode !== pick.mode) return false;
  return true;
}
