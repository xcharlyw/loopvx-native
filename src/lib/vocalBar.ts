/** What the AI Vocals bar remembers across a reload: the prompt, the lyrics and the chips. */

const LENGTHS = [4, 8, 16, 32] as const;
const LANGUAGES = ['de', 'es', 'en', 'pt'] as const;
const STYLES = ['rap', 'spoken', 'sing'] as const;
const GENDERS = ['male', 'female'] as const;
const GENRES = ['techno', 'hard-techno', 'schranz', 'melodic-techno', 'tech-house', 'house', 'trance'] as const;

export type VocalBarLanguage = (typeof LANGUAGES)[number];
export type VocalBarStyle = (typeof STYLES)[number];
export type VocalBarGender = (typeof GENDERS)[number];
export type VocalBarGenre = (typeof GENRES)[number];

export interface VocalBarDraft {
  prompt: string;
  lyrics: string;
  bars: number;
  vocalsOnly: boolean;
  gender: VocalBarGender | null;
  style: VocalBarStyle | null;
  language: VocalBarLanguage | null;
  genre: VocalBarGenre | null;
}

/** AsyncStorage key. Not the song-text handoff (`vocalDraft` in the store). */
export const VOCAL_BAR_KEY = 'vocalBar';

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | null =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;

/** A stored draft, or null when nothing usable was saved. Explicit null chips stay null (the user turned them off). */
export function cleanVocalBar(raw: unknown): VocalBarDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const bars = LENGTHS.find((n) => n === o.bars) ?? 8;
  return {
    prompt: typeof o.prompt === 'string' ? o.prompt : '',
    lyrics: typeof o.lyrics === 'string' ? o.lyrics : '',
    bars,
    vocalsOnly: o.vocalsOnly !== false,
    gender: o.gender === null ? null : oneOf(o.gender, GENDERS),
    style: o.style === null ? null : oneOf(o.style, STYLES),
    language: o.language === null ? null : (oneOf(o.language, LANGUAGES) ?? 'de'),
    genre: o.genre === null || o.genre === undefined ? null : oneOf(o.genre, GENRES),
  };
}
