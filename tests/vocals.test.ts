import { zipSync } from 'fflate';
import { MAX_SPEAK_CHARS, POST, buildPlan, buildPrompt, lengthMs, speakableText, speechSeed, speechSettings, traitsText, withPauses } from '../api/vocals';

describe('vocal request building', () => {
  it('puts tempo, key and lyrics into the prompt', () => {
    const p = buildPrompt({ prompt: 'dark female vocal', bpm: 155, key: 'E minor', lyrics: 'hold me tonight', vocalsOnly: true });
    expect(p).toContain('dark female vocal');
    expect(p).toContain('155 BPM');
    expect(p).toContain('E minor');
    expect(p).toContain('"hold me tonight"');
    expect(p).toContain('upfront lead vocal');
  });

  it('sings the lyric lines and not the song-part markers', () => {
    const p = buildPrompt({ prompt: 'dark vocal', lyrics: '[Strophe]\nhold me tonight\n\n[Hook]\nstay', vocalsOnly: false });
    expect(p).toContain('"hold me tonight\n\nstay"');
    expect(p).not.toContain('[Strophe]');
    expect(p).not.toContain('[Hook]');
  });

  it('sends the typed lyrics verbatim in a composition plan (issue #166)', () => {
    const plan = buildPlan({ prompt: 'dark vocal', bpm: 150, bars: 16, lyrics: '[Strophe]\nhold me tonight\nstay close\n\n[Hook]\nnever let go' });
    expect(plan?.sections.map((s) => s.lines)).toEqual([['hold me tonight', 'stay close'], ['never let go']]);
    expect(plan?.sections.reduce((n, s) => n + s.duration_ms, 0)).toBe(lengthMs(16, 150));
    expect(plan?.positive_global_styles).toContain('dark vocal');
    expect(buildPlan({ prompt: 'dark vocal' })).toBeNull();
  });

  it('merges parts when the clip is too short for one section each', () => {
    const plan = buildPlan({ bars: 1, bpm: 160, lyrics: 'a\n\nb\n\nc' });
    expect(plan?.sections).toHaveLength(1);
    expect(plan?.sections[0].lines).toEqual(['a', 'b', 'c']);
  });

  it('converts bars to milliseconds within API limits', () => {
    expect(lengthMs(8, 160)).toBe(12_000);
    expect(lengthMs(1, 160)).toBe(3_000);
    expect(lengthMs(10_000, 60)).toBe(600_000);
  });
});


describe('POST /api/vocals', () => {
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };
  afterEach(() => {
    globalThis.fetch = realFetch;
    process.env = { ...realEnv };
  });

  const request = (body: unknown, token = 'tok') =>
    new Request('http://x/api/vocals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  function setup(allowed = 'karl@example.com') {
    process.env.ELEVENLABS_API_KEY = 'el-key';
    process.env.SUPABASE_URL = 'https://sb.example';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = allowed;
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email: 'karl@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' }));
      if (url.endsWith('/v1/music')) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg', 'song-id': 's1' } });
      if (url.endsWith('/v1/music/stem-separation')) {
        const zip = zipSync({ 'instrumental.mp3': new Uint8Array([9]), 'vocals.mp3': new Uint8Array([7, 7]) });
        return new Response(zip, { headers: { 'content-type': 'application/zip' } });
      }
      if (url.includes('/v1/text-to-speech/')) return new Response(new Uint8Array([4, 4]), { headers: { 'content-type': 'audio/mpeg' } });
      if (url.includes('/v1/speech-to-speech/')) return new Response(new Uint8Array([5, 5, 5]), { headers: { 'content-type': 'audio/mpeg' } });
      return new Response('not found', { status: 404 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return calls;
  }

  it('rejects users that are not on the allow list', async () => {
    setup('someone@else.com');
    const res = await POST(request({ prompt: 'x' }));
    expect(res.status).toBe(403);
  });

  it('generates a song and returns only the vocal stem', async () => {
    const calls = setup('karl@example.com');
    const res = await POST(request({ prompt: 'dark vocal', lyrics: 'hold me', bpm: 160, key: 'E minor', bars: 8, vocalsOnly: true }));
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([7, 7]));
    const music = calls.find((c) => c.url.endsWith('/v1/music'))!;
    expect((music.init!.headers as Record<string, string>)['xi-api-key']).toBe('el-key');
    const body = JSON.parse(music.init!.body as string);
    // typed lyrics go in a composition plan (verbatim), not into a free prompt
    expect(body.prompt).toBeUndefined();
    expect(body.composition_plan.sections[0].lines).toEqual(['hold me']);
    expect(body.composition_plan.sections[0].duration_ms).toBe(12_000);
    expect(body.model_id).toBe('music_v2_5');
  });

  it('returns the full song when vocalsOnly is off', async () => {
    const calls = setup();
    const res = await POST(request({ prompt: 'x', vocalsOnly: false }));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(calls.some((c) => c.url.includes('stem-separation'))).toBe(false);
  });

  it('converts the separated vocal to a cloned voice', async () => {
    const calls = setup();
    const res = await POST(request({ prompt: 'x', voiceId: 'voice_abc123' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-voice-id')).toBe('voice_abc123');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([5, 5, 5]));
    expect(calls.some((c) => c.url.endsWith('/v1/music/stem-separation'))).toBe(true);
    const sts = calls.find((c) => c.url.endsWith('/v1/speech-to-speech/voice_abc123'))!;
    expect((sts.init!.body as FormData).get('model_id')).toBe('eleven_multilingual_sts_v2');
  });

  it('rejects a malformed voice id', async () => {
    setup();
    expect((await POST(request({ prompt: 'x', voiceId: '../x' }))).status).toBe(400);
  });

  it('speaks the text in a cloned voice instead of generating a song', async () => {
    const calls = setup();
    const res = await POST(request({ speak: true, voiceId: 'voice_abc123', lyrics: 'Hallo Welt', style: 'rap', speed: 1.15 }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-voice-id')).toBe('voice_abc123');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([4, 4]));
    expect(calls.some((c) => c.url.endsWith('/v1/music'))).toBe(false);
    const tts = calls.find((c) => c.url.includes('/v1/text-to-speech/voice_abc123'))!;
    const body = JSON.parse(tts.init!.body as string);
    expect(body.text).toBe('Hallo Welt');
    expect(body.voice_settings.speed).toBe(1.15);
  });

  it('passes a fixed take (seed) on to the voice and ignores a bad one', async () => {
    const calls = setup();
    await POST(request({ speak: true, voiceId: 'voice_abc123', lyrics: 'Hallo', seed: 4242 }));
    expect(JSON.parse(calls.find((c) => c.url.includes('/text-to-speech/'))!.init!.body as string).seed).toBe(4242);
    expect(speechSeed({ seed: 1.5 })).toBeUndefined();
    expect(speechSeed({ seed: -1 })).toBeUndefined();
    expect(speechSeed({})).toBeUndefined();
  });

  it('refuses a text that is too long instead of cutting it', async () => {
    const calls = setup();
    const res = await POST(request({ speak: true, voiceId: 'voice_abc123', lyrics: 'a'.repeat(MAX_SPEAK_CHARS + 1) }));
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('zu lang');
    expect(calls.some((c) => c.url.includes('/text-to-speech/'))).toBe(false);
  });

  it('needs a text to speak', async () => {
    setup();
    expect((await POST(request({ speak: true, voiceId: 'voice_abc123' }))).status).toBe(400);
  });
});

describe('vocal traits', () => {
  it('describes gender, delivery and language for the music prompt', () => {
    const t = traitsText({ gender: 'male', style: 'rap', language: 'de' });
    expect(t).toContain('Male vocalist');
    expect(t).toContain('rap');
    expect(t).toContain('German');
    expect(buildPrompt({ prompt: 'hook', gender: 'female', style: 'sing', language: 'es' })).toContain('Spanish');
    expect(traitsText({})).toBe('');
    expect(traitsText({ genre: 'melodic-techno' })).toContain('melodic techno');
  });

  it('turns the knobs into speech settings within range', () => {
    expect(speechSettings({ speed: 5, stability: -1 })).toMatchObject({ speed: 1.2, stability: 0 });
    expect(speechSettings({ style: 'rap' }).speed).toBeGreaterThan(1);
    expect(speechSettings({}).speed).toBe(1);
    // plain speech keeps the cloned voice close: no style exaggeration, high similarity unless the knob says otherwise
    expect(speechSettings({})).toMatchObject({ style: 0, similarity_boost: 0.9 });
    expect(speechSettings({ similarity: 0.5 }).similarity_boost).toBe(0.5);
  });
});

describe('speakableText', () => {
  it('spells the English music word "bass" so a German-sounding clone says it right', () => {
    expect(speakableText('Bassline makes me lose control', 'en')).toBe('Baseline makes me lose control');
    expect(speakableText('feel the bass, sub bass and the basslines', 'en')).toBe('feel the base, sub base and the baselines');
    expect(speakableText('Bassy and bass-heavy', 'en')).toBe('Basey and base-heavy');
  });
  it('leaves other languages and other words alone', () => {
    expect(speakableText('Bassline', 'de')).toBe('Bassline');
    expect(speakableText('Bassline')).toBe('Bassline');
    expect(speakableText('The embassy is a classic', 'en')).toBe('The embassy is a classic');
  });
});

describe('withPauses', () => {
  it('puts a break after every line, not after the last', () => {
    expect(withPauses('one\ntwo\nthree', 0.8)).toBe('one <break time="0.8s" /> two <break time="0.8s" /> three');
  });
  it('doubles the pause after a blank line (capped at 3 seconds)', () => {
    expect(withPauses('a\n\nb', 1)).toBe('a <break time="2.0s" /> b');
    expect(withPauses('a\n\nb', 2.5)).toBe('a <break time="3.0s" /> b');
  });
  it('leaves the text alone without a pause', () => {
    expect(withPauses('one\ntwo', 0)).toBe('one\ntwo');
    expect(withPauses('one\ntwo', undefined)).toBe('one\ntwo');
  });
  it('stops adding tags before the request gets too long', () => {
    const text = Array.from({ length: 800 }, () => 'ab').join('\n');
    expect(text.length).toBeLessThanOrEqual(MAX_SPEAK_CHARS);
    const out = withPauses(text, 1);
    expect(out.length).toBeLessThanOrEqual(9000);
    expect(out).toContain('<break');
    expect(out.replace(/ <break[^>]*\/> /g, '').replace(/ /g, '')).toBe('ab'.repeat(800));
  });
});

describe('withPauses without line breaks', () => {
  it('rests after every sentence', () => {
    expect(withPauses('One two. Three four! Five?', 1)).toBe('One two. <break time="1.0s" /> Three four! <break time="1.0s" /> Five?');
  });
});
