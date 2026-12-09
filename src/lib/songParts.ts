/**
 * Songaufbau markers. The editor keeps [Strophe] / [Hook] / [Break] (and a [Title] line).
 * Speaking and singing use the lyric lines only: the markers are stripped first.
 */

export const PART_NAMES = ['Strophe', 'Hook', 'Break'] as const;
export type PartName = (typeof PART_NAMES)[number];

export interface SongPart {
  name: PartName;
  /** Lyric lines of this part, without the marker and without blank lines. */
  lines: string[];
}

export interface SplitSong {
  /** Lines before the first part marker (a title line, a note). */
  preamble: string[];
  parts: SongPart[];
}

const BRACKET = /^\[[^\]\n]+\]$/;

/** A line that is only a [Name] marker, such as [Strophe] or [Dark Desire]. */
export function isBracketMarker(line: string): boolean {
  return BRACKET.test(line.trim());
}

export function isPartName(value: unknown): value is PartName {
  return value === 'Strophe' || value === 'Hook' || value === 'Break';
}

function canonicalPart(name: string): PartName {
  const lower = name.toLowerCase();
  if (lower === 'strophe') return 'Strophe';
  if (lower === 'hook') return 'Hook';
  return 'Break';
}

/**
 * A part marker at the start of a line. Trailing words on the same line are the first lyric line
 * ("[Hook] Bauch von Wien"), so a sloppy answer still splits.
 */
export function readPart(line: string): { name: PartName; rest: string } | null {
  const m = line.trim().match(/^\[(Strophe|Hook|Break)\]\s*(.*)$/i);
  if (!m) return null;
  return { name: canonicalPart(m[1]), rest: m[2].trim() };
}

/** Lyric lines only: no marker lines, no blanks. */
export function lyricLines(lines: string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    const part = readPart(raw);
    if (part) {
      if (part.rest) out.push(part.rest);
      continue;
    }
    const line = raw.trim();
    if (line && !isBracketMarker(line)) out.push(line);
  }
  return out;
}

function normalize(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** Split a song into the preamble and its [Strophe] / [Hook] / [Break] parts. */
export function splitSong(text: string): SplitSong {
  const preamble: string[] = [];
  const parts: SongPart[] = [];
  let current: SongPart | null = null;
  for (const raw of normalize(text).split('\n')) {
    const part = readPart(raw);
    if (part) {
      if (current && current.lines.length) parts.push(current);
      current = { name: part.name, lines: [] };
      if (part.rest) current.lines.push(part.rest);
      continue;
    }
    const line = raw.trim();
    if (!line) continue;
    if (!current) {
      preamble.push(line);
      continue;
    }
    if (isBracketMarker(line)) continue;
    current.lines.push(line);
  }
  if (current && current.lines.length) parts.push(current);
  return { preamble, parts };
}

export function parseParts(text: string): SongPart[] {
  return splitSong(text).parts;
}

/** The song as the editor shows it: preamble, then each part under its marker, one blank line between parts. */
export function formatSong(song: SplitSong): string {
  const body = song.parts.map((p) => `[${p.name}]\n${p.lines.join('\n')}`).join('\n\n');
  const head = song.preamble.join('\n');
  if (head && body) return `${head}\n\n${body}`;
  return body || head;
}

/** Replace one part (by its index in parseParts) and keep the others. Unknown index: the text stays. */
export function replacePart(text: string, index: number, lines: string[]): string {
  const song = splitSong(text);
  const next = lyricLines(lines);
  if (!song.parts[index] || !next.length) return text;
  return formatSong({
    preamble: song.preamble,
    parts: song.parts.map((p, i) => (i === index ? { name: p.name, lines: next } : p)),
  });
}

/** Append lyric lines to one part. Markers in `lines` are not inserted again. */
export function extendPart(text: string, index: number, lines: string[]): string {
  const song = splitSong(text);
  const extra = lyricLines(lines);
  if (!song.parts[index] || !extra.length) return text;
  return formatSong({
    preamble: song.preamble,
    parts: song.parts.map((p, i) => (i === index ? { name: p.name, lines: [...p.lines, ...extra] } : p)),
  });
}

/**
 * The words a voice speaks or sings. [Strophe] / [Hook] / [Break] and a [Title] line are dropped.
 * Parts stay separated by one blank line. A text with no part markers keeps its own line breaks.
 */
export function stripPartMarkers(text: string): string {
  const song = splitSong(text);
  if (!song.parts.length) {
    return normalize(text)
      .split('\n')
      .filter((l) => !isBracketMarker(l))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  const head = song.preamble.filter((l) => !isBracketMarker(l));
  const blocks = song.parts.map((p) => p.lines.join('\n'));
  return [...head, ...blocks].filter((b) => b.trim()).join('\n\n').trim();
}

/** Lyrics for the voice, or the prompt when the lyrics were only markers. */
export function vocalWords(lyrics?: string, prompt?: string): string {
  return stripPartMarkers(lyrics ?? '') || stripPartMarkers(prompt ?? '');
}
