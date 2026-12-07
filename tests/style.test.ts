import { POST, userHint } from '../api/style';
import { buildUserText as arrangeText } from '../api/arrange';
import { buildUserText as lyricsText } from '../api/lyrics';

describe('userHint', () => {
  it('names the file, tempo and key the app knows', () => {
    expect(userHint('PSP Schranz "Tool"', '155', 'F minor')).toBe('Describe the style of this track excerpt. File name: "PSP Schranz  Tool". The app measured about 155 BPM. Key from the file name: F minor.');
    expect(userHint(null, null, null)).toBe('Describe the style of this track excerpt.');
  });
});

describe('learned style in the prompts', () => {
  it('goes into the arrangement request and the lyric request', () => {
    expect(arrangeText({ prompt: 'x', style: 'LEARNED STYLE: schranz' })).toContain('LEARNED STYLE: schranz');
    expect(arrangeText({ prompt: 'x' })).not.toContain('LEARNED');
    expect(lyricsText({ learned: 'LEARNED VOCAL STYLE: chant' })).toContain('LEARNED VOCAL STYLE: chant');
  });
});

describe('POST /api/style', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
  });
  function setup(answer: string) {
    process.env.GEMINI_API_KEY = 'g';
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'karl@example.com,k@x.com';
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email: 'k@x.com', email_confirmed_at: '2026-01-01T00:00:00Z' }));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: answer }] } }] }));
    }) as unknown as typeof fetch;
    return calls;
  }
  const upload = () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(100)], { type: 'audio/wav' }), 'a.wav');
    form.append('name', 'Tune');
    form.append('bpm', '156');
    return new Request('http://x/api/style', { method: 'POST', headers: { Authorization: 'Bearer tok' }, body: form });
  };

  it('sends the excerpt with the hint and returns the analysis', async () => {
    const calls = setup('```json\n{"genre":"schranz","summary":"Hart."}\n```');
    const res = await POST(upload());
    expect(res.status).toBe(200);
    expect((await res.json()).analysis).toEqual({ genre: 'schranz', summary: 'Hart.' });
    const sent = JSON.parse(String(calls.find((c) => c.url.includes('generateContent'))!.init!.body));
    expect(sent.contents[0].parts[0].inlineData.mimeType).toBe('audio/wav');
    expect(sent.contents[0].parts[1].text).toContain('156 BPM');
  });

  it('refuses an empty upload and a non-JSON answer', async () => {
    setup('no idea');
    const form = new FormData();
    expect((await POST(new Request('http://x/api/style', { method: 'POST', headers: { Authorization: 'Bearer tok' }, body: form }))).status).toBe(400);
    expect((await POST(upload())).status).toBe(502);
  });
});
