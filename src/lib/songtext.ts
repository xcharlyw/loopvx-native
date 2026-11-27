// The AI Songtext tool (panel `songtext`, Karl: "split the song text tool out of AI Vocals for the overview"): pure helpers.
import type { Genre, LyricIdea } from './lyrics';

export type Lang = 'de' | 'es' | 'en' | 'pt';

/** What the song text tool hands to AI Vocals ("In AI Vocals"): the text, and for the AI voice its style prompt, language and genre. */
export interface VocalDraft {
  lyrics: string;
  prompt?: string;
  language?: Lang;
  genre?: Genre;
  /** A new draft each time, even with the same text. */
  n: number;
}

/** A part added to the song text: separated from what is there by one blank line, trailing spaces trimmed. */
export function appendText(base: string, add: string): string {
  const a = base.replace(/\s+$/, '');
  const b = add.replace(/^\s+|\s+$/g, '');
  if (!b) return a;
  return a ? `${a}\n\n${b}` : b;
}

/** Lines with words in them. */
export const lineCount = (text: string): number => text.split('\n').filter((l) => l.trim()).length;

/** Longer texts, fewer ideas per round (api/lyrics answers in one request). */
export const ideasPerRound = (lines: number): number => (lines <= 4 ? 4 : lines <= 8 ? 3 : 2);

/** The idea as the part of a song it is: its title as a comment line, then the lines. */
export const ideaPart = (idea: LyricIdea, withTitle: boolean): string => (withTitle ? `[${idea.title}]\n` : '') + idea.lines.join('\n');
