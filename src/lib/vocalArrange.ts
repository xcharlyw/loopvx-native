import type { Clip } from '../types';
import { BEATS_PER_BAR } from '../config';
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

/** The fields `generateVocal` already takes. Singing is the default: a voice is sent only when the builder was asked for one. */
export function vocalFields(
  recipe: { genre?: string; vocalPrompt?: string; lyrics?: string },
  source: Pick<VocalSource, 'text' | 'language'>,
  bars: number,
  voice?: { voiceId: string; voiceName?: string } | null,
): { prompt: string; lyrics: string; bars: number; vocalsOnly: true; genre: string; language?: VocalLanguage; voiceId?: string; voiceName?: string } {
  const lyrics = source.text?.trim() || recipe.lyrics?.trim() || '';
  return {
    prompt: recipe.vocalPrompt?.trim() || 'female techno vocal, dark and hypnotic, breathy, short repeated phrases, no singing runs',
    lyrics,
    bars,
    vocalsOnly: true,
    genre: recipe.genre || 'hard-techno',
    ...(source.language ? { language: source.language } : {}),
    ...(voice?.voiceId ? { voiceId: voice.voiceId, ...(voice.voiceName ? { voiceName: voice.voiceName } : {}) } : {}),
  };
}

/** How many bars one sung take asks for: the parts together, never under 4 or over 16 (what the music model is given). */
export function sungRequestBars(places: { bars: number }[]): number {
  const sum = places.reduce((n, p) => n + Math.max(0, p.bars), 0);
  return Math.max(4, Math.min(16, sum || 8));
}

/**
 * Slices of one sung take, in order. Each part starts where the previous one ended, so part 2 is not a copy of part 1.
 * A part is left out once the take is used up.
 */
export function sliceTake(audioBars: number, places: { start: number; bars: number }[]): { start: number; offset: number; length: number }[] {
  const out: { start: number; offset: number; length: number }[] = [];
  let offset = 0;
  for (const place of places) {
    const room = audioBars - offset;
    if (room < 0.25 || place.bars <= 0) break;
    const length = Math.min(place.bars, room);
    out.push({ start: place.start, offset, length });
    offset += length;
  }
  return out;
}

/** Spoken text for one request. Longer than the limit is cut, and the warning says so in German. */
export function limitSpeakText(text: string, max = 2500): { text: string; warning?: string } {
  const body = text.trim();
  if (body.length <= max) return { text: body };
  const sliced = body.slice(0, max);
  const cut = sliced.replace(/\s+\S*$/, '').trim() || sliced.trim();
  return { text: cut, warning: `Der Text ist zu lang für die Stimme (${body.length} Zeichen) und wurde auf ${cut.length} gekürzt.` };
}

/** A tempo that makes `durationSec` of audio last exactly `bars` bars. With warp 'stretch' the pitch stays. */
export function stretchBpm(durationSec: number, bars: number): number {
  return Math.max(1, Math.round((60 * BEATS_PER_BAR * Math.max(1, bars)) / Math.max(0.05, durationSec)));
}

/**
 * The paid vocal, moved with its section. A shorter section trims the clip; a mute chip silences it. The audio is not made again.
 * A clip that does not sit in a section is left where it is.
 */
export function moveVocalClips<T extends { start: number; bars: number; mute?: Role[] }>(oldSections: T[], newSections: T[], clips: Clip[]): Clip[] {
  return clips.flatMap((clip) => {
    const i = oldSections.findIndex((s) => clip.start >= s.start - 1e-6 && clip.start < s.start + s.bars - 1e-6);
    if (i < 0 || !newSections[i]) return [clip];
    const prev = oldSections[i];
    const next = newSections[i];
    const start = next.start + (clip.start - prev.start);
    const room = next.start + next.bars - start;
    if (room < 1 / 64) return [];
    const { muted: _was, ...rest } = clip;
    const muted = !!next.mute?.includes('vocal');
    return [{ ...rest, start, length: Math.min(clip.length, room), ...(muted ? { muted: true } : {}) }];
  });
}
