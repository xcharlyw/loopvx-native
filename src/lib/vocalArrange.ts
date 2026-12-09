import type { Role, SectionId } from './arranger';

// Where an AI vocal sits, and which text it sings. Pure: the panel and the builder both use it, and the tests lock it.
// A song text is parts separated by a blank line (the same split "Anhängen" writes). Each part is placed on its own
// section; without a text the arranger keeps its fixed vocal spans.

export type VocalLanguage = 'de' | 'es' | 'en' | 'pt';

export interface LyricPart {
  text: string;
  lines: number;
}

/** The user's own words for the vocal: current lyrics, else a saved song text. The model's hook lines are only a fallback. */
export interface VocalSource {
  text?: string;
  language?: VocalLanguage;
  voiceId?: string;
  voiceName?: string;
}

const LANGUAGES: VocalLanguage[] = ['de', 'es', 'en', 'pt'];

export const isVocalLanguage = (v: unknown): v is VocalLanguage => typeof v === 'string' && (LANGUAGES as string[]).includes(v);

/** Blank-line parts of a song text, empty blocks dropped. One block (no blank line) is one part. */
export function lyricParts(text: string): LyricPart[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => ({ text: block, lines: block.split('\n').filter((l) => l.trim()).length }))
    .filter((p) => p.lines > 0);
}

/** What the planner is told: how many parts, and how many lines each one has. */
export function lyricPlan(parts: { lines: number }[]): { parts: number; lengths: number[] } | undefined {
  if (!parts.length) return undefined;
  return { parts: parts.length, lengths: parts.map((p) => p.lines) };
}

/** Bars a part wants: about two per line, snapped up to 8, never under 8. */
export function barsForLines(lines: number): number {
  const n = Math.max(1, Math.round(lines));
  return Math.max(8, Math.ceil((n * 2) / 8) * 8);
}

/** Sections a vocal part can land on, in the order the parts are used up. */
const VOCAL_HOSTS: SectionId[] = ['break', 'drop', 'drop2', 'build', 'build2'];

export interface VocalPlace {
  index: number;
  start: number;
  bars: number;
}

/**
 * One place per lyric part, on the break and then the drops (a part the structure has no section for is left out).
 * A section that mutes the vocal is skipped. The part plays from the start of its section, for as many bars as its lines need.
 */
export function vocalPlacements(sections: { id: SectionId; start: number; bars: number; mute?: Role[] }[], parts: { lines: number }[]): VocalPlace[] {
  if (!parts.length) return [];
  const hosts = sections
    .map((s, index) => ({ s, index }))
    .filter(({ s }) => VOCAL_HOSTS.includes(s.id) && !s.mute?.includes('vocal'))
    .sort((a, b) => VOCAL_HOSTS.indexOf(a.s.id) - VOCAL_HOSTS.indexOf(b.s.id) || a.s.start - b.s.start);
  return parts.slice(0, hosts.length).map((part, n) => {
    const { s, index } = hosts[n];
    return { index, start: s.start, bars: Math.min(s.bars, barsForLines(part.lines)) };
  });
}

/** The fields `generateVocal` already takes. The genre, the language, the voice and the user's text win over the model's defaults. */
export function vocalFields(
  recipe: { genre?: string; vocalPrompt?: string; lyrics?: string },
  source: VocalSource,
  bars: number,
): { prompt: string; lyrics: string; bars: number; vocalsOnly: true; genre: string; language?: VocalLanguage; voiceId?: string; voiceName?: string } {
  const lyrics = source.text?.trim() || recipe.lyrics?.trim() || '';
  return {
    prompt: recipe.vocalPrompt?.trim() || 'female techno vocal, dark and hypnotic, breathy, short repeated phrases, no singing runs',
    lyrics,
    bars,
    vocalsOnly: true,
    genre: recipe.genre || 'hard-techno',
    ...(source.language ? { language: source.language } : {}),
    ...(source.voiceId ? { voiceId: source.voiceId, ...(source.voiceName ? { voiceName: source.voiceName } : {}) } : {}),
  };
}
