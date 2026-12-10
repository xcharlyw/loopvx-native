// Vercel Function: generates vocals with the ElevenLabs Music API.
// The API key never reaches the browser. Requests must carry a Supabase session token,
// optionally restricted to ALLOWED_EMAILS (see _lib/auth.ts), so nobody else can spend your credits.
import { unzipSync } from 'fflate';
import { stripPartMarkers, vocalWords } from '../src/lib/songParts';
import { authorize, deniedStatus, elevenAccess, NO_ELEVEN_KEY, text } from './_lib/auth';

const ELEVEN = 'https://api.elevenlabs.io/v1';

interface Body {
  prompt?: string;
  lyrics?: string;
  bpm?: number;
  key?: string;
  bars?: number;
  vocalsOnly?: boolean;
  /** A cloned voice (see voice.ts): the generated vocal is converted to it with the Voice Changer. */
  voiceId?: string;
  /** With a voice: speak the text in it (Text-to-Speech) instead of generating a song; a cloned voice does not sing. */
  speak?: boolean;
  gender?: 'male' | 'female';
  style?: 'rap' | 'spoken' | 'sing';
  language?: 'de' | 'es' | 'en' | 'pt';
  genre?: keyof typeof GENRE_TEXT;
  /** Spoken-voice settings, 0..1 (speed 0.7..1.2). */
  stability?: number;
  expression?: number;
  speed?: number;
  /** How close the voice stays to the cloned original, 0..1 (ElevenLabs similarity_boost). */
  similarity?: number;
  /** Fixed take for the spoken voice: the same text, voice and settings with the same seed give the same read (ElevenLabs seed, best effort). */
  seed?: number;
  /** Seconds of silence after every line of the text (Ruhe above 100 %), 0..MAX_PAUSE_S. */
  pause?: number;
}

/** Longest text one spoken request takes (the app mirrors this in src/lib/vocals.ts); a longer text is refused, never cut. */
export const MAX_SPEAK_CHARS = 2500;

/** ElevenLabs takes <break time="Xs" /> up to 3 seconds. */
export const MAX_PAUSE_S = 3;
/** Text length where adding more break tags stops (the TTS request takes 10000 characters). */
const MAX_TTS_CHARS = 9000;

const LANGUAGE_NAME = { de: 'German', es: 'Spanish', en: 'English', pt: 'Portuguese' } as const;
export const GENRE_TEXT = { techno: 'techno', 'hard-techno': 'hard techno', schranz: 'schranz', 'melodic-techno': 'melodic techno', 'tech-house': 'tech house', house: 'house', trance: 'trance' } as const;
const STYLE_TEXT = { rap: 'rapped, rhythmic rap delivery', spoken: 'spoken word, talking, not sung', sing: 'sung melodic' } as const;

/** Gender, delivery and language as a sentence for the music prompt. */
export function traitsText(b: Body): string {
  const parts: string[] = [];
  if (b.gender === 'male' || b.gender === 'female') parts.push(`${b.gender === 'male' ? 'Male' : 'Female'} vocalist`);
  if (b.style && STYLE_TEXT[b.style]) parts.push(`${STYLE_TEXT[b.style]} vocal`);
  if (b.genre && GENRE_TEXT[b.genre]) parts.push(`${GENRE_TEXT[b.genre]} club track`);
  if (b.language && LANGUAGE_NAME[b.language]) parts.push(`in ${LANGUAGE_NAME[b.language]} language, ${LANGUAGE_NAME[b.language]} lyrics only`);
  return parts.length ? `${parts.join(', ')}.` : '';
}

/**
 * The text as the voice should say it. The multilingual model has no language switch, and a voice cloned from a German speaker
 * reads the music word "bass" the German way (like the fish: "Bassline" came out wrong). In English the instrument is spelled
 * "base" for the voice: "baseline" sounds exactly like "bassline".
 */
export function speakableText(text: string, language?: Body['language']): string {
  if (language !== 'en') return text;
  return text.replace(/\b(sub[\s-]?)?bass(?=line|lines|y|\b)/gi, (m, sub) => `${sub ?? ''}${/^[A-Z]/.test(m.trim()) && !sub ? 'Base' : 'base'}`);
}

/**
 * Silence between the lines (the "Ruhe" knob above 100 %): a break tag after every line (every sentence when the text has no line breaks), twice as long after a blank line
 * (a new verse), so the voice rests between the lines instead of speaking slowly. Stops adding tags when the request would get too long.
 */
export function withPauses(text: string, seconds: number | undefined): string {
  const s = typeof seconds === 'number' && Number.isFinite(seconds) ? Math.min(MAX_PAUSE_S, Math.max(0, seconds)) : 0;
  if (s < 0.05) return text;
  const tag = (t: number) => ` <break time="${(Math.round(Math.min(MAX_PAUSE_S, t) * 10) / 10).toFixed(1)}s" /> `;
  // a text without line breaks (one paragraph) rests after every sentence instead
  const broken = /\r?\n/.test(text) ? text : text.replace(/([.!?…])\s+/g, '$1\n');
  const lines = broken.split(/\r?\n/);
  let rest = lines.reduce((n, l) => n + l.trim().length + 1, 0);
  let out = '';
  let blank = false;
  let pending = false;
  for (const raw of lines) {
    const line = raw.trim();
    rest -= line.length + 1;
    if (!line) {
      blank = true;
      continue;
    }
    if (pending) {
      const gap = tag(blank ? s * 2 : s);
      if (out.length + gap.length + line.length + rest > MAX_TTS_CHARS) out += ' ';
      else out += gap;
    }
    out += line;
    pending = true;
    blank = false;
  }
  return out;
}

const clamp = (n: unknown, lo: number, hi: number, fallback: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback);

/** ElevenLabs Text-to-Speech settings from the knobs; rap runs a bit faster than plain speech unless the knob says otherwise. */
export function speechSettings(b: Body) {
  const rap = b.style === 'rap';
  return {
    stability: clamp(b.stability, 0, 1, rap ? 0.35 : 0.5),
    similarity_boost: clamp(b.similarity, 0, 1, 0.9),
    // style exaggeration moves the voice away from the original: plain speech keeps it at 0
    style: clamp(b.expression, 0, 1, rap ? 0.6 : 0),
    speed: clamp(b.speed, 0.7, 1.2, rap ? 1.1 : 1),
    use_speaker_boost: true,
  };
}

/** The ElevenLabs seed (an integer 0..4294967295), or undefined for a fresh take every time. */
export function speechSeed(b: Body): number | undefined {
  return typeof b.seed === 'number' && Number.isInteger(b.seed) && b.seed >= 0 && b.seed <= 4_294_967_295 ? b.seed : undefined;
}

export function buildPrompt(b: Body): string {
  const parts = [b.prompt?.trim() || 'Powerful female vocal hook for a hard techno track'];
  const traits = traitsText(b);
  if (traits) parts.push(traits);
  if (b.bpm) parts.push(`Tempo exactly ${b.bpm} BPM.`);
  if (b.key) parts.push(`Key: ${b.key}.`);
  if (b.vocalsOnly) parts.push('Focus on a clear, upfront lead vocal with minimal backing.');
  const sung = b.lyrics ? stripPartMarkers(b.lyrics) : '';
  if (sung) parts.push(`Lyrics (sing these words clearly): "${sung}"`);
  return parts.join(' ').slice(0, 4000);
}

const MIN_SECTION_MS = 3_000;
const MAX_SECTION_MS = 120_000;
const MAX_LINE_CHARS = 200;

/**
 * With lyrics the music request must not be a free text prompt: the model then sings words of its own.
 * A composition plan carries the user's lines per section verbatim (blank line = new section), the style goes
 * into the styles. Returns null without lyrics (plain prompt as before).
 */
export function buildPlan(b: Body): { positive_global_styles: string[]; negative_global_styles: string[]; sections: { section_name: string; positive_local_styles: string[]; negative_local_styles: string[]; duration_ms: number; lines: string[] }[] } | null {
  const sung = b.lyrics ? stripPartMarkers(b.lyrics) : '';
  if (!sung.trim()) return null;
  const total = lengthMs(b.bars, b.bpm);
  let blocks = sung.split(/\n\s*\n/).map((blk) => blk.split('\n').map((l) => l.trim().slice(0, MAX_LINE_CHARS)).filter(Boolean)).filter((l) => l.length);
  // merge the shortest neighbours until every section gets at least the minimum length
  const maxSections = Math.max(1, Math.floor(total / MIN_SECTION_MS));
  while (blocks.length > maxSections) blocks = [[...blocks[0], ...blocks[1]], ...blocks.slice(2)];
  const per = Math.min(MAX_SECTION_MS, Math.max(MIN_SECTION_MS, Math.round(total / blocks.length)));
  const styles = [b.prompt?.trim() || 'powerful vocal hook', traitsText(b).replace(/\.$/, ''), b.bpm ? `${b.bpm} BPM` : '', b.key ? `key ${b.key}` : '', b.vocalsOnly ? 'clear upfront lead vocal, minimal backing' : '']
    .map((s) => s.trim().slice(0, 300))
    .filter(Boolean);
  return {
    positive_global_styles: styles,
    negative_global_styles: [],
    sections: blocks.map((lines, i) => ({ section_name: `Part ${i + 1}`, positive_local_styles: [], negative_local_styles: [], duration_ms: per, lines })),
  };
}

export function lengthMs(bars: number | undefined, bpm: number | undefined): number {
  const ms = ((bars ?? 8) * 4 * 60 * 1000) / (bpm || 150);
  return Math.round(Math.min(600_000, Math.max(3_000, ms)));
}

function pickVocalStem(zip: Uint8Array): { name: string; data: Uint8Array } | null {
  const files = Object.entries(unzipSync(zip)).filter(([name, data]) => data.length > 0 && !name.endsWith('/'));
  if (!files.length) return null;
  const vocal = files.find(([name]) => /vocal|voice|vox/i.test(name)) ?? files[0];
  return { name: vocal[0], data: vocal[1] };
}

export async function POST(req: Request): Promise<Response> {
  const { apiKey, own } = elevenAccess(req);
  if (!apiKey) return text(400, NO_ELEVEN_KEY);
  const denied = await authorize(req, { anyUser: own });
  if (denied) return text(deniedStatus(denied), denied);

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }

  if (body.speak) {
    if (!body.voiceId || !/^[\w-]{6,64}$/.test(body.voiceId)) return text(400, 'Ungültige Stimmen-ID');
    const words = vocalWords(body.lyrics, body.prompt);
    if (!words) return text(400, 'Bitte gib den Text ein, den deine Stimme sprechen soll');
    if (words.length > MAX_SPEAK_CHARS) return text(400, `Der Text ist zu lang (${words.length} von höchstens ${MAX_SPEAK_CHARS} Zeichen). Teile ihn in zwei Teile.`);
    const seed = speechSeed(body);
    const model = process.env.ELEVENLABS_TTS_MODEL ?? 'eleven_multilingual_v2';
    const tts = await fetch(`${ELEVEN}/text-to-speech/${body.voiceId}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: withPauses(speakableText(words, body.language), body.pause),
        model_id: model,
        voice_settings: speechSettings(body),
        ...(seed !== undefined ? { seed } : {}),
        // the multilingual model finds the language in the text; the faster models take it explicitly
        ...(body.language && /turbo|flash/.test(model) ? { language_code: body.language } : {}),
      }),
    });
    if (!tts.ok) return text(tts.status, `ElevenLabs Sprechen: ${await tts.text()}`);
    return new Response(await tts.arrayBuffer(), {
      status: 200,
      headers: { 'Content-Type': tts.headers.get('content-type') ?? 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Voice-Id': body.voiceId },
    });
  }

  const plan = buildPlan(body);
  const music = await fetch(`${ELEVEN}/music`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(
      plan
        ? // exact lyrics: a plan and a prompt cannot be sent together
          { composition_plan: plan, model_id: process.env.ELEVENLABS_MUSIC_MODEL ?? 'music_v2_5' }
        : {
            prompt: buildPrompt(body),
            music_length_ms: lengthMs(body.bars, body.bpm),
            model_id: process.env.ELEVENLABS_MUSIC_MODEL ?? 'music_v2_5',
            force_instrumental: false,
          },
    ),
  });
  if (!music.ok) return text(music.status, `ElevenLabs: ${await music.text()}`);
  let audio: Uint8Array = new Uint8Array(await music.arrayBuffer());
  let type = music.headers.get('content-type') ?? 'audio/mpeg';

  if (body.voiceId && !/^[\w-]{6,64}$/.test(body.voiceId)) return text(400, 'Ungültige Stimmen-ID');
  // A voice change needs the vocal on its own, so a cloned voice always works on the separated vocal.
  if (body.vocalsOnly || body.voiceId) {
    const form = new FormData();
    form.append('file', new Blob([audio as BlobPart], { type }), 'song.mp3');
    form.append('stem_variation_id', 'two_stems_v1');
    const stems = await fetch(`${ELEVEN}/music/stem-separation`, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
    });
    if (!stems.ok) return text(stems.status, `ElevenLabs Stem-Trennung: ${await stems.text()}`);
    const vocal = pickVocalStem(new Uint8Array(await stems.arrayBuffer()));
    if (!vocal) return text(502, 'Stem-Trennung lieferte keine Dateien');
    audio = vocal.data;
    type = /\.wav$/i.test(vocal.name) ? 'audio/wav' : 'audio/mpeg';
  }

  if (body.voiceId) {
    const sts = new FormData();
    sts.append('audio', new Blob([audio as BlobPart], { type }), /wav/.test(type) ? 'vocal.wav' : 'vocal.mp3');
    sts.append('model_id', process.env.ELEVENLABS_STS_MODEL ?? 'eleven_multilingual_sts_v2');
    sts.append('remove_background_noise', 'true');
    const converted = await fetch(`${ELEVEN}/speech-to-speech/${body.voiceId}`, { method: 'POST', headers: { 'xi-api-key': apiKey }, body: sts });
    if (!converted.ok) return text(converted.status, `ElevenLabs Stimmen-Wechsel: ${await converted.text()}`);
    audio = new Uint8Array(await converted.arrayBuffer());
    type = converted.headers.get('content-type') ?? 'audio/mpeg';
  }

  return new Response(audio as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Song-Id': music.headers.get('song-id') ?? '',
      // Tells the app the vocal really went through the cloned voice.
      ...(body.voiceId ? { 'X-Voice-Id': body.voiceId } : {}),
    },
  });
}
