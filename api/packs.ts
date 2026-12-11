// Vercel Function: the sample pack shop (issue #186). One function (Vercel's function count) with these routes:
//   GET  ?action=config                       is Stripe set up? (public, no secrets)
//   POST {action:'checkout', packId}          signed in: starts a Stripe Checkout for the WEB price, answers {url}
//   POST {action:'files', packId}             signed in AND entitled: signed download URLs of the pack's files
//   POST with header `stripe-signature`       Stripe webhook: verified, then writes order + entitlement
// The entitlement is only ever written here, with the service-role key, after Stripe says "paid" (or by hand in SQL for a test /
// review account). The app never decides ownership. No ALLOWED_EMAILS: every signed-in user may buy.
// Env: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY, optional PACKS_SITE_URL (default the Vercel URL).
import { text } from './_lib/auth';
import { checkoutForm, orderAction, priceFor, verifyStripeSignature, type PackRow, type StripeEvent } from './_lib/packs';

const SITE_DEFAULT = 'https://loopvx-native.vercel.app';
const SIGNED_URL_SECONDS = 600;

function sb(): { url: string; anon: string; service: string | null } | null {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  return url && anon ? { url, anon, service: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null } : null;
}

const stripeReady = () => !!(process.env.STRIPE_SECRET_KEY?.trim() && process.env.STRIPE_WEBHOOK_SECRET?.trim() && sb()?.service);

/** Service-role REST call. Never exposed to the client. */
function service(path: string, init: RequestInit = {}): Promise<Response> {
  const env = sb()!;
  return fetch(`${env.url}${path}`, {
    ...init,
    headers: { apikey: env.service!, Authorization: `Bearer ${env.service!}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  });
}

async function userOf(req: Request): Promise<{ id: string; email: string } | { error: string; status: number }> {
  const env = sb();
  if (!env) return { error: 'Supabase ist auf dem Server nicht konfiguriert', status: 500 };
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return { error: 'Bitte zuerst anmelden', status: 401 };
  const res = await fetch(`${env.url}/auth/v1/user`, { headers: { apikey: env.anon, Authorization: `Bearer ${token}` } });
  if (!res.ok) return { error: 'Sitzung ungültig, bitte neu anmelden', status: 401 };
  const u = (await res.json()) as { id?: string; email?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
  if (!u.id) return { error: 'Sitzung ungültig, bitte neu anmelden', status: 401 };
  if (!u.email_confirmed_at && !u.confirmed_at) return { error: 'E-Mail-Adresse nicht bestätigt', status: 403 };
  return { id: u.id, email: u.email ?? '' };
}

async function getPack(id: string): Promise<PackRow | null> {
  const res = await service(`/rest/v1/packs?id=eq.${encodeURIComponent(id)}&status=eq.published&select=id,title,price_web,price_ios,status`);
  if (!res.ok) return null;
  const rows = (await res.json()) as PackRow[];
  return rows[0] ?? null;
}

async function owns(userId: string, packId: string): Promise<boolean> {
  const res = await service(`/rest/v1/pack_entitlements?user_id=eq.${encodeURIComponent(userId)}&pack_id=eq.${encodeURIComponent(packId)}&select=pack_id`);
  return res.ok && ((await res.json()) as unknown[]).length > 0;
}

const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{1,40}$/.test(v);

export async function GET(req: Request): Promise<Response> {
  if (new URL(req.url).searchParams.get('action') !== 'config') return text(400, 'Ungültige Anfrage');
  return Response.json({ stripe: stripeReady() });
}

async function checkout(req: Request, packId: string): Promise<Response> {
  if (!stripeReady()) return text(503, 'Bezahlung ist noch nicht eingerichtet (Stripe-Schlüssel fehlen auf dem Server)');
  const who = await userOf(req);
  if ('error' in who) return text(who.status, who.error);
  const pack = await getPack(packId);
  if (!pack) return text(404, 'Pack nicht gefunden');
  if (priceFor(pack, 'web') == null || pack.price_web <= 0) return text(400, 'Dieses Pack hat keinen Web-Preis');
  if (pack.price_web < 50) return text(400, 'Preis unter dem Stripe-Minimum');
  if (await owns(who.id, pack.id)) return text(409, 'Du besitzt dieses Pack schon');

  const order = await service('/rest/v1/pack_orders', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ user_id: who.id, pack_id: pack.id, amount_cents: pack.price_web, status: 'pending' }),
  });
  if (!order.ok) return text(502, 'Bestellung konnte nicht angelegt werden');
  const orderId = ((await order.json()) as { id: string }[])[0]?.id;
  if (!orderId) return text(502, 'Bestellung konnte nicht angelegt werden');

  const site = (process.env.PACKS_SITE_URL?.trim() || SITE_DEFAULT).replace(/\/$/, '');
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY!.trim()}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: checkoutForm(pack, who.id, who.email, orderId, site),
  });
  const session = (await res.json().catch(() => ({}))) as { id?: string; url?: string };
  if (!res.ok || !session.id || !session.url) return text(502, 'Stripe hat die Kasse nicht geöffnet');
  await service(`/rest/v1/pack_orders?id=eq.${orderId}`, { method: 'PATCH', body: JSON.stringify({ stripe_session_id: session.id }) });
  return Response.json({ url: session.url, orderId });
}

/** Signed URLs for an owned pack. The entitlement is checked HERE, with the service role, not trusted from the client. */
async function files(req: Request, packId: string): Promise<Response> {
  if (!sb()?.service) return text(503, 'Pack-Downloads sind auf dem Server nicht eingerichtet');
  const who = await userOf(req);
  if ('error' in who) return text(who.status, who.error);
  if (!(await owns(who.id, packId))) return text(403, 'Dieses Pack gehört dir nicht: nur die Vorschau ist frei');
  const pack = await getPack(packId);
  if (!pack) return text(404, 'Pack nicht gefunden');
  const res = await service(`/rest/v1/pack_items?pack_id=eq.${encodeURIComponent(packId)}&select=id,name,category,folder,bpm,key,file_path,size_bytes&order=sort,name`);
  if (!res.ok) return text(502, 'Pack-Inhalt nicht lesbar');
  const items = (await res.json()) as { id: string; name: string; category: string; folder: string | null; bpm: number | null; key: string | null; file_path: string; size_bytes: number | null }[];
  const env = sb()!;
  const out = await Promise.all(
    items.map(async (it) => {
      const signed = await service(`/storage/v1/object/sign/pack-files/${it.file_path.split('/').map(encodeURIComponent).join('/')}`, {
        method: 'POST',
        body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS }),
      });
      const j = signed.ok ? ((await signed.json()) as { signedURL?: string }) : {};
      const rel = j.signedURL ? (j.signedURL.startsWith('/storage') ? j.signedURL : `/storage/v1${j.signedURL}`) : null;
      return { id: it.id, name: it.name, category: it.category, folder: it.folder, bpm: it.bpm, key: it.key, size: it.size_bytes, url: rel ? `${env.url}${rel}` : null };
    }),
  );
  return Response.json({ packId, title: pack.title, items: out });
}

async function webhook(req: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret || !sb()?.service) return text(503, 'Webhook ist nicht eingerichtet');
  const raw = await req.text();
  if (!verifyStripeSignature(raw, req.headers.get('stripe-signature'), secret)) return text(400, 'Ungültige Signatur');
  let ev: StripeEvent;
  try {
    ev = JSON.parse(raw) as StripeEvent;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }
  const a = orderAction(ev);
  if (a.kind === 'paid') {
    const order = await service(`/rest/v1/pack_orders?id=eq.${encodeURIComponent(a.orderId)}&user_id=eq.${encodeURIComponent(a.userId)}&pack_id=eq.${encodeURIComponent(a.packId)}&stripe_session_id=eq.${encodeURIComponent(a.sessionId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'paid', paid_at: new Date().toISOString(), stripe_payment_intent: a.paymentIntent }),
    });
    // Only an order WE made for exactly this session unlocks (metadata alone is not trusted).
    if (!order.ok || ((await order.json()) as unknown[]).length === 0) return text(200, 'ignoriert');
    const ent = await service('/rest/v1/pack_entitlements?on_conflict=user_id,pack_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify({ user_id: a.userId, pack_id: a.packId, source: 'stripe', order_id: a.orderId }),
    });
    if (!ent.ok) return text(500, 'Freischaltung fehlgeschlagen'); // Stripe retries
  } else if (a.kind === 'expired') {
    await service(`/rest/v1/pack_orders?stripe_session_id=eq.${encodeURIComponent(a.sessionId)}&status=eq.pending`, { method: 'PATCH', body: JSON.stringify({ status: 'expired' }) });
  } else if (a.kind === 'refunded') {
    const r = await service(`/rest/v1/pack_orders?stripe_payment_intent=eq.${encodeURIComponent(a.paymentIntent)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'refunded' }),
    });
    const rows = r.ok ? ((await r.json()) as { id: string }[]) : [];
    for (const o of rows) await service(`/rest/v1/pack_entitlements?order_id=eq.${o.id}&source=eq.stripe`, { method: 'DELETE' });
  }
  return text(200, 'ok');
}

export async function POST(req: Request): Promise<Response> {
  if (req.headers.get('stripe-signature')) return webhook(req);
  let body: { action?: unknown; packId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return text(400, 'Ungültige Anfrage');
  }
  if (!validId(body.packId)) return text(400, 'Ungültige Anfrage');
  if (body.action === 'checkout') return checkout(req, body.packId);
  if (body.action === 'files') return files(req, body.packId);
  return text(400, 'Ungültige Anfrage');
}
