import { POST as vocals } from '../api/vocals';
import { POST as voice } from '../api/voice';
import { elevenAccess, ownElevenKey } from '../api/_lib/auth';

describe('per-user ElevenLabs key', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
  });

  const req = (headers: Record<string, string> = {}, body: unknown = { action: 'list' }) =>
    new Request('http://x/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', ...headers }, body: JSON.stringify(body) });

  function setup(email = 'fremd@example.com') {
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'karl@example.com';
    process.env.ELEVENLABS_API_KEY = 'owner-key';
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email, email_confirmed_at: '2026-01-01T00:00:00Z' }));
      if (url.endsWith('/v1/voices')) return new Response(JSON.stringify({ voices: [] }));
      return new Response('nope', { status: 404 });
    }) as unknown as typeof fetch;
    return calls;
  }

  it('reads a plausible key from the header only', () => {
    expect(ownElevenKey(req({ 'x-elevenlabs-key': ' sk_abcdef123456 ' }))).toBe('sk_abcdef123456');
    expect(ownElevenKey(req({ 'x-elevenlabs-key': 'kurz' }))).toBeNull();
    expect(ownElevenKey(req())).toBeNull();
  });

  it('prefers the caller key over the server key', () => {
    process.env.ELEVENLABS_API_KEY = 'owner-key';
    expect(elevenAccess(req({ 'x-elevenlabs-key': 'sk_abcdef123456' }))).toEqual({ apiKey: 'sk_abcdef123456', own: true });
    expect(elevenAccess(req())).toEqual({ apiKey: 'owner-key', own: false });
  });

  it('lets any signed-in user in with their own key and calls ElevenLabs with it', async () => {
    const calls = setup();
    const res = await voice(req({ 'x-elevenlabs-key': 'sk_abcdef123456' }));
    expect(res.status).toBe(200);
    const eleven = calls.find((c) => c.url.endsWith('/v1/voices'))!;
    expect((eleven.init!.headers as Record<string, string>)['xi-api-key']).toBe('sk_abcdef123456');
  });

  it('keeps the allow list for the server key', async () => {
    const calls = setup();
    const res = await voice(req());
    expect(res.status).toBe(403);
    expect(calls.some((c) => c.url.includes('elevenlabs'))).toBe(false);
  });

  it('still needs a signed-in user with their own key', async () => {
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    globalThis.fetch = jest.fn(async () => new Response('no', { status: 401 })) as unknown as typeof fetch;
    const res = await voice(req({ 'x-elevenlabs-key': 'sk_abcdef123456' }));
    expect(res.status).toBe(401);
  });

  it('asks for a key when neither the caller nor the server has one', async () => {
    setup();
    delete process.env.ELEVENLABS_API_KEY;
    const res = await vocals(req({}, { prompt: 'x' }));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/ElevenLabs-Key/);
  });
});
