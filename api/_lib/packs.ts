// Pure helpers of the pack shop (api/packs.ts). Kept free of I/O so tests can run them. The leading underscore keeps Vercel from deploying this file.
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface PackRow {
  id: string;
  title: string;
  price_web: number;
  price_ios: number | null;
  status: string;
}

/**
 * Verifies a Stripe webhook: header `t=<unix>,v1=<hmac>` where hmac = HMAC-SHA256(secret, `${t}.${rawBody}`). Rejects a bad or
 * missing signature and anything older than `toleranceSec` (replay). Needs the RAW body, so read it with `req.text()`.
 */
export function verifyStripeSignature(raw: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(nowSec - Number(t)) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${raw}`).digest();
  return sigs.some((s) => {
    if (!/^[0-9a-f]{64}$/.test(s)) return false;
    return timingSafeEqual(Buffer.from(s, 'hex'), expected);
  });
}

/** The price a platform pays in cents: the web price, or the (higher) iOS price. null = not for sale there. */
export function priceFor(pack: Pick<PackRow, 'price_web' | 'price_ios'>, platform: 'web' | 'ios'): number | null {
  return platform === 'ios' ? pack.price_ios : pack.price_web;
}

/** The form body for Stripe's `POST /v1/checkout/sessions`. The amount comes from the database, never from the client. */
export function checkoutForm(pack: PackRow, userId: string, email: string, orderId: string, siteUrl: string): URLSearchParams {
  const f = new URLSearchParams();
  f.set('mode', 'payment');
  f.set('client_reference_id', userId);
  if (email) f.set('customer_email', email);
  f.set('line_items[0][quantity]', '1');
  f.set('line_items[0][price_data][currency]', 'eur');
  f.set('line_items[0][price_data][unit_amount]', String(pack.price_web));
  f.set('line_items[0][price_data][product_data][name]', pack.title);
  for (const k of ['metadata', 'payment_intent_data[metadata]']) {
    f.set(`${k}[pack_id]`, pack.id);
    f.set(`${k}[user_id]`, userId);
    f.set(`${k}[order_id]`, orderId);
  }
  f.set('success_url', `${siteUrl}/?open=packs&pack=${encodeURIComponent(pack.id)}&checkout=success`);
  f.set('cancel_url', `${siteUrl}/?open=packs&pack=${encodeURIComponent(pack.id)}&checkout=cancel`);
  return f;
}

export interface StripeEvent {
  type: string;
  data: { object: Record<string, unknown> };
}

export type OrderAction =
  | { kind: 'paid'; orderId: string; userId: string; packId: string; sessionId: string; paymentIntent: string | null }
  | { kind: 'expired'; sessionId: string }
  | { kind: 'refunded'; paymentIntent: string }
  | { kind: 'ignore' };

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** What a verified Stripe event means for us. Only a completed session that is really `paid` unlocks anything. */
export function orderAction(ev: StripeEvent): OrderAction {
  const o = ev?.data?.object ?? {};
  if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
    const meta = (o.metadata ?? {}) as Record<string, unknown>;
    const orderId = str(meta.order_id);
    const userId = str(meta.user_id);
    const packId = str(meta.pack_id);
    const sessionId = str(o.id);
    if (o.payment_status !== 'paid' || !orderId || !userId || !packId || !sessionId) return { kind: 'ignore' };
    return { kind: 'paid', orderId, userId, packId, sessionId, paymentIntent: str(o.payment_intent) };
  }
  if (ev.type === 'checkout.session.expired') {
    const sessionId = str(o.id);
    return sessionId ? { kind: 'expired', sessionId } : { kind: 'ignore' };
  }
  if (ev.type === 'charge.refunded') {
    const pi = str(o.payment_intent);
    // Only a full refund takes the pack away.
    return pi && o.refunded === true ? { kind: 'refunded', paymentIntent: pi } : { kind: 'ignore' };
  }
  return { kind: 'ignore' };
}
