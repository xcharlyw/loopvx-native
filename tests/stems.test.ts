import { zipSync } from 'fflate';
import { outputFiles } from '../api/_lib/replicate';
import { DEMUCS_DEFAULT, GET, POST, stemLabel } from '../api/stems';

describe('stem labels', () => {
  it('names the six ElevenLabs stems in German', () => {
    expect(['vocals.mp3', 'drums.mp3', 'bass.mp3', 'piano.mp3', 'guitar.mp3', 'other.mp3'].map(stemLabel)).toEqual(['Vocal', 'Drums', 'Bass', 'Keys', 'Gitarre', 'Synth + FX']);
    expect(stemLabel('stems/song_Vocals.wav')).toBe('Vocal');
  });
});

describe('POST /api/stems', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
  });
  const request = (body: unknown) => new Request('http://x/api/stems', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  const ok = { fileId: 'tuneFileId123', folderId: 'folderId12345', name: 'My Tune 155 BPM', accessToken: 'drive-tok' };

  function setup() {
    process.env.ELEVENLABS_API_KEY = 'el-key';
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'karl@example.com,k@x.com';
    const calls: { url: string; init?: RequestInit }[] = [];
    let n = 0;
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email: 'karl@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' }));
      if (url.includes('/drive/v3/files/tuneFileId123?alt=media')) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'audio/wav' } });
      if (url.endsWith('/v1/music/stem-separation')) return new Response(zipSync({ 'drums.mp3': new Uint8Array([1]), 'vocals.mp3': new Uint8Array([2, 2]), 'other.mp3': new Uint8Array([3]) }));
      if (url.includes('uploadType=resumable')) return new Response('', { headers: { location: `https://upload.example/session/${++n}` } });
      if (url.startsWith('https://upload.example/session/')) return new Response(JSON.stringify({ id: `stem${url.split('/').pop()}`, name: JSON.parse(String(calls.filter((c) => c.url.includes('uploadType=resumable'))[Number(url.split('/').pop()) - 1].init!.body)).name }));
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;
    return calls;
  }

  it('reads the tune from Drive, separates it and writes each stem into the tune folder', async () => {
    const calls = setup();
    const res = await POST(request(ok));
    expect(res.status).toBe(200);
    const { stems } = (await res.json()) as { stems: { name: string; stem: string; id: string }[] };
    expect(stems.map((x) => x.stem).sort()).toEqual(['Drums', 'Synth + FX', 'Vocal']);
    expect(stems.find((x) => x.stem === 'Drums')!.name).toBe('My Tune 155 BPM - Drums.mp3');
    const dl = calls.find((c) => c.url.includes('alt=media'))!;
    expect((dl.init!.headers as Record<string, string>).Authorization).toBe('Bearer drive-tok');
    const sep = calls.find((c) => c.url.endsWith('/stem-separation'))!;
    expect((sep.init!.body as FormData).get('stem_variation_id')).toBe('six_stems_v1');
    const meta = JSON.parse(String(calls.find((c) => c.url.includes('uploadType=resumable'))!.init!.body));
    expect(meta.parents).toEqual(['folderId12345']);
  });

  it('refuses bad ids and missing tokens', async () => {
    setup();
    expect((await POST(request({ ...ok, fileId: '../x' }))).status).toBe(400);
    expect((await POST(request({ ...ok, accessToken: '' }))).status).toBe(400);
  });

  it('passes an ElevenLabs error on', async () => {
    setup();
    const base = globalThis.fetch;
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => (url.endsWith('/stem-separation') ? new Response('quota exceeded', { status: 402 }) : base(url, init))) as unknown as typeof fetch;
    const res = await POST(request(ok));
    expect(res.status).toBe(402);
    expect(await res.text()).toContain('quota exceeded');
  });

  describe('with Demucs on Replicate', () => {
    function replicate(statuses: string[], output: unknown = { drums: 'https://replicate.delivery/x/drums.mp3', vocals: 'https://replicate.delivery/x/vocals.mp3', piano: null, other: 'https://replicate.delivery/x/other.mp3' }) {
      const calls = setup();
      delete process.env.ELEVENLABS_API_KEY;
      process.env.REPLICATE_API_TOKEN = 'r8-tok';
      process.env.REPLICATE_POLL_MS = '0';
      const base = globalThis.fetch;
      let poll = 0;
      globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
        const pred = (status: string) => new Response(JSON.stringify({ id: 'p1', status, output: status === 'succeeded' ? output : null, error: status === 'failed' ? 'CUDA out of memory' : null, urls: { get: 'https://api.replicate.com/v1/predictions/p1' } }));
        if (url === 'https://api.replicate.com/v1/files') return (calls.push({ url, init }), new Response(JSON.stringify({ urls: { get: 'https://api.replicate.com/v1/files/f1' } })));
        if (url === 'https://api.replicate.com/v1/models/ryan5453/demucs') return (calls.push({ url, init }), new Response(JSON.stringify({ latest_version: { id: 'v123' } })));
        if (url === 'https://api.replicate.com/v1/predictions') return (calls.push({ url, init }), pred(statuses[0]));
        if (url === 'https://api.replicate.com/v1/predictions/p1') return (calls.push({ url, init }), pred(statuses[Math.min(++poll, statuses.length - 1)]));
        if (url.endsWith('/cancel')) return (calls.push({ url, init }), new Response('{}'));
        if (url.startsWith('https://replicate.delivery/')) return (calls.push({ url, init }), new Response(new Uint8Array([7, 7, 7])));
        return base(url, init);
      }) as unknown as typeof fetch;
      return calls;
    }

    it('uploads the tune, runs htdemucs_6s, waits for it and writes the stems into the tune folder', async () => {
      const calls = replicate(['starting', 'processing', 'succeeded']);
      const res = await POST(request(ok));
      expect(res.status).toBe(200);
      const { stems, engine } = (await res.json()) as { stems: { name: string; stem: string }[]; engine: string };
      expect(engine).toBe('demucs');
      expect(stems.map((x) => x.stem).sort()).toEqual(['Drums', 'Synth + FX', 'Vocal']);
      expect(stems.find((x) => x.stem === 'Vocal')!.name).toBe('My Tune 155 BPM - Vocal.mp3');
      const run = calls.find((c) => c.url === 'https://api.replicate.com/v1/predictions')!;
      expect((run.init!.headers as Record<string, string>).Authorization).toBe('Bearer r8-tok');
      // the pinned version, without asking Replicate for the latest one
      expect(DEMUCS_DEFAULT).toMatch(/^ryan5453\/demucs:[0-9a-f]{64}$/);
      expect(JSON.parse(String(run.init!.body))).toEqual({ version: DEMUCS_DEFAULT.split(':')[1], input: { audio: 'https://api.replicate.com/v1/files/f1', model: 'htdemucs_6s', output_format: 'mp3' } });
      expect(calls.some((c) => c.url.includes('/models/'))).toBe(false);
      expect(calls.some((c) => c.url.includes('elevenlabs'))).toBe(false);
    });

    it('takes a pinned version and extra input from the settings', async () => {
      const calls = replicate(['succeeded']);
      process.env.REPLICATE_DEMUCS_MODEL = 'someone/demucs:abc';
      process.env.REPLICATE_DEMUCS_INPUT = '{"model":"htdemucs_ft","shifts":2}';
      expect((await POST(request(ok))).status).toBe(200);
      expect(calls.some((c) => c.url.includes('/models/'))).toBe(false);
      const body = JSON.parse(String(calls.find((c) => c.url === 'https://api.replicate.com/v1/predictions')!.init!.body));
      expect(body.version).toBe('abc');
      expect(body.input).toMatchObject({ model: 'htdemucs_ft', shifts: 2 });
    });

    it('a failed prediction is a 502 with Replicate\'s error', async () => {
      replicate(['processing', 'failed']);
      const res = await POST(request(ok));
      expect(res.status).toBe(502);
      expect(await res.text()).toContain('CUDA out of memory');
    });

    const ownKey = (body: unknown) => new Request('http://x/api/stems', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', 'x-elevenlabs-key': 'own-key-123456789' }, body: JSON.stringify(body) });

    it('a user not on the list who brings an own ElevenLabs key separates with ElevenLabs on that key (no 403, no Replicate)', async () => {
      const calls = replicate(['succeeded']);
      process.env.ALLOWED_EMAILS = 'someone@else.com';
      const res = await POST(ownKey(ok));
      expect(res.status).toBe(200);
      const { stems, engine } = (await res.json()) as { stems: { stem: string }[]; engine: string };
      expect(engine).toBe('elevenlabs');
      expect(stems.map((x) => x.stem).sort()).toEqual(['Drums', 'Synth + FX', 'Vocal']);
      const sep = calls.find((c) => c.url.endsWith('/stem-separation'))!;
      expect((sep.init!.headers as Record<string, string>)['xi-api-key']).toBe('own-key-123456789');
      expect(calls.some((c) => c.url.includes('replicate.com'))).toBe(false);
    });

    it('a user not on the list without an own key is still refused', async () => {
      const calls = replicate(['succeeded']);
      process.env.ALLOWED_EMAILS = 'someone@else.com';
      const res = await POST(request(ok));
      expect(res.status).toBe(403);
      expect(calls.some((c) => c.url.includes('replicate.com') || c.url.endsWith('/stem-separation'))).toBe(false);
    });

    it('an allowed user runs Demucs even with an own key (no ElevenLabs credits spent)', async () => {
      const calls = replicate(['succeeded']);
      const res = await POST(ownKey(ok));
      expect(res.status).toBe(200);
      expect(((await res.json()) as { engine: string }).engine).toBe('demucs');
      expect(calls.some((c) => c.url.endsWith('/stem-separation'))).toBe(false);
    });

    it('says which engine runs, per caller when signed in', async () => {
      replicate(['succeeded']);
      expect(await (await GET()).json()).toEqual({ engine: 'demucs' });
      process.env.ALLOWED_EMAILS = 'someone@else.com';
      expect(await (await GET(new Request('http://x/api/stems', { headers: { Authorization: 'Bearer tok', 'x-elevenlabs-key': 'own-key-123456789' } }))).json()).toEqual({ engine: 'elevenlabs' });
      delete process.env.REPLICATE_API_TOKEN;
      expect(await (await GET()).json()).toEqual({ engine: 'elevenlabs' });
    });
  });
});

describe('Replicate output files', () => {
  it('reads named outputs and plain lists, skipping empty stems', () => {
    expect(outputFiles({ drums: 'https://r.d/a/drums.wav?x=1', piano: null })).toEqual([{ name: 'drums.wav', url: 'https://r.d/a/drums.wav?x=1' }]);
    expect(outputFiles(['https://r.d/a/bass.mp3', 'nope'])).toEqual([{ name: 'bass.mp3', url: 'https://r.d/a/bass.mp3' }]);
    expect(outputFiles(null)).toEqual([]);
  });
});
