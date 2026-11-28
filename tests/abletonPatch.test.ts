import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import vm from 'vm';

// The whole LOOPVX Bridge as Max would run it: the built patcher (scripts/build-ableton.js) is interpreted object by object
// (route, prepend, trigger, sel, message boxes, live.* controls, textedit, umenu, thispatcher), [node.script] runs the real
// loopvx-net.js (max-api mocked) and [js] the real loopvx-live.js against a small fake Live set. A click on a button then travels
// through every wire, so a wrong outlet index, a missing wire or a selector the scripts do not know shows up here.
type Msg = (string | number)[];
const handlers: Record<string, (...a: unknown[]) => unknown> = {};
const mockOut = { fn: (_m: Msg) => {} };
jest.mock('max-api', () => ({ addHandler: (n: string, f: (...a: unknown[]) => unknown) => (handlers[n] = f), outlet: (...a: Msg) => mockOut.fn(a), post: () => {} }), { virtual: true });

interface Box { id: string; maxclass: string; text?: string; numoutlets: number; varname?: string; hidden?: number; mode?: number; items?: string[] }

class Patch {
  boxes = new Map<string, Box>();
  wires = new Map<string, { to: string; inlet: number }[]>();
  state = new Map<string, unknown>(); // textedit / comment text, umenu items, i value
  shown = new Map<string, boolean>();
  pending: Promise<unknown>[] = [];
  errors: string[] = [];
  js: Record<string, (...a: unknown[]) => void> = {};
  webIn: Msg[] = [];
  windowOpened = false;
  /** What the page in [jweb] sends: "node …" or "live …". */
  fromWindow(...msg: Msg) {
    this.out('win', 0, msg);
  }
  constructor(dev: { patcher: { boxes: { box: Box }[]; lines: { patchline: { source: [string, number]; destination: [string, number] } }[] } }) {
    for (const { box } of dev.patcher.boxes) {
      this.boxes.set(box.id, box);
      if (box.varname) this.shown.set(box.varname, !box.hidden);
      if (box.maxclass === 'umenu') this.state.set(box.id, [...(box.items ?? [])]);
    }
    for (const { patchline: l } of dev.patcher.lines) {
      const k = `${l.source[0]}:${l.source[1]}`;
      this.wires.set(k, [...(this.wires.get(k) ?? []), { to: l.destination[0], inlet: l.destination[1] }]);
    }
  }
  out(id: string, outlet: number, msg: Msg) {
    for (const w of this.wires.get(`${id}:${outlet}`) ?? []) this.send(w.to, w.inlet, msg);
  }
  /** A box by its id, its scripting name or its Live parameter's long name. */
  byVar(name: string) {
    const long = (b: Box) => (b as unknown as { saved_attribute_attributes?: { valueof: { parameter_longname: string } } }).saved_attribute_attributes?.valueof.parameter_longname;
    const b = [...this.boxes.values()].find((x) => x.varname === name || x.id === name || long(x) === name);
    if (!b) throw new Error(`no box ${name}`);
    return b;
  }
  isShown(name: string) {
    return this.shown.get(this.byVar(name).varname!);
  }
  /** A click on a live.text / a choice on a tab or menu, by its id or parameter name. */
  click(name: string, value: number = 1) {
    this.out(this.byVar(name).id, 0, [value]);
  }
  type(name: string, text: string) {
    this.state.set(this.byVar(name).id, text);
  }
  text(name: string) {
    return String(this.state.get(this.byVar(name).id) ?? '');
  }
  async settle() {
    for (let i = 0; i < 20; i++) {
      const p = this.pending.splice(0);
      if (!p.length) await new Promise((r) => setTimeout(r, 5));
      await Promise.all(p);
    }
  }
  send(id: string, inlet: number, msg: Msg) {
    const b = this.boxes.get(id)!;
    const word = b.maxclass === 'newobj' ? b.text!.split(' ')[0] : b.maxclass;
    const args = b.maxclass === 'newobj' ? b.text!.split(' ').slice(1) : [];
    switch (word) {
      case 'routepass': {
        // like route, but the selector stays on the message
        const i = args.indexOf(String(msg[0]));
        return i >= 0 ? this.out(id, i, msg) : this.out(id, args.length, msg);
      }
      case 'pcontrol':
        return this.out(id, 0, msg);
      case 'p':
        // the floating window: inlet 0 = pcontrol, inlet 1 = messages for [jweb]
        if (inlet === 0) this.windowOpened = msg[0] === 'open' || this.windowOpened;
        else this.webIn.push(msg);
        return;
      case 'route': {
        const i = args.indexOf(String(msg[0]));
        return i >= 0 ? this.out(id, i, msg.slice(1)) : this.out(id, args.length, msg);
      }
      case 'prepend':
        return this.out(id, 0, [args[0], ...msg]);
      case 't':
        for (let o = args.length - 1; o >= 0; o--) this.out(id, o, ['bang']);
        return;
      case 'sel': {
        const i = args.findIndex((a) => Number(a) === Number(msg[0]));
        return i >= 0 ? this.out(id, i, ['bang']) : this.out(id, args.length, msg);
      }
      case 'i':
        if (msg[0] !== 'bang') this.state.set(id, Number(msg[0]));
        if (inlet === 0) this.out(id, 0, [Number(this.state.get(id) ?? 0)]);
        return;
      case 'deferlow':
        return this.out(id, 0, msg);
      case 'js': {
        const f = this.js[String(msg[0])];
        if (!f) return this.errors.push(`js has no function ${msg[0]}`);
        return f(...msg.slice(1));
      }
      case 'node.script': {
        const f = handlers[String(msg[0])];
        if (!f) return this.errors.push(`node has no handler ${msg[0]}`);
        const r = f(...msg.slice(1));
        if (r && typeof (r as Promise<unknown>).then === 'function') this.pending.push(r as Promise<unknown>);
        return;
      }
      case 'thispatcher':
        if (msg[0] === 'script' && (msg[1] === 'show' || msg[1] === 'hide')) this.shown.set(String(msg[2]), msg[1] === 'show');
        return;
      case 'message': {
        if (msg[0] === 'set') return;
        for (const part of b.text!.split(',').map((x) => x.trim()).filter(Boolean)) this.out(id, 0, part.split(' ').map((x) => (/^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x)));
        return;
      }
      case 'live.text': case 'live.tab': case 'live.menu': {
        // a bang sends the current value (a button sends 1), a number sets and sends it
        if (msg[0] !== 'bang') this.state.set(id, Number(msg[0]));
        const v = msg[0] === 'bang' ? (b.maxclass === 'live.text' && !b.mode ? 1 : Number(this.state.get(id) ?? 0)) : Number(msg[0]);
        return this.out(id, 0, [v]);
      }
      case 'textedit':
        if (msg[0] === 'set') return void this.state.set(id, msg.slice(1).join(' '));
        if (msg[0] === 'bang') return this.out(id, 0, ['text', ...String(this.state.get(id) ?? '').split(' ')]);
        return;
      case 'comment':
        if (msg[0] === 'set') this.state.set(id, msg.slice(1).join(' '));
        return;
      case 'umenu': {
        const items = this.state.get(id) as string[];
        if (msg[0] === 'clear') items.length = 0;
        else if (msg[0] === 'append') items.push(msg.slice(1).join(' '));
        else if (msg[0] === 'set') this.state.set(`${id}:sel`, Number(msg[1]));
        else this.out(id, 0, [Number(msg[0])]);
        return;
      }
      case 'plugin~': case 'plugout~': case 'panel':
        return;
      default:
        this.errors.push(`unknown object ${word}`);
    }
  }
}

// a fake Live set: track 0 an audio track with the Bridge, track 1 a MIDI track with a Drum Rack (selected)
const set = {
  tempo: 155, root: 5, scale: 'Minor', time: 0,
  tracks: [
    { name: 'Vox', midi: false, slots: [null] as unknown[], arr: [] as { id: number; start: number; notes?: unknown[] }[], devices: 0, rack: false },
    { name: 'Drums', midi: true, slots: [null, null, null] as ({ id: number; length: number; name: string; notes: unknown[] } | null)[], arr: [] as { id: number; start: number }[], devices: 1, rack: true },
  ],
  calls: [] as string[],
};
let nextId = 100;
class LiveAPI {
  path: string;
  info = 'property tempo float';
  constructor(p: string) {
    this.path =
      p === 'this_device' ? '"live_set tracks 0 devices 0"'
      : p === 'live_set view selected_track' ? '"live_set tracks 1"'
      : p === 'live_set view highlighted_clip_slot' ? '"live_set tracks 1 clip_slots 0"'
      : p === 'live_set view selected_scene' ? '"live_set scenes 0"'
      : `"${p}"`;
  }
  private p() {
    return this.path.replace(/"/g, '');
  }
  private clip() {
    const m = /^live_set tracks (\d+) clip_slots (\d+) clip$/.exec(this.p());
    return m ? (set.tracks[+m[1]].slots[+m[2]] as { notes: unknown[]; name: string }) : null;
  }
  get(prop: string): unknown[] {
    const p = this.p();
    if (p === 'live_set') return [({ tempo: set.tempo, signature_numerator: 4, root_note: set.root, scale_name: set.scale, current_song_time: set.time } as Record<string, unknown>)[prop] ?? 0];
    const dev = /^live_set tracks (\d+) devices 0$/.exec(p);
    if (dev) return [prop === 'class_name' ? (set.tracks[+dev[1]].rack ? 'DrumGroupDevice' : 'x') : 0];
    const slot = /^live_set tracks (\d+) clip_slots (\d+)$/.exec(p);
    if (slot) return [set.tracks[+slot[1]].slots[+slot[2]] ? 1 : 0];
    const t = /^live_set tracks (\d+)$/.exec(p);
    if (t) {
      const tr = set.tracks[+t[1]];
      if (prop === 'name') return [tr.name];
      if (prop === 'has_midi_input') return [tr.midi ? 1 : 0];
      if (prop === 'arrangement_clips') return tr.arr.flatMap((c) => ['id', c.id]);
    }
    return [0];
  }
  getcount(prop: string) {
    const t = /tracks (\d+)/.exec(this.p());
    if (this.p() === 'live_set') return set.tracks.length;
    if (!t) return 0;
    return prop === 'devices' ? set.tracks[+t[1]].devices : set.tracks[+t[1]].slots.length;
  }
  set(prop: string, v: unknown) {
    const c = this.clip();
    if (c) (c as Record<string, unknown>)[prop] = v;
  }
  call(fn: string, ...a: unknown[]) {
    set.calls.push(`${this.p()}: ${fn}`);
    const slot = /^live_set tracks (\d+) clip_slots (\d+)$/.exec(this.p());
    if (slot && fn === 'create_clip') set.tracks[+slot[1]].slots[+slot[2]] = { id: nextId++, length: Number(a[0]), name: '', notes: [] };
    const c = this.clip();
    if (c && fn === 'add_new_notes') c.notes.push(...(a[0] as { notes: unknown[] }).notes);
    if (c && fn === 'get_notes_extended') return [JSON.stringify({ notes: c.notes })];
    const t = /^live_set tracks (\d+)$/.exec(this.p());
    if (t && fn === 'create_audio_clip') set.tracks[+t[1]].arr.push({ id: nextId++, start: Number(a[1]) });
    return [];
  }
}

describe('LOOPVX Bridge, the whole patch as Max runs it', () => {
  const KEY = `lvx_${'ef'.repeat(24)}`;
  const seen: { url: string; body: Record<string, unknown> }[] = [];
  let server: http.Server;
  let patch: Patch;
  const status = () => patch.text('status');

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        seen.push({ url: req.url ?? '', body });
        if (req.url === '/api/lyrics') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ideas: [{ title: 'HEAT', genre: 'Hard Techno', lines: ['Feel the heat', 'Burn the night'], stylePrompt: 'dark female rave hook' }] }));
        }
        if (req.url === '/api/vocals') {
          res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
          return res.end(Buffer.from('ID3fake'));
        }
        if ((req.url ?? '').startsWith('/rest/v1/rpc/')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(req.url!.endsWith('plugin_songtexts') ? JSON.stringify([{ id: 's1', title: 'Dark Desire', text: 'Line A\nLine B' }]) : '[]');
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    process.env.LOOPVX_BASE = base;
    process.env.LOOPVX_SUPABASE = base;
    process.env.LOOPVX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'loopvx-patch-'));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const B = require('../scripts/build-ableton.js');
    patch = new Patch(B.bridgeDevice());
    // [js loopvx-live.js]
    const ctx: Record<string, unknown> = { LiveAPI, outlet: (_n: number, msg: Msg) => patch.out('js', 0, msg), arrayfromargs: (a: IArguments) => Array.prototype.slice.call(a), JSON };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ableton', 'src', 'loopvx-live.js'), 'utf8'), ctx);
    patch.js = ctx as Record<string, (...a: unknown[]) => void>;
    // [node.script loopvx-net.js]: its outlet goes into the patch; "ready" starts the hello round
    const early: Msg[] = [];
    mockOut.fn = (m) => early.push(m);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../ableton/src/loopvx-net.js');
    mockOut.fn = (m) => patch.out('node', 0, m);
    for (const m of early) patch.out('node', 0, m);
    await patch.settle();
  });
  afterAll(() => {
    server.close();
    delete process.env.LOOPVX_BASE;
    delete process.env.LOOPVX_SUPABASE;
    delete process.env.LOOPVX_HOME;
  });

  it('starts: every object is known, the Vocals page shows, and the key row is open while no key is saved', () => {
    expect(patch.errors).toEqual([]);
    expect(status()).toMatch(/Plugin-Schlüssel/);
    expect(patch.shown.get('keyfield')).toBe(true);
    expect([...patch.shown].filter(([n, v]) => /^pg_s_/.test(n) && v)).toEqual([]);
    expect(patch.shown.get('pg_v_0')).toBe(true);
  });

  it('saves the key through the key row, which then closes', async () => {
    patch.type('keyfield', KEY);
    patch.click('Key');
    await patch.settle();
    expect(status()).toMatch(/Schlüssel gespeichert/);
    expect(patch.shown.get('keyfield')).toBe(false);
    patch.click('Schlüssel', 1); // ⚙ opens it again
    expect(patch.shown.get('keyfield')).toBe(true);
    patch.click('Schlüssel', 0);
    expect(patch.errors).toEqual([]);
  });

  it('switches pages: Songtext shows its boxes and hides the Vocals page', () => {
    patch.click('Seite', 1);
    expect(patch.shown.get('pg_s_0')).toBe(true);
    expect(patch.shown.get('pg_v_0')).toBe(false);
  });

  it('Songtext → Ideen → Übernehmen lands on the Vocals page, the LOOPVX song texts are in the menu', async () => {
    patch.type('theme', 'Hitze');
    patch.click('Ideen');
    await patch.settle();
    const lyr = seen.filter((s) => s.url === '/api/lyrics').pop()!;
    expect(lyr.body.theme).toBe('Hitze');
    const menu = patch.state.get(patch.byVar('ideamenu').id) as string[];
    expect(menu).toEqual(['HEAT', '★ Dark Desire']);
    expect(patch.text('ideatext')).toBe('Feel the heat / Burn the night');
    patch.click('Übernehmen');
    expect(patch.text('lyrics')).toBe('Feel the heat / Burn the night');
    expect(patch.text('prompt')).toBe('dark female rave hook');
    patch.click('ideamenu', 1);
    patch.click('Anhängen');
    expect(patch.text('lyrics')).toBe('Feel the heat / Burn the night / Line A / Line B');
    expect(patch.errors).toEqual([]);
  });

  it('Vocals → Generieren sends the fields and places the file on the Bridge track', async () => {
    patch.click('Seite', 0);
    patch.click('Generieren');
    await patch.settle();
    await new Promise((r) => setTimeout(r, 30));
    await patch.settle();
    const voc = seen.filter((s) => s.url === '/api/vocals').pop()!;
    expect(voc.body).toMatchObject({ prompt: 'dark female rave hook', bpm: 155, key: 'F minor' });
    expect(String(voc.body.lyrics)).toContain('Feel the heat\nBurn the night');
    expect(set.calls).toContain('live_set tracks 0: create_audio_clip');
    expect(status()).toMatch(/Vocal liegt im Arrangement/);
  });

  it('MIDI → Hats 16tel fills the highlighted slot of the selected MIDI track on the Drum Rack pads', async () => {
    patch.click('Seite', 5);
    expect(patch.isShown('Hats 16tel')).toBe(true);
    expect(patch.isShown('Generieren')).toBe(false);
    patch.click('Länge', 0); // 1 bar
    patch.click('Hats 16tel');
    await patch.settle();
    const clip = set.tracks[1].slots[0] as { name: string; length: number; notes: unknown[] };
    expect(clip).toMatchObject({ name: 'Hats 16tel', length: 4 });
    expect(clip.notes).toHaveLength(16);
    expect((clip.notes[0] as { pitch: number }).pitch).toBe(42);
    patch.click('Riff');
    await patch.settle();
    expect((set.tracks[1].slots[1] as { name: string }).name).toMatch(/Riff \(F minor\)/);
    expect(status()).toMatch(/Slot 2 auf „Drums“/);
    expect(patch.errors).toEqual([]);
  });

  it('Arranger, Vorlagen and Projekte answer every button in the status line without a script error', async () => {
    const tried: [string, number, string][] = [['Arrangieren', 2, ''], ['Als Vorlage speichern', 3, ''], ['Mit Vorlage bauen', 3, ''], ['Aktualisieren', 4, ''], ['In Live öffnen', 4, ''], ['An LOOPVX senden', 4, ''], ['Instrumente einsetzen', 4, '']];
    for (const t of tried) {
      patch.click('Seite', t[1]);
      expect(patch.isShown(t[0])).toBe(true);
      patch.type('status', '');
      patch.click(t[0]);
      await patch.settle();
      t[2] = status();
    }
    expect(patch.errors).toEqual([]);
    for (const [name, , st] of tried) expect(`${name}: ${st}`).toMatch(/: \S/);
  });

  it('the LOOPVX window: opens from ⧉ Fenster, loads its page, gets the status and drives node and Live', async () => {
    const url = patch.webIn.find((m) => m[0] === 'url');
    expect(String(url?.[1])).toMatch(/^file:\/\/.*loopvx-ui\.html$/);
    patch.click('Fenster');
    expect(patch.windowOpened).toBe(true);
    patch.webIn.length = 0;
    patch.fromWindow('node', 'prompt', 'cold whisper');
    expect(patch.webIn).toContainEqual(['promptset', 'cold whisper']);
    expect(patch.text('prompt')).toBe('cold whisper'); // the device field follows the window
    patch.fromWindow('node', 'plen', 1);
    patch.fromWindow('live', 'patternctx', 'kick');
    await patch.settle();
    expect(patch.webIn.some((m) => m[0] === 'status' && /Kick 4\/4/.test(String(m.slice(1).join(' '))))).toBe(true);
    patch.fromWindow('live', 'setinfo');
    expect(patch.webIn).toContainEqual(['setinfo', '<b>155</b> BPM · F minor']);
    patch.fromWindow('node', 'ideas');
    await patch.settle();
    expect(patch.webIn.filter((m) => m[0] === 'ideamenu').map((m) => m.slice(1).join(' '))).toContain('append HEAT');
    expect(patch.errors).toEqual([]);
  });

  it('every scripting name is one word, so "script show <name>" reaches it', () => {
    for (const b of patch.boxes.values()) if (b.varname) expect(b.varname).toMatch(/^[A-Za-z0-9_]+$/);
  });

  it('every node and js selector the patch sends exists in the scripts', () => {
    const sent = new Set<string>();
    for (const b of patch.boxes.values()) {
      if (b.maxclass === 'newobj' && b.text!.startsWith('prepend ')) sent.add(b.text!.split(' ')[1]);
      if (b.maxclass === 'message') for (const part of b.text!.split(',')) sent.add(part.trim().split(' ')[0]);
    }
    const known = new Set([...Object.keys(handlers), ...Object.keys(patch.js), 'set', 'script', 'url', 'open']);
    expect([...sent].filter((s) => !known.has(s))).toEqual([]);
  });
});
