import { authorize, pluginKey } from '../api/_lib/auth';

// The Ableton devices sign in with a plugin key instead of a Supabase session (supabase/plugin.sql).
describe('plugin key auth', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  const KEY = `lvx_${'ab'.repeat(24)}`;
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
  });

  function setup(owner: string | null) {
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'karl@example.com';
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/rest/v1/rpc/plugin_email')) return new Response(JSON.stringify(owner));
      return new Response('nope', { status: 404 });
    }) as unknown as typeof fetch;
    return calls;
  }
  const req = (headers: Record<string, string>) => new Request('http://x/api/arrange', { method: 'POST', headers });

  it('reads only well-formed keys', () => {
    expect(pluginKey(req({ 'x-loopvx-plugin': ` ${KEY} ` }))).toBe(KEY);
    expect(pluginKey(req({ 'x-loopvx-plugin': 'lvx_123' }))).toBeNull();
    expect(pluginKey(req({}))).toBeNull();
  });

  it('lets the owner of a known key in and asks the database with the key', async () => {
    const calls = setup('Karl@Example.com');
    expect(await authorize(req({ 'x-loopvx-plugin': KEY }))).toBeNull();
    expect(JSON.parse(String(calls[0].init!.body))).toEqual({ p_token: KEY });
  });

  it('refuses an unknown key and an owner who is not allowed', async () => {
    setup(null);
    expect(await authorize(req({ 'x-loopvx-plugin': KEY }))).toMatch(/Plugin-Schlüssel ungültig/);
    setup('fremd@example.com');
    expect(await authorize(req({ 'x-loopvx-plugin': KEY }))).toMatch(/nicht freigeschaltet/);
    expect(await authorize(req({ 'x-loopvx-plugin': KEY }), { anyUser: true })).toBeNull();
  });

  it('still asks for a sign-in without a session or a key', async () => {
    setup(null);
    expect(await authorize(req({}))).toBe('Bitte zuerst anmelden');
  });
});
