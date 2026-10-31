// The relay as Karl's office network would use it: small metadata requests reach Google, media gets the filter's block page.
// Each test loads drive.ts fresh, so the session's route (direct / relay) starts unknown.

jest.mock('./supabase', () => ({ getGoogleRefreshToken: jest.fn(async () => '1//r'), getSession: jest.fn(async () => ({ access_token: 'sb' })) }));

const BLOCK = '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN"><html><head><title>streamingmedia</title></head><body>Blocked</body></html>';
const LIMIT = 4.5 * 1024 * 1024;

type Seen = { via: 'direct' | 'relay'; url: string; method: string; range?: string; contentRange?: string; bytes: number };

/** A fake network: Google's token call, the direct route (media blocked) and the relay (answers like Google, refuses bodies over 4.5 MB). */
function network(file: Uint8Array, upload?: (contentRange: string, body: Uint8Array) => { status: number; range?: string }) {
  const seen: Seen[] = [];
  const google = (url: string, method: string, headers: Record<string, string>, body: Uint8Array): Response => {
    if (url.includes('fields=size')) return new Response(JSON.stringify({ size: String(file.length) }), { headers: { 'content-type': 'application/json' } });
    if (url.includes('fields=id') && method === 'GET') return new Response(JSON.stringify({ id: 'f' }), { headers: { 'content-type': 'application/json' } });
    if (url.includes('uploadType=resumable') && method === 'POST') return new Response('{}', { headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=s' } });
    if (url.includes('upload_id=s') && method === 'PUT') {
      const answer = upload!(headers['Content-Range'] ?? '', body);
      return new Response(answer.status === 200 ? JSON.stringify({ id: 'new', name: 'big.wav' }) : null, { status: answer.status, headers: answer.range ? { range: answer.range } : {} });
    }
    if (url.includes('alt=media')) {
      const m = /bytes=(\d+)-(\d+)/.exec(headers.Range ?? '');
      if (!m) return new Response(file.slice());
      const from = Number(m[1]);
      const to = Math.min(Number(m[2]), file.length - 1);
      return new Response(file.slice(from, to + 1), { status: 206, headers: { 'content-range': `bytes ${from}-${to}/${file.length}` } });
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  globalThis.fetch = jest.fn(async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const body = init.body ? new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer()) : new Uint8Array(0);
    if (url.includes('drive-token')) return new Response(JSON.stringify({ accessToken: 'ya29', expiresIn: 3600 }));
    if (url.includes('drive-proxy')) {
      const h = init.headers as Record<string, string>;
      const target = h['X-Drive-Url'];
      const fwd = JSON.parse(h['X-Drive-Headers']) as Record<string, string>;
      seen.push({ via: 'relay', url: target, method: h['X-Drive-Method'], range: fwd.Range, contentRange: fwd['Content-Range'], bytes: body.length });
      if (body.length > LIMIT) return new Response('Request Entity Too Large', { status: 413 });
      const res = google(target, h['X-Drive-Method'], fwd, body);
      const out = new Uint8Array(await res.arrayBuffer());
      if (out.length > LIMIT) return new Response('FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE', { status: 500 });
      const headers: Record<string, string> = { 'x-drive-status': String(res.status) };
      for (const [k, v] of [['content-range', 'x-drive-content-range'], ['location', 'x-drive-location'], ['range', 'x-drive-range'], ['content-type', 'content-type']]) {
        const value = res.headers.get(k);
        if (value) headers[v] = value;
      }
      return new Response(out, { status: 200, headers });
    }
    const headers = (init.headers ?? {}) as Record<string, string>;
    seen.push({ via: 'direct', url, method, range: headers.Range, contentRange: headers['Content-Range'], bytes: body.length });
    // The filter: metadata gets through, media up- and downloads get its page.
    if (url.includes('alt=media') || url.includes('upload_id=')) return new Response(BLOCK, { status: 403, headers: { 'content-type': 'text/html' } });
    return google(url, method, headers, body);
  }) as unknown as typeof fetch;
  return seen;
}

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31) % 251);

describe('Drive relay on a network that blocks only media', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    jest.resetModules();
  });

  it('a first big download that hits the block is redone in pieces, never relayed whole', async () => {
    const file = bytes(7 * 1024 * 1024 + 123);
    const seen = network(file);
    const { download, driveViaRelay } = require('./drive') as typeof import('./drive');
    const got = new Uint8Array(await download('f'));
    expect(got.length).toBe(file.length);
    expect(got.every((v, i) => v === file[i])).toBe(true);
    expect(driveViaRelay()).toBe(true);
    const relayed = seen.filter((s) => s.via === 'relay' && s.url.includes('alt=media'));
    expect(relayed.length).toBe(3);
    expect(relayed.every((s) => !!s.range)).toBe(true);
  });

  it('an empty file through the relay is an empty buffer, not a 416', async () => {
    network(new Uint8Array(0));
    const { download } = require('./drive') as typeof import('./drive');
    await expect(download('f').then((b) => b.byteLength)).resolves.toBe(0);
  });

  it('a big upload blocked on its first PUT goes on in pieces and resumes where Drive says it has the bytes', async () => {
    const data = bytes(5 * 1024 * 1024);
    let calls = 0;
    const seen = network(new Uint8Array(0), (contentRange, body) => {
      calls++;
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(contentRange)!;
      const end = Number(m[2]);
      if (end + 1 === Number(m[3])) return { status: 200 };
      // The first piece: Drive keeps only half of it.
      const kept = calls === 1 ? Number(m[1]) + body.length / 2 - 1 : end;
      return { status: 308, range: `bytes=0-${kept}` };
    });
    const { uploadLarge } = require('./drive') as typeof import('./drive');
    const file = await uploadLarge({ name: 'big.wav' }, data, 'audio/wav');
    expect(file.id).toBe('new');
    const puts = seen.filter((s) => s.method === 'PUT');
    expect(puts[0].via).toBe('direct');
    expect(puts.slice(1).map((s) => s.contentRange)).toEqual([
      'bytes 0-2097151/5242880',
      'bytes 1048576-3145727/5242880',
      'bytes 3145728-5242879/5242880',
    ]);
    expect(puts.slice(1).every((s) => s.via === 'relay' && s.bytes <= LIMIT)).toBe(true);
  });
});
