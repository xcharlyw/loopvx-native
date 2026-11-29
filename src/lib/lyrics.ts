import { LYRICS_ENDPOINT } from '../config';
import { getSession } from './supabase';
import { serverErrorText } from './driveError';
import { vocalStyleText } from './styleProfile';
import { activeProfile } from './styleRun';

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
