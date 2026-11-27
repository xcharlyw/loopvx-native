// Shared by the API functions (the leading underscore keeps Vercel from deploying this file as one).
// A request must carry the caller's Supabase session token; ALLOWED_EMAILS optionally limits who
// may use the functions, since they spend paid credits or use the app's Google client secret.

/** Header the app sends with the user's own ElevenLabs API key (kept on the device, never stored on the server). */
export const ELEVEN_KEY_HEADER = 'x-elevenlabs-key';

/** The caller's own ElevenLabs key, or null when the header is missing or does not look like a key. */
export function ownElevenKey(req: Request): string | null {
  const key = req.headers.get(ELEVEN_KEY_HEADER)?.trim() ?? '';
  return /^[\x21-\x7e]{8,200}$/.test(key) ? key : null;
}

/**
 * The ElevenLabs key to use and whether the caller pays with their own account. A caller's own key wins; otherwise the server's
 * `ELEVENLABS_API_KEY` (the owner's account) is used, and only for callers on `ALLOWED_EMAILS`.
 */
export function elevenAccess(req: Request): { apiKey: string | null; own: boolean } {
  const own = ownElevenKey(req);
  return own ? { apiKey: own, own: true } : { apiKey: process.env.ELEVENLABS_API_KEY ?? null, own: false };
}

/** Header the Ableton devices send with their plugin key ("lvx_" + 48 hex characters, made in the app). */
export const PLUGIN_KEY_HEADER = 'x-loopvx-plugin';

/** The caller's plugin key, or null when the header is missing or malformed. */
export function pluginKey(req: Request): string | null {
  const key = req.headers.get(PLUGIN_KEY_HEADER)?.trim() ?? '';
  return /^lvx_[0-9a-f]{48}$/.test(key) ? key : null;
}

export const NO_ELEVEN_KEY = 'Kein ElevenLabs-Key: trage deinen eigenen Key ein (Optionen → ElevenLabs-Account …).';

/**
 * Returns an error message, or null when the caller may proceed. With `{ anyUser: true }` (the caller pays with their own
 * ElevenLabs key) any signed-in user passes and `ALLOWED_EMAILS` is not checked.
 */
export async function authorize(req: Request, opts: { anyUser?: boolean } = {}): Promise<string | null> {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) return 'Supabase ist auf dem Server nicht konfiguriert';
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const plugin = pluginKey(req);
  let email: string | undefined;
  if (token) {
    const res = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
    if (!res.ok) return 'Sitzung ungültig, bitte neu anmelden';
    email = ((await res.json()) as { email?: string }).email;
  } else if (plugin) {
    // The Ableton devices sign in with a plugin key made in the app (supabase/plugin.sql): the database trades it for the owner's e-mail.
    const res = await fetch(`${url}/rest/v1/rpc/plugin_email`, {
      method: 'POST',
      headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: plugin }),
    });
    email = res.ok ? ((await res.json()) as string | null) ?? undefined : undefined;
    if (!email) return 'Plugin-Schlüssel ungültig: erstelle in der App einen neuen (Optionen → Ableton-Plugins …)';
  } else return 'Bitte zuerst anmelden';
  const user = { email };
  const allowed = (process.env.ALLOWED_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!opts.anyUser && allowed.length && !allowed.includes((user.email ?? '').toLowerCase())) return 'Dieser Account ist nicht freigeschaltet';
  return null;
}

export function text(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
