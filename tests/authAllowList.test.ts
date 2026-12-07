import { authorize, deniedStatus, identify, NOT_ALLOWED, NOT_CONFIGURED, NOT_VERIFIED } from '../api/_lib/auth';
import { POST as arrange } from '../api/arrange';
import { POST as lyrics } from '../api/lyrics';
import { POST as style } from '../api/style';
import { POST as transcribe } from '../api/transcribe';
import { POST as vocals } from '../api/vocals';
import { POST as voice } from '../api/voice';
import { POST as stems } from '../api/stems';
import fs from 'fs';
import path from 'path';

// ALLOWED_EMAILS fails closed: an empty or unset list lets nobody in, so a stranger who signs up cannot spend the paid credits.
describe('ALLOWED_EMAILS allow list', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
    warn.mockRestore();
  });

  function setup(email: string, allowed: string | undefined, confirmed = true) {
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.GEMINI_API_KEY = 'g';
    process.env.ELEVENLABS_API_KEY = 'owner-key';
    if (allowed === undefined) delete process.env.ALLOWED_EMAILS;
    else process.env.ALLOWED_EMAILS = allowed;
    const calls: string[] = [];
    globalThis.fetch = jest.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email, email_confirmed_at: confirmed ? '2026-01-01T00:00:00Z' : null }));
      return new Response('paid service must not be reached', { status: 500 });
    }) as unknown as typeof fetch;
    return calls;
  }
  it('identify tells the signed-in user apart from the allow list', async () => {
    const req = new Request('http://x', { headers: { Authorization: 'Bearer tok' } });
    setup('karl@example.com', 'karl@example.com');
    expect(await identify(req)).toEqual({ email: 'karl@example.com', allowed: true });
    setup('stranger@example.com', 'karl@example.com');
    expect(await identify(req)).toEqual({ email: 'stranger@example.com', allowed: false, reason: NOT_ALLOWED });
    setup('stranger@example.com', '');
    expect(await identify(req)).toMatchObject({ allowed: false, reason: NOT_CONFIGURED });
    setup('karl@example.com', 'karl@example.com', false);
    expect(await identify(req)).toEqual({ error: NOT_VERIFIED });
    expect(await identify(new Request('http://x'))).toEqual({ error: 'Bitte zuerst anmelden' });
  });

  const req = (url = 'http://x/api/arrange') =>
    new Request(url, { method: 'POST', headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' }, body: JSON.stringify({}) });

  it('denies everyone when the list is empty, blank or unset, and warns on the server', async () => {
    for (const value of ['', '   ', ' , ,', undefined]) {
      setup('karl@example.com', value);
      expect(await authorize(req())).toBe(NOT_CONFIGURED);
    }
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ALLOWED_EMAILS'));
    expect(deniedStatus(NOT_CONFIGURED)).toBe(403);
  });

  it('lets a listed e-mail in', async () => {
    setup('karl@example.com', 'karl@example.com,other@example.com');
    expect(await authorize(req())).toBeNull();
  });

  it('denies an unlisted e-mail with 403', async () => {
    setup('fremd@example.com', 'karl@example.com');
    const denied = await authorize(req());
    expect(denied).toBe(NOT_ALLOWED);
    expect(deniedStatus(denied!)).toBe(403);
  });

  it('compares trimmed and lower case on both sides', async () => {
    setup('  Karl@Example.COM ', ' KARL@example.com , x@y.z ');
    expect(await authorize(req())).toBeNull();
  });

  it('denies an address that is not verified, even when listed', async () => {
    setup('karl@example.com', 'karl@example.com', false);
    expect(await authorize(req())).toBe(NOT_VERIFIED);
    expect(deniedStatus(NOT_VERIFIED)).toBe(403);
    expect(deniedStatus('Bitte zuerst anmelden')).toBe(401);
  });

  it('a caller with their own ElevenLabs key does not need the list (they pay), but still a verified address', async () => {
    setup('fremd@example.com', '');
    expect(await authorize(req(), { anyUser: true })).toBeNull();
    setup('fremd@example.com', '', false);
    expect(await authorize(req(), { anyUser: true })).toBe(NOT_VERIFIED);
  });

  const routes: [string, (r: Request) => Promise<Response>][] = [
    ['arrange', arrange],
    ['lyrics', lyrics],
    ['style', style],
    ['transcribe', transcribe],
    ['vocals', vocals],
    ['voice', voice],
    ['stems', stems],
  ];
  it.each(routes)('/api/%s answers 403 and never reaches the paid service with an empty list', async (name, handler) => {
    const calls = setup('karl@example.com', '');
    const res = await handler(req(`http://x/api/${name}`));
    expect(res.status).toBe(403);
    expect(calls.filter((c) => /generativelanguage|elevenlabs|replicate/.test(c))).toEqual([]);
  });

  it('every api route that calls ElevenLabs or Gemini goes through authorize (or identify + its deny answer)', () => {
    const dir = path.join(__dirname, '..', 'api');
    const paid = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).filter((f) => /generativelanguage\.googleapis|api\.elevenlabs\.io|api\.replicate\.com/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    expect(paid.length).toBeGreaterThanOrEqual(7);
    for (const f of paid) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      const viaAuthorize = /await authorize\(/.test(src) && /deniedStatus\(denied\)/.test(src);
      const viaIdentify = /await identify\(req\)/.test(src) && /deniedStatus\(pick\.denied\)/.test(src);
      expect({ f, guarded: viaAuthorize || viaIdentify }).toEqual({ f, guarded: true });
      // the check runs before the first call to the paid host (in the POST handler)
      const post = src.slice(src.indexOf('export async function POST'));
      const check = viaAuthorize ? post.indexOf('await authorize(') : post.indexOf('await identify(req)');
      expect(check).toBeGreaterThanOrEqual(0);
      expect(check).toBeLessThan(post.search(/await fetch\(|fetch\(`\$\{(GEMINI|ELEVEN)|uploadFile\(|elevenStems\(/));
    }
  });
});
