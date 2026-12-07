// Shared by the API functions (the leading underscore keeps Vercel from deploying this file as one).
// A request must carry the caller's Supabase session token with a verified e-mail. ALLOWED_EMAILS limits who may use the
// functions, since they spend paid credits or use the app's Google client secret: an empty or unset list lets NOBODY in
// (fail closed), except callers who pay with their own ElevenLabs key (`anyUser`).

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

export const NOT_ALLOWED = 'Dieser Account ist nicht freigeschaltet';
export const NOT_CONFIGURED = 'ALLOWED_EMAILS ist auf dem Server nicht gesetzt: der Zugriff ist gesperrt';
export const NOT_VERIFIED = 'E-Mail-Adresse nicht bestätigt';

/** The HTTP status for a message `authorize` returned: 403 when the caller is known but not let in, else 401. */
export function deniedStatus(message: string): number {
  return message === NOT_ALLOWED || message === NOT_CONFIGURED || message === NOT_VERIFIED ? 403 : 401;
}

/** The addresses on `ALLOWED_EMAILS`, trimmed and lower case; empty when the variable is unset or blank. */
export function allowedEmails(): string[] {
  return (process.env.ALLOWED_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** Who calls: an error (not signed in, bad key …) or the signed-in user and whether ALLOWED_EMAILS lets them use the server's paid accounts. */
export type Caller = { error: string } | { email: string; allowed: boolean; reason?: string };

export async function identify(req: Request): Promise<Caller> {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) return { error: 'Supabase ist auf dem Server nicht konfiguriert' };
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const plugin = pluginKey(req);
  let email: string | undefined;
  if (token) {
    const res = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
    if (!res.ok) return { error: 'Sitzung ungültig, bitte neu anmelden' };
    const user = (await res.json()) as { email?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
    email = user.email;
    // Supabase sets email_confirmed_at once the address is verified (Google sign-in does it at once).
    if (!user.email_confirmed_at && !user.confirmed_at) return { error: NOT_VERIFIED };
  } else if (plugin) {
    // The Ableton devices sign in with a plugin key made in the app (supabase/plugin.sql): the database trades it for the owner's e-mail.
    const res = await fetch(`${url}/rest/v1/rpc/plugin_email`, {
      method: 'POST',
      headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: plugin }),
    });
    email = res.ok ? ((await res.json()) as string | null) ?? undefined : undefined;
    if (!email) return { error: 'Plugin-Schlüssel ungültig: erstelle in der App einen neuen (Optionen → Ableton-Plugins …)' };
  } else return { error: 'Bitte zuerst anmelden' };
  const allowed = allowedEmails();
  if (!allowed.length) {
    console.warn('[auth] ALLOWED_EMAILS is empty or not set: every request to the paid API routes is denied. Set it in the Vercel environment.');
    return { email: email ?? '', allowed: false, reason: NOT_CONFIGURED };
  }
  if (!allowed.includes((email ?? '').trim().toLowerCase())) return { email: email ?? '', allowed: false, reason: NOT_ALLOWED };
  return { email: email ?? '', allowed: true };
}

/**
 * Returns an error message, or null when the caller may proceed (answer it with `deniedStatus`). With `{ anyUser: true }`
 * (the caller pays with their own ElevenLabs key) any signed-in user with a verified e-mail passes and `ALLOWED_EMAILS` is not
 * checked. Otherwise the e-mail must be on `ALLOWED_EMAILS`; an empty or unset list denies everyone.
 */
export async function authorize(req: Request, opts: { anyUser?: boolean } = {}): Promise<string | null> {
  const who = await identify(req);
  if ('error' in who) return who.error;
  if (opts.anyUser || who.allowed) return null;
  return who.reason ?? NOT_ALLOWED;
}

export function text(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
