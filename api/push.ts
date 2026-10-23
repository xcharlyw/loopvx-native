// Vercel Function: Web Push for the community chats. The app calls it right after a message (or a "video call
// started" message) went into a room; the database function push_targets checks that the caller wrote that message,
// hands out the other members' subscriptions once, and this function signs and sends the pushes (VAPID).
// Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (the public one is also served by GET for the app), VAPID_SUBJECT optional.
// No ALLOWED_EMAILS here: every signed-in community member may notify the rooms they are in.
import webpush from 'web-push';
import { text } from './_lib/auth';

interface Target {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushInfo {
  room_id: string;
  room_kind: 'dm' | 'collab';
  room_name: string | null;
  sender: string;
  kind: 'text' | 'call';
  body: string;
  sample: string | null;
  targets: Target[];
}

/** What the notification says (German UI copy). `tag` makes a newer push of the same room replace the older one. */
export function pushPayload(info: Omit<PushInfo, 'targets'>): { title: string; body: string; tag: string; url: string; call: boolean } {
  const where = info.room_kind === 'collab' && info.room_name ? ` · ${info.room_name}` : '';
  const call = info.kind === 'call';
  const body = call
    ? 'ruft an – tippe zum Beitreten'
    : info.body.trim()
      ? info.body.trim().slice(0, 120)
      : info.sample
        ? `🎵 hat ein Sample geschickt: ${info.sample}`
        : 'hat ein Sample geschickt';
  return {
    title: `${call ? '📹 ' : ''}${info.sender}${where}`,
    body,
    tag: `${call ? 'call' : 'room'}:${info.room_id}`,
    url: `/?room=${encodeURIComponent(info.room_id)}`,
    call,
  };
}

function supabaseEnv(): { url: string; anon: string } | null {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  return url && anon ? { url, anon } : null;
}

async function rpc(name: string, args: object, token: string): Promise<Response> {
  const env = supabaseEnv()!;
  return fetch(`${env.url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: env.anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
}

/** The VAPID public key, so the app can subscribe without a rebuild when the keys change. */
export async function GET(): Promise<Response> {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  if (!publicKey) return text(503, 'Benachrichtigungen sind auf dem Server noch nicht eingerichtet');
  return Response.json({ publicKey });
}

export async function POST(req: Request): Promise<Response> {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return text(503, 'Benachrichtigungen sind auf dem Server noch nicht eingerichtet');
  if (!supabaseEnv()) return text(500, 'Supabase ist auf dem Server nicht konfiguriert');
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return text(401, 'Bitte zuerst anmelden');

  let messageId: number;
  try {
    messageId = Number(((await req.json()) as { messageId?: unknown }).messageId);
  } catch {
    return text(400, 'Ungültige Anfrage');
  }
  if (!Number.isInteger(messageId) || messageId <= 0) return text(400, 'Ungültige Anfrage');

  // Runs as the caller: the database only answers for the caller's own, fresh, not yet notified message.
  const res = await rpc('push_targets', { p_message: messageId }, token);
  if (res.status === 401) return text(401, 'Sitzung ungültig, bitte neu anmelden');
  if (!res.ok) return text(res.status === 400 ? 404 : 502, 'Nachricht nicht gefunden');
  const info = (await res.json()) as PushInfo;
  const targets = Array.isArray(info.targets) ? info.targets : [];
  if (!targets.length) return Response.json({ sent: 0 });

  const payload = JSON.stringify(pushPayload(info));
  const vapid = { subject: process.env.VAPID_SUBJECT?.trim() || 'mailto:loopvx@users.noreply.github.com', publicKey, privateKey };
  let sent = 0;
  await Promise.all(
    targets.map(async (t) => {
      try {
        await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, {
          vapidDetails: vapid,
          TTL: info.kind === 'call' ? 60 : 24 * 3600,
          urgency: info.kind === 'call' ? 'high' : 'normal',
        });
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // The browser unsubscribed or the app was removed: forget the endpoint.
        if (status === 404 || status === 410) await rpc('forget_push_endpoint', { p_endpoint: t.endpoint }, token).catch(() => undefined);
        else console.warn('Push fehlgeschlagen', status ?? e);
      }
    }),
  );
  return Response.json({ sent });
}
