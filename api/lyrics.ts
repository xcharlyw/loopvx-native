// Vercel Function: endless lyric / hook ideas for AI vocals with Gemini.
// The key (GEMINI_API_KEY) stays on the server; callers must be signed-in LOOPVX users (see _lib/auth.ts).
import { DEFAULT_MODEL, FALLBACK_MODEL, extractJson, googleMessage } from './arrange';
import { authorize, deniedStatus, text } from './_lib/auth';
import { rhymeScheme, rhymeScore } from './_lib/rhyme';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
const retryMs = () => Number(process.env.GEMINI_RETRY_MS ?? 1200);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Body {
  /** A theme or a few words ("Hitze, Nacht, Kontrolle"), optional: without it the model picks its own. */
  theme?: string;
  language?: 'de' | 'es' | 'en' | 'pt';
  gender?: 'male' | 'female';
  style?: 'rap' | 'spoken' | 'sing';
  genre?: 'techno' | 'hard-techno' | 'schranz' | 'melodic-techno' | 'tech-house' | 'house' | 'trance';
  /** Only the vocal is generated: the style prompt then describes just the voice. */
  vocalsOnly?: boolean;
  /** How many ideas (1..8) and how many lines each (2..16). */
  count?: number;
  lines?: number;
  /** Song texts (own vocals transcribed or written) as a style reference: rhyme, rhythm, imagery. */
  inspiration?: string[];
  /** Titles already shown, so "more ideas" are new ones. */
  avoid?: string[];
  /** The vocal style the app learned from the user's favourite tunes (described, never words to copy). */
  learned?: string;
}

export interface LyricIdea {
  title: string;
  genre: string;
  lines: string[];
  stylePrompt: string;
  /** The rhyme scheme of the first block, e.g. "AABB" (set by the server, not the model). */
  rhyme?: string;
}

const LANGUAGE = { de: 'German', es: 'Spanish', en: 'English', pt: 'Portuguese' } as const;

const GENRE = { techno: 'techno', 'hard-techno': 'hard techno', schranz: 'schranz (fast, raw, relentless; short shouted or chanted hooks of 2-5 words that work as vocal chops)', 'melodic-techno': 'melodic techno', 'tech-house': 'tech house', house: 'house', trance: 'trance' } as const;

const BASE = `You write short, high-energy hook lyrics and matching AI-music style prompts for techno / rave vocals (hard techno, peak-time, dark club, neo rave).
Answer ONLY with one JSON object, no prose, of this shape:
{ "ideas": [ { "title": string, "genre": string, "lines": string[], "stylePrompt": string } ] }
Rules for "lines": EVERY line ends on a rhyme; the end rhymes are the most important thing. Build the lines in blocks of 4: AABB (two rhyming couplets), AAAA (all four on one rhyme sound) or AAAB (three on one rhyme, the fourth line breaks it on purpose as the punchline). Rhyme the last stressed vowel and everything after it, a real rhyme, not only the same vowel: German "Gewalt / Halt / kalt", "verlier / erfrier", "schallern / ballern", "sacken / hakken"; English "heat / feet / beat". Lines in one block keep a similar length and rhythm; parallel line starts ("In deinem … / In deiner …") and repetition are welcome. Lines may be short and punchy (3-7 words) or long and flowing like a rap bar (8-14 words), but never mixed in one block. With 8 or more lines build it as verse + hook (the hook returns and repeats its key line) instead of unrelated lines. A strong last line that works twice before the drop. No filler, no clichés about "dancing all night" only; every idea needs its own image and mood. Before answering, check every line end: a block whose lines do not rhyme is wrong.
Rules for "title": 1-3 words, upper case.
Rules for "genre": e.g. "Dark Techno / Peak-Time", "Hard Techno / Rave", "Melodic Techno / Dark Club".
Never put a BPM number or a tempo into "stylePrompt", and never name the language of the lyrics in it.
@@STYLE@@
Example ideas (AAAA in English, AABB in German):
{ "title": "DARK DESIRE", "genre": "Dark Techno / Peak-Time", "lines": ["Feel the pressure, feel the heat,","Dirty rhythm, moving feet,","Take me higher, no retreat,","Lose your mind inside the beat."], "stylePrompt": "@@EXAMPLE@@" }
{ "title": "BLITZLICHT", "genre": "Hard Techno / Rave", "lines": ["Blitzlicht auf der nassen Haut,","Der Kick ist hart, die Halle laut,","Ich verlier mich in der Nacht,","Bis die Sonne über uns lacht."], "stylePrompt": "@@EXAMPLE@@" }
Keep it tasteful for a club: sensual and dark is fine, nothing hateful or explicit.`;

const STYLE_FULL = 'Rules for "stylePrompt": ONE English paragraph for an AI music generator: the genre, the vocal (gender, voice texture, delivery such as spoken rap or whisper-rap), the bass and kick, synths, percussion, atmosphere and drop, ending with "no pop singing, no acoustic instruments".';
const STYLE_VOCAL = 'Rules for "stylePrompt": ONE short English paragraph that describes ONLY the voice for an AI vocal generator: gender, voice texture, delivery (spoken rap, whisper-rap ...), attitude, emotion, how it is mixed (dry, close-mic, breathy). NO drums, kick, bass, synths, genre arrangement or production, because only the vocal is generated; end with "no pop singing".';
const EXAMPLE_FULL = 'dark peak-time techno, sexy commanding female rap vocals, low sultry voice, hypnotic spoken delivery, distorted rolling bassline, aggressive synth stabs, pounding four-on-the-floor kick, underground warehouse rave, explosive drop, Beatport Top 100 club energy, no pop singing, no acoustic instruments.';
const EXAMPLE_VOCAL = 'sexy commanding female rap vocal, low sultry voice, hypnotic spoken delivery, close-mic, dry, breathy accents, no pop singing.';

/** The system prompt: the style prompt either describes the whole track or, when only the vocal is generated, just the voice. */
export const systemFor = (vocalsOnly: boolean): string => BASE.replace('@@STYLE@@', vocalsOnly ? STYLE_VOCAL : STYLE_FULL).replace(/@@EXAMPLE@@/g, vocalsOnly ? EXAMPLE_VOCAL : EXAMPLE_FULL);
export const SYSTEM = systemFor(false);

/** How many training texts go along (the app's "Dein Stil trainieren"). */
export const MAX_INSPIRATION = 6;

const clamp = (n: unknown, lo: number, hi: number, fallback: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback);

export function buildUserText(b: Body): string {
  const count = clamp(b.count, 1, 8, 4);
  const lines = clamp(b.lines, 2, 16, 4);
  const lang = LANGUAGE[b.language ?? 'en'] ?? 'English';
  const parts = [`Write ${count} new hook ideas with exactly ${lines} lines each. The lyrics must be in ${lang}; the style prompts always in English.`];
  if (b.theme?.trim()) parts.push(`Theme / words to build on: "${b.theme.replace(/["\n]/g, ' ').trim().slice(0, 200)}".`);
  else parts.push('No theme given: surprise me with different moods (dark desire, control, machines, night, heat, warehouse, signal, hypnosis ...).');
  if (b.gender) parts.push(`The vocalist is ${b.gender}.`);
  if (b.style) parts.push(`Delivery: ${b.style === 'rap' ? 'rhythmic rap' : b.style === 'spoken' ? 'spoken word' : 'melodic singing'}.`);
  if (b.genre && GENRE[b.genre]) parts.push(`Genre: ${GENRE[b.genre]}. Every idea and its style prompt fits this genre.`);
  const refs = (b.inspiration ?? []).filter((t) => typeof t === 'string' && t.trim()).slice(0, MAX_INSPIRATION).map((t) => t.replace(/[\u0000-\u0008]/g, '').slice(0, 1200));
  if (refs.length) {
    parts.push(
      "STYLE INSPIRATION = the user's training examples, the lyrics they love. Study how they are written: where and how the line ends rhyme (the scheme is given), line length and rhythm, parallel line starts, vocabulary, imagery, attitude. Write completely NEW and original lyrics in exactly that style and with the same kind of end rhymes. Never copy lines, phrases or titles from them:",
    );
    refs.forEach((r, i) => {
      const lines = r.split('\n').map((l) => l.trim()).filter(Boolean);
      parts.push(`--- inspiration ${i + 1} (rhyme scheme ${rhymeScheme(lines.slice(0, 8))}) ---\n${r}`);
    });
  }
  if (typeof b.learned === 'string' && b.learned.trim()) parts.push(`${b.learned.replace(/[\u0000-\u0008]/g, '').slice(0, 1200)}\nMatch that delivery and kind of words in the new ideas and their style prompts, with completely new lyrics.`);
  const avoid = (b.avoid ?? []).filter((t) => typeof t === 'string').slice(0, 40).map((t) => t.replace(/["\n]/g, ' ').slice(0, 60));
  if (avoid.length) parts.push(`Do NOT repeat these titles or their ideas: ${avoid.join(', ')}.`);
  return parts.join('\n');
}

/** Keeps only well-formed ideas: 2..8 non-empty lines, a title and a style prompt. */
export function parseIdeas(answer: unknown, lines = 4): LyricIdea[] {
  const list = (answer as { ideas?: unknown })?.ideas;
  if (!Array.isArray(list)) return [];
  const out: LyricIdea[] = [];
  for (const raw of list) {
    const r = raw as Partial<LyricIdea>;
    const l = Array.isArray(r.lines) ? r.lines.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 140)) : [];
    if (l.length < 2 || typeof r.title !== 'string' || !r.title.trim() || typeof r.stylePrompt !== 'string' || !r.stylePrompt.trim()) continue;
    const kept = l.slice(0, Math.max(lines, 2));
    out.push({ title: r.title.trim().slice(0, 40), genre: typeof r.genre === 'string' ? r.genre.trim().slice(0, 60) : '', lines: kept, stylePrompt: r.stylePrompt.trim().slice(0, 800), rhyme: rhymeScheme(kept.slice(0, 4)) });
  }
  return out;
}

/** Below this share of rhyming line ends an idea is left out (when enough others rhyme). */
export const MIN_RHYME = 0.5;

/**
 * The best-rhyming `count` ideas, in their order otherwise: the model writes a few more than asked and the ones whose lines do not
 * rhyme at the end are dropped; when too few rhyme, the best of the rest fill up, so the user always gets ideas.
 */
export function bestRhymed(ideas: LyricIdea[], count: number): LyricIdea[] {
  const scored = ideas.map((idea, i) => ({ idea, i, score: rhymeScore(idea.lines) }));
  const good = scored.filter((x) => x.score >= MIN_RHYME);
  const pool = good.length >= count ? good : [...good, ...scored.filter((x) => x.score < MIN_RHYME).sort((a, b) => b.score - a.score)];
  return pool
    .slice(0, count)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.idea);
}

export async function POST(req: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return text(500, 'GEMINI_API_KEY fehlt auf dem Server (Vercel → Settings → Environment Variables)');
  const denied = await authorize(req);
  if (denied) return text(deniedStatus(denied), denied);

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }

  const wanted = clamp(body.count, 1, 8, 4);
  const main = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const light = process.env.GEMINI_FALLBACK_MODEL || FALLBACK_MODEL;
  const attempts = [main, light, main, light].map((model, i) => ({ model, wait: i * retryMs() }));
  const payload = JSON.stringify({
    systemInstruction: { parts: [{ text: systemFor(!!body.vocalsOnly) }] },
    contents: [{ role: 'user', parts: [{ text: buildUserText({ ...body, count: Math.min(8, wanted + Math.ceil(wanted / 2)) }) }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 1.1 },
  });
  let res: Response | undefined;
  let model = main;
  for (const attempt of attempts) {
    if (attempt.wait) await sleep(attempt.wait);
    model = attempt.model;
    res = await fetch(`${GEMINI}/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }, body: payload });
    if (res.ok || ![429, 500, 503, 504].includes(res.status)) break;
  }
  if (!res || !res.ok) {
    const status = res?.status ?? 502;
    const detail = googleMessage((await res?.text()) ?? '');
    if (status === 429) return text(429, `Gemini-Limit erreicht (429): ${detail}`);
    if (status === 503) return text(503, `Gemini ist gerade überlastet (503), bitte in einer Minute nochmal versuchen. ${detail}`);
    return text(502, `Gemini (${status}) mit ${model}: ${detail}`);
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const answer = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  const ideas = bestRhymed(parseIdeas(extractJson(answer), clamp(body.lines, 2, 16, 4)), wanted);
  if (!ideas.length) return text(502, 'Gemini hat keine brauchbaren Ideen geliefert, bitte nochmal versuchen');
  return new Response(JSON.stringify({ ideas, model }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
