import { LYRICS_ENDPOINT } from '../config';
import { getSession } from './supabase';
import { serverErrorText } from './driveError';
import { improveLengthWarning } from './improveText';
import type { PartName } from './songParts';
import { vocalStyleText } from './styleProfile';
import { activeProfile } from './styleRun';

export { commitImproved, improveLengthWarning, prepareTake, shorterVersionWarning, shownVersions, undoAfterDraft, undoAfterEdit, undoAfterImprove, undoDrop, undoRestore } from './improveText';
export type { CommitResult, LyricUndo, TakeResult } from './improveText';

export type Genre = 'techno' | 'hard-techno' | 'schranz' | 'melodic-techno' | 'tech-house' | 'house' | 'trance';
export const GENRES: { id: Genre; label: string }[] = [
  { id: 'techno', label: 'Techno' },
  { id: 'hard-techno', label: 'Hard Techno' },
  { id: 'schranz', label: 'Schranz' },
  { id: 'melodic-techno', label: 'Melodic Techno' },
  { id: 'tech-house', label: 'Tech House' },
  { id: 'house', label: 'House' },
  { id: 'trance', label: 'Trance' },
];

export interface LyricIdea {
  title: string;
  genre: string;
  lines: string[];
  stylePrompt: string;
  /** The rhyme scheme the server read from the line ends ("AABB", "AAAB"). */
  rhyme?: string;
}

export interface LyricRequest {
  theme?: string;
  language?: 'de' | 'es' | 'en' | 'pt';
  gender?: 'male' | 'female';
  style?: 'rap' | 'spoken' | 'sing';
  genre?: Genre | null;
  vocalsOnly?: boolean;
  inspiration?: string[];
  count?: number;
  lines?: number;
  /** Titles shown so far: new ideas must differ. */
  avoid?: string[];
  /** Songaufbau: a whole song in [Strophe] / [Hook] / [Break] instead of loose hooks. */
  structure?: boolean;
  /** Redo ("Nochmal") or extend ("Verlängern") this one part. */
  part?: PartName;
  extend?: boolean;
  /** The part as it is now, so a redo can leave it and an extension can continue it. */
  partLines?: string[];
}

/** Asks Gemini (through api/lyrics) for new hook ideas; each has a title, the lyric lines and a matching style prompt. */
export async function requestLyrics(req: LyricRequest): Promise<LyricIdea[]> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  // How the vocals of the user's favourite tunes are delivered ("Stil lernen"), when he lets the AI use it.
  const learned = await activeProfile().then((p) => (p ? vocalStyleText(p) : '')).catch(() => '');
  const body = learned ? { ...req, learned } : req;
  const res = await fetch(LYRICS_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'Ideen fehlgeschlagen'));
  const { ideas } = (await res.json()) as { ideas?: LyricIdea[] };
  if (!ideas?.length) throw new Error('Keine Ideen erhalten, bitte nochmal versuchen.');
  return ideas;
}

/** The text field gets the lines, one per row. */
export const ideaText = (idea: LyricIdea): string => idea.lines.join('\n');

/** One improved version of the user's own text (issue #122): blank lines are "", `note` says in German what changed. */
export interface TextVersion {
  lines: string[];
  note: string;
  rhyme?: string;
}

export interface ImproveRequest {
  language?: 'de' | 'es' | 'en' | 'pt';
  style?: 'rap' | 'spoken' | 'sing';
  genre?: Genre | null;
  inspiration?: string[];
}

/** Asks Gemini (api/lyrics, improve mode) for up to 3 better rhymed, tighter versions of a song text; same meaning, language and shape. */
export async function improveLyrics(text: string, req: ImproveRequest = {}): Promise<TextVersion[]> {
  if (!text.trim()) throw new Error('Schreib zuerst einen Text.');
  // A longer song would be cut on the server and "Übernehmen" would drop the end. Say so before any request.
  const tooLong = improveLengthWarning(text);
  if (tooLong) throw new Error(tooLong);
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  const learned = await activeProfile().then((p) => (p ? vocalStyleText(p) : '')).catch(() => '');
  const body = { ...req, ...(req.genre ? {} : { genre: undefined }), improve: text, ...(learned ? { learned } : {}) };
  const res = await fetch(LYRICS_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'Verbessern fehlgeschlagen'));
  const { versions } = (await res.json()) as { versions?: TextVersion[] };
  if (!versions?.length) throw new Error('Keine Verbesserung erhalten, bitte nochmal versuchen.');
  return versions;
}

/** A version as text for the field: one line per row, "" = a blank line. */
export const versionText = (v: TextVersion): string => v.lines.join('\n');
