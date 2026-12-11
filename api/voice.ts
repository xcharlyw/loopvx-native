// Vercel Function: voice cloning with ElevenLabs Instant Voice Cloning.
// POST multipart (name, file, consent=1) creates a voice from the uploaded recording and returns { voiceId, name };
// POST JSON { action: 'delete', voiceId } removes it, { action: 'list' } lists the voices of the account (ready-made ones too). The API key stays on the server; callers need a Supabase session.
import { authorize, deniedStatus, elevenAccess, NO_ELEVEN_KEY, text } from './_lib/auth';

const ELEVEN = 'https://api.elevenlabs.io/v1';
/** Vercel Functions accept at most ~4.5 MB per request. */
const MAX_BYTES = 4_400_000;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export interface StockVoice {
  id: string;
  name: string;
  category: string;
  /** Short description for the chip's tooltip line, e.g. "female · american · narration". */
  info: string;
}

/** The voices ElevenLabs offers on this account (`GET /v1/voices`): its ready-made voices, added library voices and clones. */
export function stockVoicesOf(data: unknown): StockVoice[] {
  const list = (data as { voices?: unknown })?.voices;
  if (!Array.isArray(list)) return [];
  const out: StockVoice[] = [];
  for (const v of list as Array<Record<string, unknown>>) {
    const id = typeof v?.voice_id === 'string' ? v.voice_id : '';
    const name = typeof v?.name === 'string' ? v.name.trim().slice(0, 60) : '';
    if (!/^[\w-]{6,64}$/.test(id) || !name) continue;
    const labels = (v.labels && typeof v.labels === 'object' ? v.labels : {}) as Record<string, unknown>;
    const info = ['gender', 'accent', 'use_case', 'descriptive'].map((k) => labels[k]).filter((x): x is string => typeof x === 'string' && !!x).join(' · ');
    out.push({ id, name, category: typeof v.category === 'string' ? v.category : 'premade', info });
  }
  return out;
}

export async function POST(req: Request): Promise<Response> {
  const { apiKey, own } = elevenAccess(req);
  if (!apiKey) return text(400, NO_ELEVEN_KEY);
  const denied = await authorize(req, { anyUser: own });
  if (denied) return text(deniedStatus(denied), denied);

  if ((req.headers.get('content-type') ?? '').includes('application/json')) {
    const body = (await req.json().catch(() => ({}))) as { action?: string; voiceId?: string };
    if (body.action === 'list') {
      const res = await fetch(`${ELEVEN}/voices`, { headers: { 'xi-api-key': apiKey } });
      if (!res.ok) return text(res.status, `ElevenLabs: ${await res.text()}`);
      return json(200, { voices: stockVoicesOf(await res.json().catch(() => null)) });
    }
    if (body.action !== 'delete' || !body.voiceId || !/^[\w-]{6,64}$/.test(body.voiceId)) return text(400, 'Ungültige Anfrage');
    const res = await fetch(`${ELEVEN}/voices/${body.voiceId}`, { method: 'DELETE', headers: { 'xi-api-key': apiKey } });
    if (!res.ok && res.status !== 404) return text(res.status, `ElevenLabs: ${await res.text()}`);
    return json(200, { ok: true });
  }

  let form: FormData;
  try {
    form = (await req.formData()) as unknown as FormData;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }
  if (form.get('consent') !== '1') return text(400, 'Bitte bestätige, dass du die Stimme verwenden darfst (eigene Stimme oder Erlaubnis der Person).');
  const name = String(form.get('name') ?? '').trim().slice(0, 60);
  const file = form.get('file');
  if (!name) return text(400, 'Bitte gib der Stimme einen Namen');
  if (!(file instanceof Blob) || file.size === 0) return text(400, 'Keine Aufnahme erhalten');
  if (file.size > MAX_BYTES) return text(413, 'Die Aufnahme ist zu groß (maximal etwa 4 MB, ungefähr 80 Sekunden)');

  const out = new FormData();
  out.append('name', name);
  out.append('description', 'SAMPLEVX');
  // noise removal can change the timbre of a clean recording, so it is only on when asked for
  out.append('remove_background_noise', form.get('denoise') === '1' ? 'true' : 'false');
  out.append('files', file, 'voice.wav');
  const res = await fetch(`${ELEVEN}/voices/add`, { method: 'POST', headers: { 'xi-api-key': apiKey }, body: out });
  if (!res.ok) {
    const detail = await res.text();
    if (/missing_permissions|voices_write/.test(detail)) {
      return text(res.status, 'Der ElevenLabs-API-Key darf keine Stimmen anlegen: aktiviere beim Key in ElevenLabs (Developers → API Keys) die Berechtigung „Voices: Write“ (voices_write) oder nimm einen Key ohne Einschränkung und trage ihn unter Optionen → ElevenLabs-Account neu ein.');
    }
    return text(res.status, `ElevenLabs: ${detail}`);
  }
  const data = (await res.json()) as { voice_id?: string };
  if (!data.voice_id) return text(502, 'ElevenLabs lieferte keine Stimmen-ID');
  return json(200, { voiceId: data.voice_id, name });
}
