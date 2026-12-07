import { POST, allowedTarget } from '../api/drive-proxy';

describe('allowedTarget', () => {
  it('lets only Drive v3 on www.googleapis.com through', () => {
    expect(allowedTarget('https://www.googleapis.com/drive/v3/files?q=x')).not.toBeNull();
    expect(allowedTarget('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc')).not.toBeNull();
    for (const bad of ['http://www.googleapis.com/drive/v3/files', 'https://evil.example/drive/v3/files', 'https://www.googleapis.com/oauth2/v4/token',
      'https://www.googleapis.com@evil.example/drive/v3/files', 'https://www.googleapis.com/drive/v3/../oauth2', 'not a url', '']) {
      expect([bad, allowedTarget(bad)]).toEqual([bad, null]);
    }
  });
});

describe('POST /api/drive-proxy', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
  });

  function setup(google: Response) {
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'karl@example.com';
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = jest.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email: 'karl@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' }));
      return google;
    }) as unknown as typeof fetch;
    return calls;
  }
  const request = (headers: Record<string, string>, body?: Uint8Array) =>
    new Request('http://x/api/drive-proxy', { method: 'POST', headers: { Authorization: 'Bearer sb', ...headers }, body: body as unknown as BodyInit });

  it('passes the request on with the Google token and tells Google\'s status in a header', async () => {
    const calls = setup(new Response('{"files":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const res = await POST(request({ 'X-Drive-Url': 'https://www.googleapis.com/drive/v3/files?q=x', 'X-Drive-Method': 'GET', 'X-Drive-Token': 'gtok', 'X-Drive-Headers': JSON.stringify({ Range: 'bytes=0-9', Cookie: 'secret' }) }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-drive-status')).toBe('200');
    expect(await res.text()).toBe('{"files":[]}');
    const sent = calls[1];
    expect(sent.url).toBe('https://www.googleapis.com/drive/v3/files?q=x');
    expect(sent.init?.headers).toEqual({ Range: 'bytes=0-9', Authorization: 'Bearer gtok' }); // Cookie is not forwarded
  });

  it('hands a 308 and its Range back as headers (resumable uploads)', async () => {
    setup(new Response(null, { status: 308, headers: { Range: 'bytes=0-2097151' } }));
    const res = await POST(request({ 'X-Drive-Url': 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=1', 'X-Drive-Method': 'PUT', 'X-Drive-Headers': '{"Content-Range":"bytes 0-9/20"}' }, new Uint8Array([1, 2, 3])));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-drive-status')).toBe('308');
    expect(res.headers.get('x-drive-range')).toBe('bytes=0-2097151');
  });

  it('refuses other hosts and callers that are not signed in', async () => {
    setup(new Response('x'));
    const other = await POST(request({ 'X-Drive-Url': 'https://example.com/drive/v3/files', 'X-Drive-Method': 'GET' }));
    expect(other.status).toBe(400);
    const anon = await POST(new Request('http://x/api/drive-proxy', { method: 'POST', headers: { 'X-Drive-Url': 'https://www.googleapis.com/drive/v3/files' } }));
    expect(anon.status).toBe(401);
  });
});
