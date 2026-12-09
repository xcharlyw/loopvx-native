import { MAX_INSPIRATION, POST, SYSTEM, bestRhymed, buildUserText, parseIdeas, parsePart, parseStructure, systemFor } from '../api/lyrics';
import { lyricLines } from '../src/lib/songParts';

describe('lyrics prompt', () => {
  it('asks for the language, the theme, the count and what to avoid', () => {
    const t = buildUserText({ theme: 'Hitze, Nacht', language: 'de', count: 3, lines: 4, gender: 'female', style: 'rap', genre: 'hard-techno', avoid: ['DARK DESIRE', 'NO SLEEP'] });
    expect(t).toContain('3 new hook ideas');
    expect(t).toContain('exactly 4 lines');
    expect(t).toContain('in German');
    expect(t).toContain('Hitze, Nacht');
    expect(t).toContain('rhythmic rap');
    expect(t).toContain('Genre: hard techno');
    expect(t).not.toMatch(/BPM/);
    expect(t).toContain('DARK DESIRE, NO SLEEP');
    expect(SYSTEM).toContain('stylePrompt');
    expect(SYSTEM).toContain('DARK DESIRE');
  });

  it('allows 8 and 16 lines, not more', () => {
    expect(buildUserText({ lines: 16 })).toContain('exactly 16 lines');
    expect(buildUserText({ lines: 99 })).toContain('exactly 16 lines');
    expect(buildUserText({ lines: 8 })).toContain('exactly 8 lines');
  });

  it('adds song texts as style inspiration but forbids copying them', () => {
    const t = buildUserText({ inspiration: ['Kein Entkommen, keine Wahl', '  ', 'zwei'] });
    expect(t).toContain('STYLE INSPIRATION');
    expect(t).toContain('Kein Entkommen, keine Wahl');
    expect(t).toContain('Never copy lines');
    expect(t).toContain('inspiration 2');
    expect(buildUserText({})).not.toContain('INSPIRATION');
  });

  it('sends up to 6 training examples with their rhyme scheme', () => {
    const ex = 'Im Kopf nur Gewalt\nIm Blick kein Halt\nDie Luft so kalt\nUnd dann Dunkelheit';
    const t = buildUserText({ inspiration: Array.from({ length: 9 }, () => ex) });
    expect(MAX_INSPIRATION).toBe(6);
    expect(t).toContain('inspiration 6 (rhyme scheme AAAB)');
    expect(t).not.toContain('inspiration 7');
    expect(t).toContain('same kind of end rhymes');
  });

  it('demands end rhymes in blocks of 4 with a German example', () => {
    expect(SYSTEM).toContain('EVERY line ends on a rhyme');
    expect(SYSTEM).toContain('AAAB');
    expect(SYSTEM).toContain('BLITZLICHT');
    expect(systemFor(true)).not.toContain('@@');
  });

  it('works without any input', () => {
    expect(buildUserText({})).toContain('surprise');
    expect(buildUserText({ count: 99 })).toContain('8 new hook ideas');
  });
});

describe('style prompt scope', () => {
  it('describes the whole track normally and only the voice when only the vocal is generated', () => {
    expect(systemFor(false)).toContain('bass and kick');
    expect(systemFor(true)).toContain('ONLY the voice');
    expect(systemFor(true)).not.toContain('bass and kick');
    expect(systemFor(true)).not.toContain('@@');
    expect(systemFor(false)).toContain('Never put a BPM');
    expect(SYSTEM).toBe(systemFor(false));
  });
});

describe('parseIdeas', () => {
  const good = { title: ' NO SLEEP ', genre: 'Peak-Time', lines: ['a', ' b ', '', 'c', 'd', 'e'], stylePrompt: '138 BPM, techno' };

  it('keeps well-formed ideas and trims them to the line count', () => {
    const out = parseIdeas({ ideas: [good, { title: 'x' }, { ...good, lines: ['only one'] }, { ...good, stylePrompt: '' }] }, 4);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: 'NO SLEEP', lines: ['a', 'b', 'c', 'd'] });
  });

  it('keeps up to 16 lines when asked for them', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    expect(parseIdeas({ ideas: [{ ...good, lines }] }, 16)[0].lines).toHaveLength(16);
    expect(parseIdeas({ ideas: [{ ...good, lines }] }, 8)[0].lines).toHaveLength(8);
  });

  it('marks the rhyme scheme and keeps the best-rhymed ideas first', () => {
    const idea = (title: string, lines: string[]) => ({ title, genre: '', lines, stylePrompt: 'x' });
    const flat = idea('FLAT', ['Ich gehe heim', 'Der Kick ist hart', 'Wir sind wach', 'Hände hoch']);
    const aabb = idea('AABB', ['Die Boxen schallern', 'wir gehen ballern', 'erst mal sacken', 'alle am Hakken']);
    const aaab = idea('AAAB', ['Im Kopf nur Gewalt', 'Im Blick kein Halt', 'Die Luft so kalt', 'Und dann Dunkelheit']);
    expect(parseIdeas({ ideas: [aabb] })[0].rhyme).toBe('AABB');
    expect(bestRhymed([flat, aaab, aabb], 2).map((i) => i.title)).toEqual(['AABB', 'AAAB']);
    // too few rhyming ideas: the rest fill up, best first
    expect(bestRhymed([flat, aabb], 2).map((i) => i.title)).toEqual(['AABB', 'FLAT']);
  });

  it('returns nothing for garbage', () => {
    expect(parseIdeas(null)).toEqual([]);
    expect(parseIdeas({ ideas: 'x' })).toEqual([]);
  });
});

describe('POST /api/lyrics', () => {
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
    process.env.ALLOWED_EMAILS = 'karl@example.com,k@x.com';
    const calls: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email: 'karl@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' }));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: answer }] } }] }));
    }) as unknown as typeof fetch;
    return calls;
  }

  it('returns checked ideas', async () => {
    const calls = setup(JSON.stringify({ ideas: [{ title: 'ZARA', genre: 'Rave', lines: ['one', 'two', 'three', 'four'], stylePrompt: '140 BPM' }] }));
    const res = await POST(request({ theme: 'x', language: 'en' }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ideas: unknown[] };
    expect(body.ideas).toHaveLength(1);
    const gemini = calls.find((c) => c.url.includes('generateContent'))!;
    expect((gemini.init!.headers as Record<string, string>)['x-goog-api-key']).toBe('g-key');
    // asks for half as many again, to keep the best-rhymed 4
    expect(String(gemini.init!.body)).toContain('Write 6 new hook ideas');
  });

  it('keeps all 16 lines of a 16-line idea (it used to cut them at 8)', async () => {
    const sixteen = Array.from({ length: 16 }, (_, i) => `line ${i + 1}`);
    setup(JSON.stringify({ ideas: [{ title: 'LONG', genre: 'Rave', lines: sixteen, stylePrompt: 'x' }] }));
    const body = (await (await POST(request({ lines: 16 }))).json()) as { ideas: { lines: string[] }[] };
    expect(body.ideas[0].lines).toHaveLength(16);
  });

  it('reports a useless answer', async () => {
    setup('not json');
    expect((await POST(request({}))).status).toBe(502);
  });

  it('needs the Gemini key', async () => {
    setup('{}');
    delete process.env.GEMINI_API_KEY;
    expect((await POST(request({}))).status).toBe(500);
  });
});

const SONG_LINES = ['[Strophe]', 'Blitzlicht auf der nassen Haut,', 'Der Kick ist hart, die Halle laut,', 'Ich verlier mich in der Nacht,', 'Bis die Stadt den Morgen schluckt.', '[Hook]', 'Wir bleiben laut,', 'Wir bleiben wach,', 'Die Nacht ist laut,', 'Und keiner geht nach Haus.', '[Break]', 'Nur der Kick,', 'Nur der Raum,', 'Halt die Luft,', 'Dann der Knall.'];

describe('Songaufbau', () => {
  it('asks for [Strophe], [Hook] and [Break] instead of loose hooks', () => {
    const t = buildUserText({ structure: true, language: 'de', lines: 8, count: 2, theme: 'Nacht', gender: 'female', style: 'rap' });
    expect(t).toContain('2 complete songs');
    expect(t).toContain('[Strophe]');
    expect(t).toContain('[Hook]');
    expect(t).toContain('[Break]');
    expect(t).toContain('exactly 8 lines');
    expect(t).toContain('in German');
    expect(t).toContain('Nacht');
    expect(t).not.toContain('new hook ideas');
    expect(systemFor(false, 'structure')).toContain('[Strophe]');
    expect(systemFor(true, 'structure')).toContain('ONLY the voice');
    expect(systemFor(true, 'structure')).not.toContain('@@');
    expect(systemFor(false)).toBe(SYSTEM);
    expect(SYSTEM).not.toContain('[Strophe]');
  });

  it('asks to redo or extend one part and not the whole song', () => {
    const again = buildUserText({ part: 'Hook', lines: 4, count: 1, language: 'de', partLines: ['Wir bleiben laut', 'Wir bleiben wach'] });
    expect(again).toContain('new versions of a [Hook]');
    expect(again).toContain('exactly 4 lines');
    expect(again).toContain('Wir bleiben laut');
    expect(again).toContain('No marker line');
    const more = buildUserText({ part: 'Strophe', extend: true, lines: 4, partLines: ['[Strophe]', 'eine Zeile', 'zweite Zeile'] });
    expect(more).toContain('continuations of a [Strophe]');
    expect(more).toContain('CONTINUE');
    expect(more).toContain('eine Zeile');
    expect(more).not.toContain('[Strophe]\neine');
  });

  it('keeps a song with all three parts and drops a loose hook', () => {
    const songs = parseStructure({
      ideas: [
        { title: 'BLITZLICHT', genre: 'Rave', lines: SONG_LINES, stylePrompt: 'dry vocal' },
        { title: 'NUR HOOK', genre: 'Rave', lines: ['one', 'two', 'three', 'four'], stylePrompt: 'x' },
        { title: 'OHNE BREAK', genre: 'Rave', lines: ['[Strophe]', 'a', 'b', 'c', 'd', '[Hook]', 'e', 'f', 'g', 'h'], stylePrompt: 'x' },
      ],
    });
    expect(songs).toHaveLength(1);
    expect(songs[0].title).toBe('BLITZLICHT');
    expect(songs[0].lines[0]).toBe('[Strophe]');
    expect(songs[0].lines).toContain('[Hook]');
    expect(songs[0].lines).toContain('[Break]');
    expect(songs[0].stylePrompt).toBe('dry vocal');
    expect(parseStructure(null)).toEqual([]);
  });

  it('ranks songs by the lyric lines, not by the marker lines', () => {
    const idea = (title: string, lines: string[]) => ({ title, genre: '', lines, stylePrompt: 'x' });
    const rhymed = idea('REIM', ['[Strophe]', 'Die Boxen schallern', 'wir gehen ballern', 'erst mal sacken', 'alle am Hakken', '[Hook]', 'a', 'b', 'c', 'd', '[Break]', 'e', 'f', 'g', 'h']);
    const flat = idea('FLACH', ['[Strophe]', 'Ich gehe heim', 'Der Kick ist hart', 'Wir sind wach', 'Hände hoch', '[Hook]', 'a', 'b', 'c', 'd', '[Break]', 'e', 'f', 'g', 'h']);
    expect(bestRhymed([flat, rhymed], 1, (song) => lyricLines(song.lines)).map((i) => i.title)).toEqual(['REIM']);
  });

  it('returns only the new lines of one part', () => {
    const parts = parsePart({ ideas: [{ title: 'H', genre: '', lines: ['[Hook]', 'neu eins', 'neu zwei', 'neu drei', 'neu vier', 'zu viel'], stylePrompt: 'x' }] }, 4);
    expect(parts[0].lines).toEqual(['neu eins', 'neu zwei', 'neu drei', 'neu vier']);
    expect(parsePart({ ideas: [{ title: 'H', genre: '', lines: ['nur eine'], stylePrompt: 'x' }] })).toEqual([]);
  });
});

describe('POST /api/lyrics Songaufbau', () => {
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

  it('returns a song with part markers and asks for the structure', async () => {
    const calls = setup(JSON.stringify({ ideas: [{ title: 'BLITZLICHT', genre: 'Rave', lines: SONG_LINES, stylePrompt: 'dry vocal' }] }));
    const res = await POST(request({ structure: true, language: 'de', lines: 4, count: 1 }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ideas: { lines: string[] }[] };
    expect(body.ideas[0].lines).toContain('[Strophe]');
    expect(body.ideas[0].lines).toContain('[Break]');
    const sent = String(calls.find((c) => c.url.includes('generateContent'))!.init!.body);
    expect(sent).toContain('[Strophe]');
    expect(sent).toContain('complete songs');
    expect(sent).not.toContain('new hook ideas');
  });

  it('redoes one part without the marker', async () => {
    const calls = setup(JSON.stringify({ ideas: [{ title: 'H', genre: '', lines: ['[Hook]', 'neu eins', 'neu zwei'], stylePrompt: 'x' }] }));
    const res = await POST(request({ part: 'Hook', extend: true, lines: 4, partLines: ['alt eins', 'alt zwei'] }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ideas: { lines: string[] }[] };
    expect(body.ideas[0].lines).toEqual(['neu eins', 'neu zwei']);
    const sent = String(calls.find((c) => c.url.includes('generateContent'))!.init!.body);
    expect(sent).toContain('continuations of a [Hook]');
    expect(sent).toContain('alt eins');
  });
});
