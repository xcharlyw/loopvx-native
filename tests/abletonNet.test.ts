import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

// The Max for Live devices' network side (ableton/src/loopvx-net.js) run against a local stand-in for the app's server,
// with max-api replaced: what Max would show and what goes on to the Live side.
const handlers: Record<string, (...a: unknown[]) => unknown> = {};
const outlets: unknown[][] = [];
jest.mock('max-api', () => ({ addHandler: (n: string, f: (...a: unknown[]) => unknown) => (handlers[n] = f), outlet: (...a: unknown[]) => outlets.push(a), post: () => {} }), { virtual: true });

describe('Ableton devices, network side', () => {
  const KEY = `lvx_${'cd'.repeat(24)}`;
  const seen: { url: string; key: string; body: Record<string, unknown> }[] = [];
  let server: http.Server;
  let home: string;

  beforeAll(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'loopvx-abl-'));
    process.env.LOOPVX_HOME = home;
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        seen.push({ url: req.url ?? '', key: String(req.headers['x-loopvx-plugin'] ?? ''), body });
        if (req.headers['x-loopvx-plugin'] !== KEY) {
          res.writeHead(401);
          return res.end('Plugin-Schlüssel ungültig');
        }
        if (req.url === '/api/lyrics') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          const n = (body.avoid as string[]).length;
          return res.end(JSON.stringify({ ideas: [{ title: `HEAT ${n}`, genre: 'Hard Techno', lines: ['Feel the heat', 'Burn the night'], stylePrompt: 'dark female rave hook' }, { title: `NIGHT ${n}`, genre: 'Hard Techno', lines: ['Into the night', 'Lose control'], stylePrompt: 'cold whisper' }] }));
        }
        if (req.url === '/api/vocals') {
          res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
          return res.end(Buffer.from('ID3fake-mp3'));
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ plan: { scope: 'full', summary: 'Kurzer Club-Aufbau.', sections: [{ type: 'intro', bars: 8 }, { type: 'drop', bars: 16 }, { type: 'outro', bars: 8 }] } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    process.env.LOOPVX_BASE = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../ableton/src/loopvx-net.js');
  });
  afterAll(() => {
    server.close();
    delete process.env.LOOPVX_HOME;
    delete process.env.LOOPVX_BASE;
  });
  const last = (sel: string) => [...outlets].reverse().find((o) => o[0] === sel);
  const until = async (sel: string, since: number) => {
    for (let i = 0; i < 200; i++) {
      const hit = outlets.slice(since).find((o) => o[0] === sel);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`no ${sel}: ${JSON.stringify(outlets.slice(since))}`);
  };

  it('says it is ready and asks for the key first', async () => {
    expect(outlets).toContainEqual(['ready']);
    expect(String(outlets.find((o) => o[0] === 'uiurl')![1])).toMatch(/loopvx-ui\.html$/);
    await handlers.vocal(JSON.stringify({ track: 'Vox', midi: false, tempo: 155, bpb: 4, time: 33 }));
    expect(String(last('status')![1])).toMatch(/Plugin-Schlüssel/);
    handlers.key('text', 'lvx_123');
    expect(String(last('status')![1])).toMatch(/kein LOOPVX-Plugin-Schlüssel/);
    handlers.key('text', KEY);
    expect(JSON.parse(fs.readFileSync(path.join(home, 'Library', 'Application Support', 'LOOPVX', 'ableton.json'), 'utf8')).key).toBe(KEY);
  });

  it('makes a vocal with the key and the set\'s tempo and key, saves it and places it on the bar', async () => {
    handlers.prompt('text', '"dark female rave hook"');
    handlers.lyrics('text', 'Line one / line two');
    handlers.bars(2);
    const since = outlets.length;
    handlers.vocal(JSON.stringify({ track: 'Vox', midi: false, tempo: 155, bpb: 4, time: 33, key: 'F minor' }));
    const place = await until('place', since);
    const call = seen.find((s) => s.url === '/api/vocals')!;
    expect(call.key).toBe(KEY);
    expect(call.body).toMatchObject({ prompt: 'dark female rave hook', lyrics: 'Line one\nline two', bars: 16, bpm: 155, key: 'F minor', vocalsOnly: true });
    expect(place[1]).toBe(32);
    expect(String(place[2])).toMatch(/Music\/LOOPVX\/AI Vocals\/LOOPVX Vocal .* dark female rave hook\.mp3$/);
    expect(fs.readFileSync(String(place[2]), 'utf8')).toBe('ID3fake-mp3');
  });

  it('refuses a MIDI track for vocals', async () => {
    await handlers.vocal(JSON.stringify({ track: 'Lead', midi: true, tempo: 155, bpb: 4, time: 0 }));
    expect(String(last('status')![1])).toMatch(/MIDI-Spur/);
  });

  it('arranges: plan from the server, loops behind the arrangement, locators, then the count from Live', async () => {
    const since = outlets.length;
    handlers.arrprompt('text', 'kurz und hart');
    handlers.arrange(JSON.stringify({ tempo: 155, bpb: 4, key: 'F minor', arrEnd: 40, tracks: [
      { index: 0, name: 'Kick', midi: false, clipBeats: 4, clipName: 'Kick Loop' },
      { index: 1, name: 'Synth', midi: false, clipBeats: 16, clipName: 'Synth Loop' },
      { index: 2, name: 'Group', midi: false, clipBeats: 0, clipName: '' },
    ] }));
    const out = await until('layout', since);
    const call = seen.find((s) => s.url === '/api/arrange')!;
    expect(call.body).toMatchObject({ prompt: 'kurz und hart', bpm: 155, key: 'F minor' });
    expect((call.body.tracks as { role: string; material: string }[])[0]).toEqual({ name: 'Kick', role: 'kickLoop', material: 'own loop "Kick Loop"' });
    const plan = JSON.parse(String(out[1]));
    // arrangement ended at beat 40 = bar 10: the new one starts there
    expect(plan.cues.map((c: { at: number; name: string }) => [c.at, c.name])).toEqual([[40, 'Intro'], [72, 'Drop'], [136, 'Outro']]);
    expect(plan.placements[0]).toEqual({ index: 0, at: 40 });
    handlers.done(12, 12);
    expect(String(last('status')![1])).toMatch(/^12 Clips angelegt\. Kurzer Club-Aufbau\. 32 Takte ab Takt 11/);
  });

  it('saves up to 20 templates and builds a set from one: missing tracks first, then the loops like the template', async () => {
    const B = (bar: number) => bar * 4;
    const capture = { bpb: 4, tempo: 155, key: 'F minor', cues: [{ time: B(0), name: 'Intro' }, { time: B(8), name: 'Drop' }], tracks: [
      { name: 'Kick', midi: false, color: 1, clips: [[B(0), B(7)], [B(8), B(24)]] },
      { name: 'Lead', midi: true, color: 2, clips: [[B(8), B(24)]] },
    ] };
    handlers.tplname('text', 'Peak Time');
    let since = outlets.length;
    handlers.capture(JSON.stringify(capture));
    expect(String(last('status')![1])).toMatch(/Vorlage „Peak Time“ gespeichert: 24 Takte, 2 Abschnitte \(Intro, Drop\), 2 Spuren/);
    expect(outlets.slice(since).filter((o) => o[0] === 'tplmenu').map((o) => o.slice(1).join(' '))).toEqual(['clear', 'append Peak Time · 24 Takte · 2 Spuren', 'set 0']);
    const saved = JSON.parse(fs.readFileSync(path.join(home, 'Library', 'Application Support', 'LOOPVX', 'ableton.json'), 'utf8'));
    expect(saved.templates[0].tracks[0].ranges).toEqual([[0, 7], [8, 16]]);

    // a new set with only a kick loop in the session
    since = outlets.length;
    handlers.tplapply();
    expect(outlets.slice(since).some((o) => o[0] === 'tplscan')).toBe(true);
    handlers.tplctx(JSON.stringify({ bpb: 4, arrEnd: 0, tracks: [{ index: 0, name: 'Kick', midi: false, clipBeats: 4, clipName: 'K' }] }));
    const ensure = outlets.slice(since).find((o) => o[0] === 'tplensure')!;
    expect(JSON.parse(String(ensure[1]))).toEqual([{ name: 'Lead', midi: true, color: 2 }]);
    // the Live side made the track and scans again
    handlers.tplctx(JSON.stringify({ bpb: 4, arrEnd: 0, tracks: [{ index: 0, name: 'Kick', midi: false, clipBeats: 4, clipName: 'K' }, { index: 1, name: 'Lead', midi: true, clipBeats: 0, clipName: '' }] }));
    const lay = JSON.parse(String(outlets.slice(since).find((o) => o[0] === 'layout')![1]));
    expect(lay.placements.map((p: { at: number }) => p.at / 4)).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(lay.cues).toEqual([{ at: 0, name: 'Intro' }, { at: 32, name: 'Drop' }]);
    handlers.done(23, 23);
    expect(String(last('status')![1])).toMatch(/^23 Clips angelegt\. Aufbau „Peak Time“: 24 Takte ab Takt 1/);

    // twenty more: the oldest goes
    for (let i = 0; i < 20; i++) {
      handlers.tplname('text', `T${i}`);
      handlers.capture(JSON.stringify(capture));
    }
    expect(JSON.parse(fs.readFileSync(path.join(home, 'Library', 'Application Support', 'LOOPVX', 'ableton.json'), 'utf8')).templates.map((t: { name: string }) => t.name)).not.toContain('Peak Time');
    handlers.tpldelete();
    expect(String(last('status')![1])).toBe('Vorlage „T19“ gelöscht.');
  });

  it('Songtext page: ideas from Gemini with theme, language, genre and length, then onto the Vocals page (replace or append)', async () => {
    handlers.theme('text', 'Hitze');
    handlers.slang(1); // Englisch
    handlers.sgenre(2); // Schranz
    handlers.slines(1); // 8 lines
    let since = outlets.length;
    await handlers.ideas();
    const req = seen.filter((x) => x.url === '/api/lyrics').pop()!;
    expect(req.key).toBe(KEY);
    expect(req.body).toMatchObject({ theme: 'Hitze', language: 'en', genre: 'schranz', lines: 8, count: 3, avoid: [] });
    expect(outlets.slice(since).filter((o) => o[0] === 'ideamenu').map((o) => o.slice(1).join(' '))).toEqual(['clear', 'append HEAT 0', 'append NIGHT 0', 'set 0']);
    expect(last('ideatext')).toEqual(['ideatext', 'Feel the heat / Burn the night']);
    handlers.ideasel(1);
    expect(last('ideatext')).toEqual(['ideatext', 'Into the night / Lose control']);
    handlers.ideause();
    expect(last('lyricsset')).toEqual(['lyricsset', 'Into the night / Lose control']);
    expect(last('promptset')).toEqual(['promptset', 'cold whisper']);
    since = outlets.length;
    await handlers.moreideas();
    expect(seen.filter((x) => x.url === '/api/lyrics').pop()!.body.avoid).toEqual(['HEAT 0', 'NIGHT 0']);
    expect(outlets.slice(since).filter((o) => o[0] === 'ideamenu').map((o) => o.slice(1).join(' '))).toContain('set 2');
    handlers.ideaappend();
    expect(last('lyricsset')).toEqual(['lyricsset', 'Into the night / Lose control / Feel the heat / Burn the night']);
    expect(last('promptset')).toEqual(['promptset', 'cold whisper']); // appending keeps the style
  });
  it('shows the server\'s refusal of a wrong key', async () => {
    handlers.key('text', `lvx_${'ef'.repeat(24)}`);
    const since = outlets.length;
    handlers.vocal(JSON.stringify({ track: 'Vox', midi: false, tempo: 155, bpb: 4, time: 0 }));
    for (let i = 0; i < 200 && !outlets.slice(since).some((o) => o[0] === 'status' && /401/.test(String(o[1]))); i++) await new Promise((r) => setTimeout(r, 10));
    expect(outlets.slice(since).map((o) => String(o[1])).join(' | ')).toMatch(/Server 401: Plugin-Schlüssel ungültig/);
  });

  it('says in German when the server cannot be reached', async () => {
    const real = process.env.LOOPVX_BASE;
    server.close();
    const since = outlets.length;
    handlers.key('text', KEY);
    handlers.vocal(JSON.stringify({ track: 'Vox', midi: false, tempo: 155, bpb: 4, time: 0 }));
    for (let i = 0; i < 200 && !outlets.slice(since).some((o) => o[0] === 'status' && /erreichbar|Verbindung/.test(String(o[1]))); i++) await new Promise((r) => setTimeout(r, 10));
    expect(outlets.slice(since).map((o) => String(o[1])).join(' | ')).toMatch(/Der LOOPVX-Server ist gerade nicht erreichbar/);
    process.env.LOOPVX_BASE = real;
  });

  it('MIDI page: makes the clip from the choices without the network, a new variant on every press', () => {
    const before = seen.length;
    handlers.genre(3); // Trance
    handlers.plen(1); // 2 bars
    handlers.ptarget(1); // arrangement
    const ctx = { kind: 'riff', track: 'live_set tracks 2', name: 'Lead', rack: false, root: 9, minor: true, key: 'A minor', time: 12, bpb: 4, slot: 3 };
    handlers.pattern(JSON.stringify(ctx));
    const a = JSON.parse(String(last('placeclip')![1]));
    expect(a).toMatchObject({ track: 'live_set tracks 2', trackName: 'Lead', target: 'arrangement', beats: 8, slot: 3, synth: true, name: 'Trance Riff (A minor)' });
    expect(a.notes.length).toBeGreaterThan(4);
    for (const n of a.notes) expect([0, 2, 3, 5, 7, 8, 10]).toContain((((n.pitch - 9) % 12) + 12) % 12);
    handlers.pattern(JSON.stringify(ctx));
    handlers.pattern(JSON.stringify(ctx));
    const variants = outlets.filter((o) => o[0] === 'placeclip').slice(-3).map((o) => JSON.stringify(JSON.parse(String(o[1])).notes));
    expect(new Set(variants).size).toBeGreaterThan(1);
    handlers.plen(0);
    handlers.pattern(JSON.stringify({ ...ctx, kind: 'hats16', rack: true }));
    const d = JSON.parse(String(last('placeclip')![1]));
    expect(d).toMatchObject({ beats: 4, rack: true, synth: false, name: 'Hats 16tel' });
    expect(d.notes).toHaveLength(16);
    expect(d.notes[0].pitch).toBe(42);
    expect(seen.length).toBe(before); // no request
  });

});
