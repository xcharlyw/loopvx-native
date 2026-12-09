import { ABUSE_IMPROVE_LINE, ABUSE_IMPROVE_LINES } from '../src/lib/improveText';
import { IMPROVE, POST, buildImproveText, parseVersions } from '../api/lyrics';

const KARL = 'Wenn wir Nachts durch die Straße ziehen,\nWir tanzen tief im Bauch von Wien,\nWir wollen keine Sonne sehen,\nUnd niemals mehr nach Hause gehen.';

describe('improve prompt (issue #122)', () => {
  it('sends the text, keeps its language and asks for 3 versions', () => {
    const t = buildImproveText({ improve: KARL, language: 'de', genre: 'hard-techno', style: 'rap' });
    expect(t).toContain('3 versions');
    expect(t).toContain('German');
    expect(t).toContain('hard techno');
    expect(t).toContain('rhythmic rap');
    expect(t).toContain('(4 lines)');
    expect(t).toContain('Bauch von Wien');
  });
  it('without a language keeps the language of the text', () => {
    expect(buildImproveText({ improve: 'a\nb' })).toContain('Keep the language');
  });
  it('adds the training texts without asking to copy them', () => {
    const t = buildImproveText({ improve: 'a\nb', inspiration: ['Feuer in der Nacht\nKick der kracht'] });
    expect(t).toContain('example 1');
    expect(t).toContain('never copy');
  });
  it('does not cut a long song down to 3000 characters', () => {
    const song = `${'a'.repeat(2990)}\nENDE DES LIEDES`;
    expect(song.length).toBeGreaterThan(3000);
    const t = buildImproveText({ improve: song });
    expect(t).toContain('ENDE DES LIEDES');
    expect(t).toContain(`(${song.split('\n').length} lines)`);
  });
  it('the system prompt keeps meaning and shape and puts end rhymes first', () => {
    expect(IMPROVE).toContain('Keep the meaning');
    expect(IMPROVE).toContain('same number of lines');
    expect(IMPROVE).toContain('End rhymes first');
    expect(IMPROVE).toContain('German');
  });
});

describe('parseVersions', () => {
  it('keeps blank lines inside, trims them at the ends, reads the rhyme and sorts the best rhyming first', () => {
    const v = parseVersions({
      versions: [
        { lines: ['Licht', 'Nacht', 'Haus', 'Wien'], note: 'schwach' },
        { lines: ['', 'Wir ziehen durch die Nacht,', 'bis der Morgen lacht,', '', 'keine Sonne sehen,', 'nie nach Hause gehen.', ''], note: 'Reime auf -acht und -ehen' },
      ],
    });
    expect(v).toHaveLength(2);
    expect(v[0].note).toBe('Reime auf -acht und -ehen');
    expect(v[0].lines[0]).toBe('Wir ziehen durch die Nacht,');
    expect(v[0].lines[2]).toBe('');
    expect(v[0].lines).toHaveLength(5);
    expect(v[0].rhyme).toBe('AABB');
  });
  it('drops broken versions, the unchanged original and keeps at most 3', () => {
    const v = parseVersions(
      {
        versions: [
          { lines: ['nur eine'] },
          { lines: 'x' },
          { lines: KARL.split('\n') },
          { lines: ['a1', 'b1'] },
          { lines: ['a2', 'b2'] },
          { lines: ['a3', 'b3'] },
          { lines: ['a4', 'b4'] },
        ],
      },
      KARL,
    );
    expect(v).toHaveLength(3);
    expect(v.every((x) => x.note === '')).toBe(true);
  });
  it('an answer without versions gives none', () => {
    expect(parseVersions({ ideas: [] })).toEqual([]);
    expect(parseVersions(null)).toEqual([]);
  });
  it('keeps a long version whole instead of cutting it to 64 lines or 160 characters', () => {
    const lines = Array.from({ length: 70 }, (_, i) => (i === 69 ? 'ENDE' : `z${i} ${'w'.repeat(180)}`));
    const kept = parseVersions({ versions: [{ lines, note: 'lang' }] });
    expect(kept).toHaveLength(1);
    expect(kept[0].lines).toHaveLength(70);
    expect(kept[0].lines[0].length).toBeGreaterThan(160);
    expect(kept[0].lines[69]).toBe('ENDE');
    expect(parseVersions({ versions: [{ lines: Array.from({ length: ABUSE_IMPROVE_LINES + 1 }, (_, i) => `z${i}`), note: 'x' }] })).toEqual([]);
    expect(parseVersions({ versions: [{ lines: ['eine', 'b'.repeat(ABUSE_IMPROVE_LINE + 1)], note: 'x' }] })).toEqual([]);
  });
});

describe('POST /api/lyrics improve mode', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
  });
  const request = (body: unknown) => new Request('http://x/api/lyrics', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  function setup(answer: string) {
    process.env.GEMINI_API_KEY = 'g-key';
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'karl@example.com';
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email: 'karl@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' }));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: answer }] } }] }));
    }) as unknown as typeof fetch;
    return calls;
  }

  it('answers with versions and uses the improve prompt', async () => {
    const calls = setup(JSON.stringify({ versions: [{ lines: ['Wir ziehen durch die Nacht,', 'bis der Morgen lacht,', 'keine Sonne sehen,', 'nie nach Hause gehen.'], note: 'kürzer' }] }));
    const res = await POST(request({ improve: KARL, language: 'de' }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { versions: { lines: string[]; rhyme: string }[] };
    expect(body.versions).toHaveLength(1);
    expect(body.versions[0].rhyme).toBe('AABB');
    const sent = String(calls.find((c) => c.url.includes('generateContent'))!.init!.body);
    expect(sent).toContain('lyric editor');
    expect(sent).toContain('Bauch von Wien');
  });
  it('refuses an empty text and reports a useless answer', async () => {
    setup('{}');
    expect((await POST(request({ improve: '   ' }))).status).toBe(400);
    setup('not json');
    expect((await POST(request({ improve: KARL }))).status).toBe(502);
  });
  it('asks who is signed in before it refuses a long text', async () => {
    process.env.GEMINI_API_KEY = 'g-key';
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'karl@example.com';
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const res = await POST(new Request('http://x/api/lyrics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ improve: 'x'.repeat(4000) }) }));
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('Bitte zuerst anmelden');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('refuses a too-long text in German and does not call Gemini or return the key', async () => {
    const calls = setup('{}');
    const res = await POST(request({ improve: `${'a'.repeat(2990)}\nENDE DES LIEDES` }));
    expect(res.status).toBe(400);
    const msg = await res.text();
    expect(msg).toMatch(/Text zu lang/);
    expect(msg).toMatch(/Ende würde beim Verbessern verloren gehen/);
    expect(msg).not.toContain('g-key');
    expect(msg).not.toContain('ENDE DES LIEDES');
    expect(calls.some((c) => String(c.url).includes('generateContent'))).toBe(false);
    expect(calls.some((c) => String(c.url).endsWith('/auth/v1/user'))).toBe(true);
    const lines = Array.from({ length: 65 }, (_, i) => `Zeile ${i + 1}`).join('\n');
    const resLines = await POST(request({ improve: lines }));
    expect(resLines.status).toBe(400);
    expect(await resLines.text()).toMatch(/65 Zeilen \(höchstens 64\)/);
    expect(calls.some((c) => String(c.url).includes('generateContent'))).toBe(false);
  });
});
