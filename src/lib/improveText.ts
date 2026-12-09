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

/**
 * "In AI Vocals" replaced the prompt-bar lyrics. The text that was in the field stays
 * recoverable (one step), even when an older snapshot was already showing.
 * The same letters keep the snapshot that was already there.
 */
export function undoAfterDraft(state: LyricUndo, next: string): LyricUndo {
  if (next === state.lyrics) return state;
  return { lyrics: next, snapshot: state.lyrics };
}

/** The Songtext panel and the prompt bar show at most three improve versions. */
export const IMPROVE_SHOWN = 3;

export function shownVersions<T>(versions: T[]): T[] {
  return versions.slice(0, IMPROVE_SHOWN);
}

/** "Original": put the snapshot back and hide the chip. A hidden chip changes nothing. */
export function undoRestore(state: LyricUndo): LyricUndo {
  if (state.snapshot === null) return state;
  return { lyrics: state.snapshot, snapshot: null };
}

/**
 * Under this share of the source's non-blank lines, a version is clearly shorter
 * (the model dropped the end), not just a tighter line. 4 lines → 3 stays, 4 → 2 does not.
 */
export const SHORT_LINE_RATIO = 0.75;

/** Blank lines split a song into parts (Strophe, Hook, Outro). */
export function sectionCount(lines: string[]): number {
  let n = 0;
  let open = false;
  for (const line of lines) {
    if (line.trim()) {
      if (!open) n += 1;
      open = true;
    } else open = false;
  }
  return n;
}

/**
 * German warning when a version dropped a real part of the song: under 75% of the
 * non-blank lines (once the source has 4 or more), or fewer sections than the source.
 * null when the version only tightened the wording. The field must stay until the user confirms.
 */
export function shorterVersionWarning(original: string, lines: string[]): string | null {
  const src = normalizeLyrics(original);
  if (!src) return null;
  const srcLines = src.split('\n');
  const kept = lines.map((l) => l.trim());
  const srcN = srcLines.filter((l) => l.trim()).length;
  const keptN = kept.filter(Boolean).length;
  const srcParts = sectionCount(srcLines);
  const keptParts = sectionCount(kept);
  const fewLines = srcN >= 4 && keptN < srcN * SHORT_LINE_RATIO;
  const fewParts = srcParts >= 2 && keptParts < srcParts;
  if (!fewLines && !fewParts) return null;
  const detail = srcParts >= 2 && keptParts !== srcParts ? `${keptN} von ${srcN} Zeilen, ${keptParts} von ${srcParts} Teilen` : `${keptN} von ${srcN} Zeilen`;
  return `Kürzer als dein Text (${detail}). Das Ende fehlt vielleicht. Erst „Trotzdem übernehmen“ ersetzt deinen Text.`;
}

export type CommitResult = { ok: true; text: string } | { ok: false; warning: string };

/** A hard refusal (`confirm: false`) or a shorter version that may replace the field only after the user confirms. */
export type TakeResult = { ok: true; text: string } | { ok: false; warning: string; confirm: boolean };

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

/**
 * What "Übernehmen" and the Vocals chip may do. A cut or an over-long source never replaces
 * the field. A clearly shorter version does not either, until `confirmed` (the second tap).
 */
export function prepareTake(original: string, lines: string[], confirmed = false): TakeResult {
  const committed = commitImproved(original, lines);
  if (!committed.ok) return { ok: false, warning: committed.warning, confirm: false };
  const short = shorterVersionWarning(original, lines);
  if (short && !confirmed) return { ok: false, warning: short, confirm: true };
  return { ok: true, text: committed.text };
}
