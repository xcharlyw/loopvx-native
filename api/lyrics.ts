// Vercel Function: endless lyric / hook ideas for AI vocals with Gemini.
// The key (GEMINI_API_KEY) stays on the server; callers must be signed-in SAMPLEVX users (see _lib/auth.ts).
import { DEFAULT_MODEL, FALLBACK_MODEL, extractJson, googleMessage } from './arrange';
import { authorize, deniedStatus, text } from './_lib/auth';
import { rhymeScheme, rhymeScore } from './_lib/rhyme';
import { ABUSE_IMPROVE_LINE, ABUSE_IMPROVE_LINES, improveLengthWarning, normalizeLyrics } from '../src/lib/improveText';
import { formatSong, isPartName, lyricLines, splitSong, type PartName } from '../src/lib/songParts';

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
  /** A song text to improve (issue #122): the answer is then `{ versions }` instead of `{ ideas }`. */
  improve?: string;
  /** Songaufbau: one song laid out as [Strophe] / [Hook] / [Break] instead of loose hooks. */
  structure?: boolean;
  /** Redo or extend this single part ("Nochmal" / "Verlängern"). */
  part?: PartName;
  /** Verlängern: the new lines continue `partLines`. Nochmal when absent. */
  extend?: boolean;
  partLines?: string[];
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

const STRUCTURE = `You write full song lyrics for techno / rave vocals (hard techno, peak-time, dark club, neo rave), laid out in parts, plus a matching AI-music style prompt.
Answer ONLY with one JSON object, no prose, of this shape:
{ "ideas": [ { "title": string, "genre": string, "lines": string[], "stylePrompt": string } ] }
Rules for "lines": the array is ONE whole song, in order. Each part starts with its own marker line, spelled exactly "[Strophe]", "[Hook]" or "[Break]" and nothing else on that line. Order: [Strophe], then [Hook], then [Break]. After a marker come only that part's lyric lines. EVERY lyric line ends on a rhyme; the end rhymes are the most important thing. Each part is one block of 4 (or the length you were asked for): AABB (two rhyming couplets), AAAA (all four on one rhyme sound) or AAAB (three on one rhyme, the fourth line breaks it on purpose as the punchline). Rhyme the last stressed vowel and everything after it, a real rhyme, not only the same vowel. Lines in one part keep a similar length. The [Hook] is the part that can be shouted over the drop; the [Break] is sparse. Never put the marker on the same line as a lyric. Never put a BPM number or a tempo into "stylePrompt", and never name the language of the lyrics in it.
@@STYLE@@
Rules for "title": 1-3 words, upper case.
Rules for "genre": e.g. "Dark Techno / Peak-Time", "Hard Techno / Rave".
Example:
{ "title": "BLITZLICHT", "genre": "Hard Techno / Rave", "lines": ["[Strophe]","Blitzlicht auf der nassen Haut,","Der Kick ist hart, die Halle laut,","Ich verlier mich in der Nacht,","Bis die Stadt den Morgen schluckt.","[Hook]","Wir bleiben laut,","Wir bleiben wach,","Die Nacht ist laut,","Und keiner geht nach Haus.","[Break]","Nur der Kick,","Nur der Raum,","Halt die Luft,","Dann der Knall."], "stylePrompt": "@@EXAMPLE@@" }
Keep it tasteful for a club: sensual and dark is fine, nothing hateful or explicit.`;

export type LyricsShape = 'hooks' | 'structure';

/** The system prompt: hooks or a song in parts. The style prompt either describes the whole track or, when only the vocal is generated, just the voice. */
export const systemFor = (vocalsOnly: boolean, shape: LyricsShape = 'hooks'): string => (shape === 'structure' ? STRUCTURE : BASE).replace('@@STYLE@@', vocalsOnly ? STYLE_VOCAL : STYLE_FULL).replace(/@@EXAMPLE@@/g, vocalsOnly ? EXAMPLE_VOCAL : EXAMPLE_FULL);
export const SYSTEM = systemFor(false);

/** How many training texts go along (the app's "Dein Stil trainieren"). */
export const MAX_INSPIRATION = 6;

const clamp = (n: unknown, lo: number, hi: number, fallback: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback);

/** Theme, voice, genre, training texts and titles to avoid. Shared by hooks, Songaufbau and a single part. */
function contextLines(b: Body): string[] {
  const parts: string[] = [];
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
      const sung = r.split('\n').map((l) => l.trim()).filter(Boolean);
      parts.push(`--- inspiration ${i + 1} (rhyme scheme ${rhymeScheme(sung.slice(0, 8))}) ---\n${r}`);
    });
  }
  if (typeof b.learned === 'string' && b.learned.trim()) parts.push(`${b.learned.replace(/[\u0000-\u0008]/g, '').slice(0, 1200)}\nMatch that delivery and kind of words in the new ideas and their style prompts, with completely new lyrics.`);
  const avoid = (b.avoid ?? []).filter((t) => typeof t === 'string').slice(0, 40).map((t) => t.replace(/["\n]/g, ' ').slice(0, 60));
  if (avoid.length) parts.push(`Do NOT repeat these titles or their ideas: ${avoid.join(', ')}.`);
  return parts;
}

const langOf = (b: Body) => LANGUAGE[b.language ?? 'en'] ?? 'English';

/** Songaufbau: whole songs whose lines include the part markers. */
function buildStructureText(b: Body): string {
  const count = clamp(b.count, 1, 4, 2);
  const verse = clamp(b.lines, 2, 16, 4);
  const head = [
    `Write ${count} complete songs, not loose hooks. The lyrics must be in ${langOf(b)}; the style prompts always in English.`,
    `Each idea's "lines" is the whole song in order. Begin each part with a marker line spelled exactly [Strophe], [Hook] or [Break], and nothing else on that line.`,
    `Order and length: [Strophe] with exactly ${verse} lines, then [Hook] with exactly 4 lines, then [Break] with exactly 4 lines. Each part is one rhyme block (AABB, AAAA or AAAB).`,
  ];
  return [...head, ...contextLines(b)].join('\n');
}

/** Nochmal / Verlängern: only one part, no marker line in the answer. */
function buildPartText(b: Body): string {
  const part = b.part ?? 'Hook';
  const count = clamp(b.count, 1, 8, 1);
  const lines = clamp(b.lines, 2, 16, 4);
  const current = lyricLines(b.partLines ?? []).slice(0, 16);
  const head = b.extend
    ? [
        `Write ${count} continuations of a [${part}] only, exactly ${lines} new lines each, in ${langOf(b)}. No marker line, no other parts.`,
        `The new lines CONTINUE the part and rhyme with it. Do not repeat the lines below.`,
      ]
    : [
        `Write ${count} new versions of a [${part}] only, exactly ${lines} lines each, in ${langOf(b)}. No marker line, no other parts.`,
        `Write different words from the part below. A [Hook] is the line that can be shouted over the drop, a [Break] is sparse, a [Strophe] tells the scene.`,
      ];
  if (current.length) head.push(`--- current [${part}] ---\n${current.join('\n')}`);
  return [...head, ...contextLines(b)].join('\n');
}

export function buildUserText(b: Body): string {
  if (isPartName(b.part)) return buildPartText(b);
  if (b.structure === true) return buildStructureText(b);
  const count = clamp(b.count, 1, 8, 4);
  const lines = clamp(b.lines, 2, 16, 4);
  const parts = [`Write ${count} new hook ideas with exactly ${lines} lines each. The lyrics must be in ${langOf(b)}; the style prompts always in English.`, ...contextLines(b)];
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
export function bestRhymed(ideas: LyricIdea[], count: number, linesOf: (idea: LyricIdea) => string[] = (idea) => idea.lines): LyricIdea[] {
  const scored = ideas.map((idea, i) => ({ idea, i, score: rhymeScore(linesOf(idea)) }));
  const good = scored.filter((x) => x.score >= MIN_RHYME);
  const pool = good.length >= count ? good : [...good, ...scored.filter((x) => x.score < MIN_RHYME).sort((a, b) => b.score - a.score)];
  return pool
    .slice(0, count)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.idea);
}

/** A Songaufbau answer: ideas whose lines contain [Strophe] and [Hook]. Markers stay; the end is not cut. */
export function parseStructure(answer: unknown): LyricIdea[] {
  const list = (answer as { ideas?: unknown })?.ideas;
  if (!Array.isArray(list)) return [];
  const out: LyricIdea[] = [];
  for (const raw of list) {
    const r = raw as Partial<LyricIdea>;
    if (!Array.isArray(r.lines) || typeof r.title !== 'string' || !r.title.trim() || typeof r.stylePrompt !== 'string' || !r.stylePrompt.trim()) continue;
    const rawLines = r.lines.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 140));
    const song = splitSong(rawLines.join('\n'));
    const names = song.parts.map((p) => p.name);
    const spoken = song.parts.flatMap((p) => p.lines);
    if (!names.includes('Strophe') || !names.includes('Hook') || !names.includes('Break') || spoken.length < 4 || spoken.length > 64) continue;
    const lines = formatSong(song).split('\n');
    out.push({
      title: r.title.trim().slice(0, 40),
      genre: typeof r.genre === 'string' ? r.genre.trim().slice(0, 60) : '',
      lines,
      stylePrompt: r.stylePrompt.trim().slice(0, 800),
      rhyme: rhymeScheme(spoken.slice(0, 4)),
    });
  }
  return out;
}

/** A Nochmal / Verlängern answer: lyric lines of one part, marker lines removed, capped at the asked length. */
export function parsePart(answer: unknown, lines = 4): LyricIdea[] {
  return parseIdeas(answer, lines + 2)
    .map((idea) => {
      const kept = lyricLines(idea.lines).slice(0, Math.max(lines, 2));
      return { ...idea, lines: kept, rhyme: rhymeScheme(kept.slice(0, 4)) };
    })
    .filter((idea) => idea.lines.length >= 2);
}

/** Improve mode (issue #122): the user's own text, better rhymed and tighter, same meaning, language and shape. */
export const IMPROVE = `You are a lyric editor for techno / rave vocals (hard techno, peak-time, schranz, neo rave). The user gives you their own song text. Improve it, do not replace it.
Answer ONLY with one JSON object, no prose, of this shape:
{ "versions": [ { "lines": string[], "note": string } ] }
Rules for every version:
- Keep the meaning, the images that work, the language of the text and its shape: the same number of lines and the same blank-line parts (an empty string "" in "lines" marks a blank line).
- End rhymes first: every line ends on a real rhyme in blocks of 4 (AABB, AAAA or AAAB with a deliberate 4th-line break), a rhyme on the last stressed vowel and everything after it, not only the same vowel. Keep line ends that already rhyme well.
- Even rhythm: the lines of one block have a similar number of syllables, so they sit on the beat; cut filler words, prefer short punchy words that can be shouted or spoken over a kick.
- Stronger, concrete images instead of clichés; keep the attitude (dark, sensual, euphoric ...) of the original.
- Never copy lines of known songs. Keep it tasteful for a club: nothing hateful or explicit.
- The versions differ: 1 = close to the original (only fix rhymes and rhythm), 2 = tighter and punchier, 3 = bolder images.
Rules for "note": ONE short German sentence that says what was changed (e.g. "Zeile 3 und 4 reimen jetzt auf -ehen, Zeile 2 ist kürzer").`;

export interface TextVersion {
  lines: string[];
  note: string;
  /** The rhyme scheme of the first block, read by the server. */
  rhyme?: string;
}

/** The user message of the improve mode: the text plus language, genre, delivery and the training texts. The text is not cut: a song over the limit is refused before this runs. */
export function buildImproveText(b: Body): string {
  const original = normalizeLyrics(b.improve ?? '');
  const parts = ['Improve this song text. Give 3 versions.'];
  if (b.language && LANGUAGE[b.language]) parts.push(`The text is in ${LANGUAGE[b.language]}; keep that language.`);
  else parts.push('Keep the language the text is written in.');
  if (b.genre && GENRE[b.genre]) parts.push(`Genre: ${GENRE[b.genre]}.`);
  if (b.style) parts.push(`Delivery: ${b.style === 'rap' ? 'rhythmic rap' : b.style === 'spoken' ? 'spoken word' : 'melodic singing'}.`);
  const refs = (b.inspiration ?? []).filter((t) => typeof t === 'string' && t.trim()).slice(0, MAX_INSPIRATION).map((t) => t.replace(/[\u0000-\u0008]/g, '').slice(0, 1200));
  if (refs.length) {
    parts.push("The user's training examples (lyrics they love): match their kind of end rhymes, line length and vocabulary, never copy lines from them:");
    refs.forEach((r, i) => parts.push(`--- example ${i + 1} ---\n${r}`));
  }
  if (typeof b.learned === 'string' && b.learned.trim()) parts.push(b.learned.replace(/[\u0000-\u0008]/g, '').slice(0, 1200));
  parts.push(`--- the text (${original.split('\n').length} lines) ---\n${original}`);
  return parts.join('\n');
}

/** Well-formed versions only (at least 2 text lines), blank lines kept as "", best rhyming first; a version equal to the original is dropped. */
export function parseVersions(answer: unknown, original = ''): TextVersion[] {
  const list = (answer as { versions?: unknown })?.versions;
  if (!Array.isArray(list)) return [];
  const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
  const out: { v: TextVersion; i: number; score: number }[] = [];
  list.forEach((raw, i) => {
    const r = raw as Partial<TextVersion>;
    if (!Array.isArray(r.lines)) return;
    const lines = r.lines.filter((x): x is string => typeof x === 'string').map((x) => x.trim());
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    // Used to keep only the first 64 lines and 160 characters of each. That head then replaced
    // the whole song. An abusive answer is dropped whole; a normal one is kept in full.
    if (lines.length > ABUSE_IMPROVE_LINES || lines.some((l) => l.length > ABUSE_IMPROVE_LINE)) return;
    const textLines = lines.filter(Boolean);
    if (textLines.length < 2) return;
    if (original && norm(lines.join(' ')) === norm(original)) return;
    out.push({ v: { lines, note: typeof r.note === 'string' ? r.note.trim().slice(0, 240) : '', rhyme: rhymeScheme(textLines.slice(0, 4)) }, i, score: rhymeScore(textLines) });
  });
  return out
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, 3)
    .map((x) => x.v);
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

  const improving = typeof body.improve === 'string';
  if (improving && !body.improve!.trim()) return text(400, 'Kein Text zum Verbessern');
  // After the session check: a long song is refused whole. It is not sliced, and the Gemini key stays on the server.
  if (improving) {
    const warn = improveLengthWarning(body.improve!);
    if (warn) return text(400, warn);
  }
  const part = isPartName(body.part) ? body.part : undefined;
  const structuring = body.structure === true && !part;
  const wanted = clamp(body.count, 1, structuring ? 4 : 8, structuring ? 2 : 4);
  const main = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const light = process.env.GEMINI_FALLBACK_MODEL || FALLBACK_MODEL;
  const attempts = [main, light, main, light].map((model, i) => ({ model, wait: i * retryMs() }));
  // Hooks and a single part ask for a few extra so the best-rhymed ones can be kept. A whole song is long, so Songaufbau asks for exactly the count.
  const askCount = structuring ? wanted : Math.min(8, wanted + Math.ceil(wanted / 2));
  const payload = JSON.stringify(
    improving
      ? {
          systemInstruction: { parts: [{ text: IMPROVE }] },
          contents: [{ role: 'user', parts: [{ text: buildImproveText(body) }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.8 },
        }
      : {
          systemInstruction: { parts: [{ text: systemFor(!!body.vocalsOnly, structuring ? 'structure' : 'hooks') }] },
          contents: [{ role: 'user', parts: [{ text: buildUserText({ ...body, count: askCount, ...(part ? { part } : {}) }) }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 1.1 },
        },
  );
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
  if (improving) {
    const versions = parseVersions(extractJson(answer), body.improve);
    if (!versions.length) return text(502, 'Gemini hat keine brauchbare Verbesserung geliefert, bitte nochmal versuchen');
    return new Response(JSON.stringify({ versions, model }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  const parsed = extractJson(answer);
  const lineCap = clamp(body.lines, 2, 16, 4);
  const ideas = structuring ? bestRhymed(parseStructure(parsed), wanted, (idea) => lyricLines(idea.lines)) : part ? bestRhymed(parsePart(parsed, lineCap), wanted) : bestRhymed(parseIdeas(parsed, lineCap), wanted);
  if (!ideas.length) return text(502, 'Gemini hat keine brauchbaren Ideen geliefert, bitte nochmal versuchen');
  return new Response(JSON.stringify({ ideas, model }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
