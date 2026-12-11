// Vercel Function: the app's "brain" listens to one of the user's own favourite tunes (an excerpt as a small mono WAV, multipart
// field "file", see src/lib/styleRun.ts) and describes its style with Gemini's audio understanding: genre, tempo, key, kick, the lead's
// rhythm and contour, groove, vocal delivery, structure. Only a description comes back (checked in src/lib/styleProfile.ts); nothing is
// stored on the server. Callers must be signed-in SAMPLEVX users.
import { DEFAULT_MODEL, FALLBACK_MODEL, extractJson, googleMessage } from './arrange';
import { authorize, deniedStatus, text } from './_lib/auth';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
/** Vercel Functions accept at most ~4.5 MB per request. */
const MAX_BYTES = 4_400_000;
const retryMs = () => Number(process.env.GEMINI_RETRY_MS ?? 1200);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const SYSTEM = `You are an experienced techno producer and DJ listening to an excerpt of a finished track so that a music app can learn
the user's taste. Describe the STYLE only (no lyrics transcription, no artist guessing). Answer ONLY with one JSON object, no prose:
{
 "genre": string (e.g. "schranz", "hard techno", "neo rave", "hardgroove", "melodic techno", "trance"),
 "bpm": number, "key": string like "F minor" or "",
 "energy": 1-10,
 "kick": string (short: tone, length, distortion, rumble),
 "lead": { "type": "riff"|"screech"|"stab"|"arp"|"hoover"|"pad"|"acid"|"none",
           "rhythm": 16 characters for one bar of 16th notes, "x" = a lead note starts, "." = none (e.g. "..x..x..x..x.x.."),
           "contour": up to 8 integers = scale degrees of those notes relative to the key's root (0 = root, 2 = third, 4 = fifth, 7 = octave, negative = below),
           "register": "low"|"mid"|"high", "sound": string (short sound design description) },
 "groove": { "hats": 16-char mask, "clap": 16-char mask, "perc": 16-char mask },
 "vocal": { "delivery": "chant"|"shout"|"spoken"|"rap"|"sung"|"none", "style": string (voice, processing, attitude), "words": string (what kind of words: one-word shouts, short hooks ...; never quote them) },
 "arrangement": { "introBars": number, "breakBars": number, "dropBars": number } (your estimate for the whole track from what you hear; 0 if unknown),
 "summary": string in German, 1-2 sentences, what makes this track work
}
Masks are relative to the bar's downbeat (the kick on step 0). Be concrete; if something is not audible use "none" or "".`;

/** The text next to the audio: what the app already knows about the file. */
export function userHint(name: unknown, bpm: unknown, key: unknown): string {
  const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f"]/g, ' ').trim().slice(0, max) : '');
  const parts = ['Describe the style of this track excerpt.'];
  if (clean(name, 120)) parts.push(`File name: "${clean(name, 120)}".`);
  const b = Number(bpm);
  if (Number.isFinite(b) && b > 0) parts.push(`The app measured about ${Math.round(b)} BPM.`);
  if (clean(key, 16)) parts.push(`Key from the file name: ${clean(key, 16)}.`);
  return parts.join(' ');
}

export async function POST(req: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return text(500, 'GEMINI_API_KEY fehlt auf dem Server (Vercel → Settings → Environment Variables)');
  const denied = await authorize(req);
  if (denied) return text(deniedStatus(denied), denied);

  let file: unknown;
  let hint = '';
  try {
    const form = (await req.formData()) as unknown as FormData;
    file = form.get('file');
    hint = userHint(form.get('name'), form.get('bpm'), form.get('key'));
  } catch {
    return text(400, 'Ungültige Anfrage');
  }
  if (!(file instanceof Blob) || file.size === 0) return text(400, 'Kein Ausschnitt erhalten');
  if (file.size > MAX_BYTES) return text(413, 'Der Ausschnitt ist zu groß');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const data = btoa(binary);

  const main = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const light = process.env.GEMINI_FALLBACK_MODEL || FALLBACK_MODEL;
  const attempts = [main, light, main, light].map((model, i) => ({ model, wait: i * retryMs() }));
  const payload = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data } }, { text: hint }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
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
  const answer = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const raw = (answer.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  const analysis = extractJson(raw);
  if (!analysis || typeof analysis !== 'object') return text(502, 'Gemini hat keine Analyse geliefert, bitte nochmal versuchen');
  return new Response(JSON.stringify({ analysis, model }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
