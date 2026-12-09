/**
 * "Text verbessern" (issue #122): the Vocals "Original" chip and the length of a song
 * that may be sent to Gemini. Pure, so the UI and api/lyrics share one rule.
 *
 * A version used to be the first 3000 characters and 64 lines. "Übernehmen" then
 * replaced the whole field, so the rest of the song was gone. Over the limit we
 * refuse, and a cut version is never written back.
 */

/** What one improve request may carry. Longer texts are refused, not sliced. */
export const MAX_IMPROVE_CHARS = 3000;
export const MAX_IMPROVE_LINES = 64;
/** The old per-line cut. A line of exactly this length that is a prefix of a longer source line was sliced. */
export const MAX_IMPROVE_LINE = 160;
/** Abuse ceiling for a model answer. Past it the version is dropped whole, not shortened. */
export const ABUSE_IMPROVE_LINES = 200;
export const ABUSE_IMPROVE_LINE = 4000;

/** The text as the improve prompt sees it: no control characters, Unix newlines, trimmed. */
export function normalizeLyrics(text: string): string {
  return text.replace(/[\u0000-\u0008]/g, '').replace(/\r\n?/g, '\n').trim();
}

/**
 * German warning when improving `text` would have to drop the end. null when it fits.
 * Blank lines in the middle count: they are part of the song's shape.
 */
export function improveLengthWarning(text: string): string | null {
  const clean = normalizeLyrics(text);
  if (!clean) return null;
  const lines = clean.split('\n');
  const tooLines = lines.length > MAX_IMPROVE_LINES;
  const tooChars = clean.length > MAX_IMPROVE_CHARS;
  if (!tooLines && !tooChars) return null;
  const parts: string[] = [];
  if (tooLines) parts.push(`${lines.length} Zeilen (höchstens ${MAX_IMPROVE_LINES})`);
  if (tooChars) parts.push(`${clean.length} Zeichen (höchstens ${MAX_IMPROVE_CHARS})`);
  return `Text zu lang: ${parts.join(' und ')}. Das Ende würde beim Verbessern verloren gehen. Kürze den Text oder verbessere ihn in Teilen.`;
}

/** Field text plus what the Vocals / Songtext "Original" chip would put back. null hides the chip. */
export interface LyricUndo {
  lyrics: string;
  snapshot: string | null;
}

/**
 * An improvement replaced the field. Remember the text it replaced, but only the first
 * time: a second improvement still restores the text from before the first one.
 */
export function undoAfterImprove(state: LyricUndo, improved: string): LyricUndo {
  return { lyrics: improved, snapshot: state.snapshot ?? state.lyrics };
}

/**
 * The user typed. Once the field is no longer the improved text, "Original" would
 * write the older snapshot over the edit, so the chip goes away.
 */
export function undoAfterEdit(state: LyricUndo, next: string): LyricUndo {
  if (next === state.lyrics) return state;
  return { lyrics: next, snapshot: null };
}

/**
 * A draft ("In AI Vocals") or a preset replaced the field. The previous snapshot
 * belongs to another text, even when the letters happen to match.
 */
export function undoDrop(state: LyricUndo, next: string): LyricUndo {
  return { lyrics: next, snapshot: null };
}

/** "Original": put the snapshot back and hide the chip. A hidden chip changes nothing. */
export function undoRestore(state: LyricUndo): LyricUndo {
  if (state.snapshot === null) return state;
  return { lyrics: state.snapshot, snapshot: null };
}

export type CommitResult = { ok: true; text: string } | { ok: false; warning: string };

const CUT_WARNING = 'Die Verbesserung ist kürzer als dein Text und würde das Ende abschneiden. Der Text bleibt unverändert.';

/**
 * The text "Übernehmen" and the Vocals chip may write.
 * A song over the limit stays as it is. A line cut at the old 160-character cap
 * (a prefix of a longer source line) is refused too, so the field does not lose its ending.
 */
export function commitImproved(original: string, lines: string[]): CommitResult {
  const src = normalizeLyrics(original);
  const tooLong = improveLengthWarning(src);
  if (tooLong) return { ok: false, warning: tooLong };
  const srcLines = src === '' ? [] : src.split('\n');
  const kept = lines.map((l) => l.trim());
  // A line cut at the old 160-character cap is a prefix of the source line. Do not write that head back.
  const lostLineEnd = kept.some((l, i) => {
    const srcLine = srcLines[i] ?? '';
    return l.length === MAX_IMPROVE_LINE && srcLine.length > MAX_IMPROVE_LINE && srcLine.startsWith(l);
  });
  if (lostLineEnd) return { ok: false, warning: CUT_WARNING };
  return { ok: true, text: kept.join('\n') };
}
