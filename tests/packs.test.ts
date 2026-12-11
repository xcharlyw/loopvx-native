import { createHmac } from 'node:crypto';
import { GET, POST } from '../api/packs';
import { checkoutForm, orderAction, priceFor, verifyStripeSignature } from '../api/_lib/packs';

const SECRET = 'whsec_test';
const sign = (raw: string, t = Math.floor(Date.now() / 1000), secret = SECRET) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
const pack = { id: 'drknss-1', title: 'DRKNSS Vol 1', price_web: 1999, price_ios: 2499, status: 'published' };

describe('verifyStripeSignature', () => {
  it('accepts a good signature and rejects tampering, wrong secret, old and missing headers', () => {
    const raw = '{"a":1}';
    expect(verifyStripeSignature(raw, sign(raw), SECRET)).toBe(true);
    expect(verifyStripeSignature(raw + ' ', sign(raw), SECRET)).toBe(false);
    expect(verifyStripeSignature(raw, sign(raw, undefined, 'other'), SECRET)).toBe(false);
    expect(verifyStripeSignature(raw, sign(raw, 1000), SECRET)).toBe(false);
    expect(verifyStripeSignature(raw, null, SECRET)).toBe(false);
    expect(verifyStripeSignature(raw, 't=1,v1=zz', SECRET)).toBe(false);
  });
});

describe('prices and checkout form', () => {
  it('web is cheaper than iOS and the amount is the database price', () => {
    expect(priceFor(pack, 'web')).toBe(1999);
    expect(priceFor(pack, 'ios')).toBe(2499);
    const f = checkoutForm(pack, 'u1', 'a@b.c', 'o1', 'https://x.example');
    expect(f.get('line_items[0][price_data][unit_amount]')).toBe('1999');
    expect(f.get('metadata[order_id]')).toBe('o1');
    expect(f.get('success_url')).toBe('https://x.example/?open=packs&pack=drknss-1&checkout=success');
  });
});

describe('orderAction', () => {
  const session = (over: object) => ({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: 'paid', payment_intent: 'pi_1', metadata: { order_id: 'o1', user_id: 'u1', pack_id: 'p1' }, ...over } } });
  it('unlocks only a paid session with full metadata', () => {
    expect(orderAction(session({}))).toMatchObject({ kind: 'paid', userId: 'u1', packId: 'p1', paymentIntent: 'pi_1' });
    expect(orderAction(session({ payment_status: 'unpaid' })).kind).toBe('ignore');
    expect(orderAction(session({ metadata: {} })).kind).toBe('ignore');
  });
  it('full refunds revoke, partial ones do not', () => {
    expect(orderAction({ type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', refunded: true } } }).kind).toBe('refunded');
    expect(orderAction({ type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', refunded: false } } }).kind).toBe('ignore');
  });
});

describe('/api/packs', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  let entitled = false;
  beforeEach(() => {
    calls.length = 0;
    entitled = false;
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    process.env.STRIPE_SECRET_KEY = 'sk_test';
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('/auth/v1/user')) return Response.json({ id: 'u1', email: 'a@b.c', email_confirmed_at: 'x' });
      if (url.includes('/rest/v1/pack_entitlements') && (init?.method ?? 'GET') === 'GET') return Response.json(entitled ? [{ pack_id: 'drknss-1' }] : []);
      if (url.includes('/rest/v1/packs?')) return Response.json([pack]);
      if (url.includes('/rest/v1/pack_items')) return Response.json([{ id: 'i1', name: 'Kick', category: 'kick', folder: null, bpm: 150, key: null, file_path: 'drknss-1/Kick 01.wav', size_bytes: 10 }]);
      if (url.includes('/storage/v1/object/sign/')) return Response.json({ signedURL: '/object/sign/pack-files/drknss-1/Kick%2001.wav?token=t' });
      if (url.includes('/rest/v1/pack_orders') && init?.method === 'POST') return Response.json([{ id: 'o1' }]);
      if (url.includes('/rest/v1/pack_orders')) return Response.json([{ id: 'o1' }]);
      if (url.includes('api.stripe.com')) return Response.json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/cs_1' });
      return new Response('[]');
    }) as unknown as typeof fetch;
  });
  const post = (body: object, headers: Record<string, string> = { authorization: 'Bearer tok' }) =>
    POST(new Request('https://app.example/api/packs', { method: 'POST', headers, body: JSON.stringify(body) }));

  it('reports whether Stripe is configured', async () => {
    const get = () => GET(new Request('https://app.example/api/packs?action=config')).then((r) => r.json());
    expect(await get()).toEqual({ stripe: true });
    delete process.env.STRIPE_SECRET_KEY;
    expect(await get()).toEqual({ stripe: false });
  });

  it('never fakes a checkout without Stripe keys', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    const r = await post({ action: 'checkout', packId: 'drknss-1' });
    expect(r.status).toBe(503);
    expect(calls.some((c) => c.url.includes('api.stripe.com'))).toBe(false);
  });

  it('opens a Stripe checkout with the database price', async () => {
    const r = await post({ action: 'checkout', packId: 'drknss-1' });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { url: string }).url).toContain('stripe.com');
    const stripe = calls.find((c) => c.url.includes('api.stripe.com'))!;
    expect(String(stripe.init?.body)).toContain('unit_amount%5D=1999');
  });

  it('refuses a checkout for a pack already owned', async () => {
    entitled = true;
    expect((await post({ action: 'checkout', packId: 'drknss-1' })).status).toBe(409);
  });

  it('gives file URLs only to the owner', async () => {
    const no = await post({ action: 'files', packId: 'drknss-1' });
    expect(no.status).toBe(403);
    expect(calls.some((c) => c.url.includes('/object/sign/'))).toBe(false);
    entitled = true;
    const ok = await post({ action: 'files', packId: 'drknss-1' });
    const body = (await ok.json()) as { items: { url: string }[] };
    expect(body.items[0].url).toBe('https://sb.example/storage/v1/object/sign/pack-files/drknss-1/Kick%2001.wav?token=t');
  });

  it('files need a signed-in user', async () => {
    expect((await post({ action: 'files', packId: 'drknss-1' }, {})).status).toBe(401);
  });

  it('webhook: bad signature unlocks nothing, good one writes the entitlement', async () => {
    const ev = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: 'paid', payment_intent: 'pi_1', metadata: { order_id: 'o1', user_id: 'u1', pack_id: 'drknss-1' } } } });
    const bad = await post(JSON.parse(ev), { 'stripe-signature': 't=1,v1=00' });
    expect(bad.status).toBe(400);
    const rawPost = (sig: string) => POST(new Request('https://app.example/api/packs', { method: 'POST', headers: { 'stripe-signature': sig }, body: ev }));
    expect((await rawPost('t=1,v1=' + '0'.repeat(64))).status).toBe(400);
    expect(calls.some((c) => c.url.includes('pack_entitlements') && c.init?.method === 'POST')).toBe(false);
    expect((await rawPost(sign(ev))).status).toBe(200);
    expect(calls.some((c) => c.url.includes('pack_entitlements') && c.init?.method === 'POST')).toBe(true);
  });
});
