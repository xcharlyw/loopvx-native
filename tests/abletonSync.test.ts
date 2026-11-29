import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

// The Bridge's network side against a stand-in for the LOOPVX database: templates go up and come back from another Mac,
// "An LOOPVX senden" lands in the inbox.
const handlers: Record<string, (...a: unknown[]) => unknown> = {};
const outlets: unknown[][] = [];
jest.mock('max-api', () => ({ addHandler: (n: string, f: (...a: unknown[]) => unknown) => (handlers[n] = f), outlet: (...a: unknown[]) => outlets.push(a), post: () => {} }), { virtual: true });
const mockOpened: string[][] = [];
jest.mock('child_process', () => ({ execFile: (cmd: string, args: string[], cb?: (e: Error | null) => void) => { mockOpened.push([cmd, ...args]); cb?.(null); } }));
const opened = mockOpened;
const lyricsBodies: Record<string, unknown>[] = [];

describe('Bridge ↔ LOOPVX database', () => {
  const KEY = `lvx_${'ab'.repeat(24)}`;
  const calls: { fn: string; body: Record<string, unknown>; apikey: string }[] = [];
  let remote: Record<string, unknown>[] = [];
  let server: http.Server;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loopvx-sync-'));
  const status = () => String([...outlets].reverse().find((o) => o[0] === 'status')![1]);
  const wait = async (pred: () => boolean) => {
    for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        if ((req.url ?? '').startsWith('/api/lyrics')) {
          lyricsBodies.push(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ideas: [{ title: 'HEAT', genre: 'Rave', lines: ['a', 'b'], stylePrompt: 'x', rhyme: 'AABB' }] }));
        }
        const fn = (req.url ?? '').replace('/rest/v1/rpc/', '');
        calls.push({ fn, body, apikey: String(req.headers.apikey) });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (body.p_token !== KEY) return res.end('null');
        if (fn === 'plugin_templates') return res.end(JSON.stringify(remote));
        if (fn === 'plugin_save_template') return res.end('true');
        if (fn === 'plugin_delete_template') return res.end('true');
        if (fn === 'plugin_songtexts') return res.end(JSON.stringify([{ id: 's1', title: 'Dark Desire', text: 'Feel it\nBurn', language: 'de', training: true }, { id: 's2', title: 'Other', text: 'Not trained', language: 'de', training: false }]));
        if (fn === 'plugin_save_songtext') return res.end(JSON.stringify('abl-1'));
        if (fn === 'plugin_exports') return res.end(JSON.stringify([{ name: 'Afterglow Project', folder: 'LOOPVX/Ableton/Afterglow Project', at: '2026-11-27T10:00:00Z' }]));
        if (fn === 'plugin_send_project') return res.end(JSON.stringify('3f2c0d6e-0000-4000-8000-000000000001'));
        res.end('null');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    process.env.LOOPVX_HOME = home;
    process.env.LOOPVX_SUPABASE = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    process.env.LOOPVX_BASE = process.env.LOOPVX_SUPABASE;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../ableton/src/loopvx-net.js');
  });
  afterAll(() => {
    server.close();
    delete process.env.LOOPVX_HOME;
    delete process.env.LOOPVX_SUPABASE;
    delete process.env.LOOPVX_BASE;
  });

  const capture = { bpb: 4, tempo: 155, cues: [{ time: 0, name: 'Intro' }, { time: 32, name: 'Drop' }], tracks: [{ name: 'Kick', midi: false, color: 1, clips: [[0, 96]] }] };

  it('without a key the templates stay on this Mac and nothing goes out', () => {
    handlers.tplname('text', 'Lokal');
    handlers.capture(JSON.stringify(capture));
    expect(calls).toHaveLength(0);
  });

  it('with a key a saved template goes up, and templates from another Mac come in on start', async () => {
    handlers.key('text', KEY);
    handlers.tplname('text', 'Peak');
    handlers.capture(JSON.stringify(capture));
    await wait(() => calls.some((c) => c.fn === 'plugin_save_template'));
    const up = calls.find((c) => c.fn === 'plugin_save_template')!;
    expect(up.apikey).toMatch(/^sb_publishable_/);
    expect(up.body).toMatchObject({ p_token: KEY, p_name: 'Peak' });
    expect((up.body.p_data as { sections: unknown[] }).sections).toHaveLength(2);

    remote = [{ name: 'Von Mac 2', bars: 64, savedAt: '2099-01-01T00:00:00.000Z', sections: [{ name: 'Drop', type: 'drop', start: 0, bars: 64 }], tracks: [] }];
    calls.length = 0;
    outlets.length = 0;
    handlers.hello();
    await wait(() => outlets.some((o) => o[0] === 'tplmenu' && String(o[2]).startsWith('Von Mac 2')));
    // the last menu sent (the first one comes before the templates from LOOPVX arrive)
    const lastClear = outlets.map((o) => o[0] === 'tplmenu' && o[1] === 'clear').lastIndexOf(true);
    const menu = outlets.slice(lastClear).filter((o) => o[0] === 'tplmenu' && o[1] === 'append').map((o) => String(o[2]));
    expect(menu[0]).toMatch(/^Von Mac 2/);
    expect(menu.some((m) => m.startsWith('Peak'))).toBe(true);
    // the local-only templates ("Lokal", "Peak") are sent up
    await wait(() => calls.filter((c) => c.fn === 'plugin_save_template').length >= 2);
    expect(calls.filter((c) => c.fn === 'plugin_save_template').map((c) => c.body.p_name).sort()).toEqual(['Lokal', 'Peak']);
  });

  it('deleting a template deletes it in LOOPVX too', async () => {
    calls.length = 0;
    handlers.tplsel(0);
    handlers.tpldelete();
    await wait(() => calls.some((c) => c.fn === 'plugin_delete_template'));
    expect(calls.find((c) => c.fn === 'plugin_delete_template')!.body.p_name).toBe('Von Mac 2');
  });

  it('sends the arrangement from Live into the inbox', async () => {
    calls.length = 0;
    handlers.sendset(JSON.stringify({ name: 'Afterglow', tempo: 155, bpb: 4, tracks: [{ name: 'Kick', clips: [{ start: 0, end: 16 }] }, { name: 'Empty', clips: [] }] }));
    await wait(() => /ist in LOOPVX/.test(status()));
    expect(calls[0]).toMatchObject({ fn: 'plugin_send_project', body: { p_token: KEY, p_name: 'Afterglow' } });
    expect(status()).toMatch(/„Afterglow“ ist in LOOPVX \(1 Spur\)/);
  });

  it('song texts saved in LOOPVX show in the Songtext menu, and the Vocals text is saved there', async () => {
    outlets.length = 0;
    handlers.songrefresh();
    await wait(() => outlets.some((o) => o[0] === 'ideamenu' && o[2] === '★ Dark Desire'));
    handlers.ideasel(0);
    expect([...outlets].reverse().find((o) => o[0] === 'ideatext')).toEqual(['ideatext', 'Feel it / Burn']);
    handlers.ideause();
    calls.length = 0;
    await handlers.songsave();
    const up = calls.find((c) => c.fn === 'plugin_save_songtext')!;
    expect(up.body).toMatchObject({ p_text: 'Feel it\nBurn', p_title: 'Feel it' });
    expect(status()).toMatch(/in LOOPVX gespeichert/);
  });

  it('sends the texts the app trains with along with the ideas and shows the rhyme scheme', async () => {
    outlets.length = 0;
    await handlers.ideas();
    await wait(() => outlets.some((o) => o[0] === 'ideamenu' && o[2] === 'HEAT · Reim AABB'));
    expect(lyricsBodies[lyricsBodies.length - 1].inspiration).toEqual(['Feel it\nBurn']);
    expect(status()).toMatch(/Dein Stil trainieren/);
  });

  it('opens the app in the browser for training', () => {
    handlers.openapp('songtext');
    expect(opened[opened.length - 1]).toEqual(['open', `${process.env.LOOPVX_BASE}/?open=songtext`]);
  });

  it('lists the exports the app made, even before Google Drive brought them to this Mac', async () => {
    outlets.length = 0;
    await handlers.projscan();
    expect(outlets.filter((o) => o[0] === 'projmenu').map((o) => o.slice(1).join(' '))).toContain('append Afterglow (noch nicht auf dem Mac)');
    handlers.projsel(0);
    handlers.projopen();
    expect(status()).toMatch(/noch nicht auf diesem Mac/);
  });
});
