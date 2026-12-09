// The AI Songtext tool (panel `songtext`, Karl: "split the song text tool out of AI Vocals for the overview"): pure helpers.
import type { Genre, LyricIdea } from './lyrics';
import { stripPartMarkers } from './songParts';

export type Lang = 'de' | 'es' | 'en' | 'pt';

/** What the song text tool hands to AI Vocals ("In AI Vocals"): the text, and the voice settings that belong to it. */
export interface VocalDraft {
  /** Lyric lines only. Part markers are already stripped. */
  lyrics: string;
  /** The style prompt stored with the idea this text came from. */
  prompt?: string;
  language?: Lang;
  genre?: Genre;
  gender?: 'male' | 'female';
  style?: 'rap' | 'spoken' | 'sing';
  /** Bars for the prompt bar (the panel's line count: 4, 8 or 16). */
  bars?: number;
  /** A new draft each time, even with the same text. */
  n: number;
}

/** One undo step for an overwrite ("Davor"): the text, its title and its idea prompt. */
export interface WorkBefore {
  text: string;
  title: string;
  prompt: string | null;
}

/** The working song text. `prompt` is the idea's own style prompt, not a guess from the first line. */
export interface WorkState {
  text: string;
  title: string;
  prompt: string | null;
  before: WorkBefore | null;
}

/** Saved across a reload (kv `songtextDraft`). */
export interface SongtextDraft {
  text: string;
  title: string;
  prompt: string | null;
  before: WorkBefore | null;
}

export const SONGTEXT_DRAFT_KEY = 'songtextDraft';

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

/** Songaufbau asks for whole songs, so a round stays at two. */
export const structureCount = (lines: number): number => Math.min(2, ideasPerRound(lines));

/** The idea as the part of a song it is: its title as a comment line, then the lines. */
export const ideaPart = (idea: LyricIdea, withTitle: boolean): string => (withTitle ? `[${idea.title}]\n` : '') + idea.lines.join('\n');

/**
 * Leeren and every overwrite ask first. An empty field, or writing the same text again, does not.
 * Leeren (the next text is empty) also asks when the field holds only spaces.
 */
export function confirmOverwrite(current: string, next: string): boolean {
  if (next === current) return false;
  if (!next.trim()) return current.length > 0;
  return current.trim().length > 0;
}

/** The "Davor" chip is there when the last overwrite removed a text or a title. */
export function hasBefore(state: WorkState): boolean {
  const b = state.before;
  return !!b && (b.text !== '' || b.title !== '');
}

/**
 * Replace the working text. The previous text, title and style prompt sit on `before`
 * for one "Davor" step; a second overwrite drops the older one.
 * `prompt: null` clears the idea prompt. Leave `prompt` out to keep it.
 */
export function replaceWork(state: WorkState, next: { text: string; title?: string; prompt?: string | null }): WorkState {
  const title = next.title !== undefined ? next.title : state.title;
  const prompt = next.prompt !== undefined ? next.prompt : state.prompt;
  if (next.text === state.text && title === state.title && prompt === state.prompt) return state;
  return {
    text: next.text,
    title,
    prompt,
    before: { text: state.text, title: state.title, prompt: state.prompt },
  };
}

/** "Davor": put the overwritten text back. One step, then the chip goes away. */
export function restoreBefore(state: WorkState): WorkState {
  if (!state.before) return state;
  return { text: state.before.text, title: state.before.title, prompt: state.before.prompt, before: null };
}

/**
 * Append a part. Not an overwrite: "Davor" stays what it was.
 * A style prompt from the added idea is stored; an empty prompt leaves the stored one.
 */
export function appendWork(state: WorkState, add: string, title?: string, prompt?: string | null): WorkState {
  return {
    text: appendText(state.text, add),
    title: title !== undefined ? title : state.title,
    prompt: prompt ? prompt : state.prompt,
    before: state.before,
  };
}

export function songtextDraft(state: WorkState): SongtextDraft {
  return { text: state.text, title: state.title, prompt: state.prompt, before: state.before };
}

function asPrompt(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function asBefore(raw: unknown): WorkBefore | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Partial<WorkBefore>;
  if (typeof b.text !== 'string') return null;
  return { text: b.text, title: typeof b.title === 'string' ? b.title : '', prompt: asPrompt(b.prompt) };
}

/** A kv value from an older build, or garbage, never throws the panel. */
export function sanitizeDraft(raw: unknown): SongtextDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<SongtextDraft>;
  if (typeof r.text !== 'string') return null;
  return { text: r.text, title: typeof r.title === 'string' ? r.title : '', prompt: asPrompt(r.prompt), before: asBefore(r.before) };
}

export interface VocalDraftInput {
  text: string;
  prompt?: string | null;
  language?: Lang;
  genre?: Genre | null;
  gender?: 'male' | 'female' | null;
  style?: 'rap' | 'spoken' | 'sing' | null;
  bars?: number | null;
  n: number;
}

/**
 * "In AI Vocals". The style prompt is the one stored with the idea, markers are stripped,
 * and gender, style and bars go with the text.
 */
export function buildVocalDraft(input: VocalDraftInput): VocalDraft {
  const draft: VocalDraft = { lyrics: stripPartMarkers(input.text), n: input.n };
  if (input.prompt) draft.prompt = input.prompt;
  if (input.language) draft.language = input.language;
  if (input.genre) draft.genre = input.genre;
  if (input.gender) draft.gender = input.gender;
  if (input.style) draft.style = input.style;
  if (input.bars && input.bars > 0) draft.bars = input.bars;
  return draft;
}
