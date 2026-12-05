import fs from 'fs';
import path from 'path';
import vm from 'vm';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { sessionNotesDevice, amxd } = require('../scripts/build-ableton.js');

// LOOPVX Session Notes (Max for Live): the generated device (compact view in the chain + the floating window) and its script run
// against a stand-in for Max (patcher.getnamed, outlet, Task, LiveAPI), the way abletonLive.test.ts runs the Live script.
interface Box { box: { id: string; maxclass: string; text?: string; varname?: string; presentation_rect?: number[]; patcher?: Patcher; numinlets: number; numoutlets: number; [k: string]: unknown } }
interface Patcher { boxes: Box[]; lines: { patchline: { source: [string, number]; destination: [string, number] } }[]; [k: string]: unknown }

const SCRIPT = path.join(__dirname, '..', 'ableton', 'src', 'session-notes.js');
const device = sessionNotesDevice() as { patcher: Patcher & { devicewidth: number; openrect: number[] } };
const main = device.patcher;
const win = main.boxes.find((b) => b.box.id === 'win')!.box.patcher!;
const named = (p: Patcher) => p.boxes.filter((b) => b.box.varname).map((b) => b.box);

class FakeObj {
  msgs: unknown[][] = [];
  typed: string | null = null;
  constructor(public name: string, private winPatcher?: unknown) {}
  message(...a: unknown[]) {
    this.msgs.push(a);
  }
  getattr(n: string) {
    return n === 'text' && this.typed !== null ? this.typed.split(' ') : null;
  }
  subpatcher() {
    return this.winPatcher;
  }
  last(sel: string) {
    return [...this.msgs].reverse().find((m) => m[0] === sel);
  }
}

function load() {
  const mainNames = new Set(named(main).map((b) => b.varname));
  const winNames = new Set(named(win).map((b) => b.varname));
  const objs = new Map<string, FakeObj>();
  const missing: string[] = [];
  const mk = (names: Set<string | undefined>, prefix: string) => ({
    getnamed: (n: string) => {
      if (!names.has(n)) {
        missing.push(`${prefix}:${n}`);
        return null;
      }
      const key = `${prefix}:${n}`;
      if (!objs.has(key)) objs.set(key, new FakeObj(n, n === 'win' ? winPatcher : undefined));
      return objs.get(key)!;
    },
  });
  const winPatcher = mk(winNames, 'w');
  const out: { outlet: number; args: unknown[] }[] = [];
  const tasks: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const clock = { now: 1_000_000 };
  class FakeDate extends Date {
    constructor(...a: unknown[]) {
      super(...((a.length ? a : [clock.now]) as [number]));
    }
    static now() {
      return clock.now;
    }
  }
  let tempoCb: ((a: unknown[]) => void) | null = null;
  class LiveAPI {
    property = '';
    constructor(cb: (a: unknown[]) => void) {
      tempoCb = cb;
    }
  }
  class Task {
    cur: { fn: () => void; ms: number; cancelled: boolean } | null = null;
    constructor(private fn: () => void, private self: unknown) {}
    cancel() {
      if (this.cur) this.cur.cancelled = true;
    }
    schedule(ms: number) {
      this.cur = { fn: this.fn.bind(this.self), ms, cancelled: false };
      tasks.push(this.cur);
    }
  }
  const ctx: Record<string, unknown> = { patcher: mk(mainNames, 'm'), outlet: (n: number, ...args: unknown[]) => out.push({ outlet: n, args }), post: () => {}, Task, LiveAPI, Date: FakeDate, JSON, encodeURIComponent, decodeURIComponent };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SCRIPT, 'utf8'), ctx);
  const call = (fn: string, ...a: unknown[]) => (ctx[fn] as (...x: unknown[]) => void)(...a);
  const get = (view: 0 | 1, name: string) => objs.get(`${view ? 'w' : 'm'}:${name}`) ?? (mk(view ? winNames : mainNames, view ? 'w' : 'm').getnamed(name) as FakeObj);
  const saved = () => out.filter((o) => o.outlet === 0).map((o) => o.args[0] as string);
  return { call, get, out, tasks, clock, missing, saved, tempo: (v: number) => tempoCb!(['tempo', v]), objs };
}
const decodeState = (sym: string) => JSON.parse(decodeURIComponent(sym)) as { t: string[]; d: number[]; i: Record<string, string>; skin: number; mode: number };

describe('LOOPVX Session Notes: the device', () => {
  it('has 5 categories x 8 rows: 40 checkboxes and 40 text fields in the compact view and the same in the window', () => {
    for (const p of [main, win]) {
      const boxes = p.boxes.map((b) => b.box);
      expect(boxes.filter((b) => b.maxclass === 'toggle')).toHaveLength(40);
      const fields = boxes.filter((b) => b.maxclass === 'textedit').map((b) => b.varname);
      expect(fields.filter((n) => /^[ce]t_\d_\d$/.test(n!))).toHaveLength(40);
      for (const cat of ['DRUMS', 'BASS', 'SYNTHS', 'VOCALS', 'FX']) expect(boxes.some((b) => b.maxclass === 'comment' && b.text === cat)).toBe(true);
    }
    // the footer: PROJECT, KEY, GENRE, DATE are fields, BPM comes from Live
    expect(named(win).filter((b) => /^e_i_/.test(b.varname!)).map((b) => b.varname)).toEqual(['e_i_project', 'e_i_key', 'e_i_genre', 'e_i_date']);
    expect(named(win).some((b) => b.varname === 'e_bpm')).toBe(true);
  });

  it('every wire joins existing boxes on real inlets and outlets; scripting names are unique single words', () => {
    for (const p of [main, win]) {
      const byId = new Map(p.boxes.map((b) => [b.box.id, b.box]));
      expect(byId.size).toBe(p.boxes.length);
      for (const { patchline: l } of p.lines) {
        const s = byId.get(l.source[0])!;
        const d = byId.get(l.destination[0])!;
        expect(s).toBeDefined();
        expect(d).toBeDefined();
        expect(l.source[1]).toBeLessThan(s.numoutlets);
        expect(l.destination[1]).toBeLessThan(d.numinlets);
      }
      const names = named(p).map((b) => b.varname!);
      expect(new Set(names).size).toBe(names.length);
      for (const n of names) expect(n).toMatch(/^[A-Za-z0-9_]+$/);
    }
  });

  it('fits the device chain (346 x 169) and the window (1300 x 540), rows do not overlap', () => {
    expect(main.devicewidth).toBe(346);
    expect(main.openrect).toEqual([0, 0, 346, 169]);
    const rects = (p: Patcher) => p.boxes.map((b) => b.box).filter((b) => b.presentation_rect);
    for (const b of rects(main)) {
      const [x, y, w, h] = b.presentation_rect!;
      expect(x + w).toBeLessThanOrEqual(346);
      expect(y + h).toBeLessThanOrEqual(169);
    }
    for (const b of rects(win)) {
      const [x, y, w, h] = b.presentation_rect!;
      expect(x + w).toBeLessThanOrEqual(1300);
      expect(y + h).toBeLessThanOrEqual(540);
    }
    for (const p of [main, win]) {
      const fields = p.boxes.map((b) => b.box).filter((b) => /^[ce]t_\d_\d$/.test(b.varname ?? ''));
      for (const a of fields) {
        for (const b of fields) {
          if (a === b) continue;
          const [ax, ay, aw, ah] = a.presentation_rect!;
          const [bx, by, bw, bh] = b.presentation_rect!;
          expect(ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah).toBe(false);
        }
      }
    }
  });

  it('does nothing in the background: no audio objects, timers or polling', () => {
    const texts = [...main.boxes, ...win.boxes].map((b) => (b.box.text ?? '').split(' ')[0]);
    for (const banned of ['metro', 'qmetro', 'tempo', 'phasor~', 'cycle~', 'jweb', 'jit.world', 'live.observer', 'snapshot~', 'delay']) expect(texts).not.toContain(banned);
    expect(texts.filter((t) => t.endsWith('~')).sort()).toEqual(['plugin~', 'plugout~']); // Live's pass-through of an audio effect, nothing else
    const src = fs.readFileSync(SCRIPT, 'utf8');
    expect(src).not.toMatch(/setInterval|\.repeat\(|\.interval/);
  });

  it('saves its state as one hidden Blob parameter and keeps the script in ES5', () => {
    const pattr = main.boxes.find((b) => b.box.id === 'sn_state')!.box as unknown as { parameter_enable: number; saved_attribute_attributes: { valueof: { parameter_type: number; parameter_invisible: number } } };
    expect(pattr.parameter_enable).toBe(1);
    expect(pattr.saved_attribute_attributes.valueof.parameter_type).toBe(3);
    expect(pattr.saved_attribute_attributes.valueof.parameter_invisible).toBe(1);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const acorn = require('acorn');
    expect(() => acorn.parse(fs.readFileSync(SCRIPT, 'utf8'), { ecmaVersion: 5 })).not.toThrow();
    const bytes = amxd(device);
    expect(bytes.subarray(0, 4).toString()).toBe('ampf');
  });
});

describe('LOOPVX Session Notes: the script', () => {
  it('shows the examples in both views on start, the date, the tempo from Live (only when it changes), and touches only widgets that exist', () => {
    const d = load();
    d.call('init');
    expect(d.get(0, 'ct_0_0').last('set')).toEqual(['set', 'Kick']);
    expect(d.get(1, 'et_4_7').last('set')).toEqual(['set', 'FX Bus']);
    expect(d.get(1, 'e_i_date').last('set')![1]).toMatch(/^\d\d\.\d\d\.\d{4}$/);
    expect(d.get(0, 'c_prog').last('set')).toEqual(['set', '0 / 40']);
    d.tempo(155);
    expect(d.get(0, 'c_bpm').last('set')).toEqual(['set', 'BPM 155']);
    expect(d.get(1, 'e_bpm').last('set')).toEqual(['set', '155']);
    d.tempo(155.456);
    expect(d.get(1, 'e_bpm').last('set')).toEqual(['set', '155.46']);
    expect(d.saved()).toHaveLength(0); // nothing is written back before the user changes something
    expect(d.missing).toEqual([]);
  });

  it('keeps both views in step: a task typed in one shows in the other, checkboxes too, and each change is saved once', () => {
    const d = load();
    d.call('init');
    d.get(0, 'ct_1_2').typed = 'Reese 150 Hz, sidechain to kick, check mono below 120 Hz';
    d.call('task', 0, 1, 2, 'text', 'ignored');
    expect(d.get(1, 'et_1_2').last('set')![1]).toBe('Reese 150 Hz, sidechain to kick, check mono below 120 Hz');
    expect(d.get(1, 'et_1_2').last('hint')![1]).toBe('Reese 150 Hz, sidechain to kick, check mono below 120 Hz');
    expect(d.saved()).toHaveLength(1);
    expect(decodeState(d.saved()[0]).t[1 * 8 + 2]).toBe('Reese 150 Hz, sidechain to kick, check mono below 120 Hz');
    d.call('task', 0, 1, 2); // the same text again: no new save
    expect(d.saved()).toHaveLength(1);
    // the textedit's attribute is not available: the message itself is used, a leading "text" removed once
    d.call('task', 1, 4, 0, 'text', 'text', 'fx');
    expect(decodeState(d.saved()[1]).t[4 * 8]).toBe('text fx');
    d.call('check', 1, 3, 7, 1);
    expect(d.get(0, 'ck_3_7').last('set')).toEqual(['set', 1]);
    expect(decodeState(d.saved()[2]).d[3 * 8 + 7]).toBe(1);
    expect(d.get(0, 'c_prog').last('set')).toEqual(['set', '1 / 40']);
    expect(d.get(1, 'et_3_7').last('textcolor')).toBeDefined(); // a done task is dimmed
    d.call('check', 0, 3, 7, 1);
    expect(d.saved()).toHaveLength(3);
    d.call('task', 0, 9, 0, 'x'); // out of range
    d.call('task', 0, 0, 8, 'x');
    expect(d.saved()).toHaveLength(3);
    expect(d.missing).toEqual([]);
  });

  it('a task can be emptied; an emptied row is no task for the progress', () => {
    const d = load();
    d.call('init');
    d.get(0, 'ct_0_0').typed = '';
    d.call('task', 0, 0, 0, 'text');
    expect(d.get(1, 'et_0_0').last('clear')).toBeDefined();
    expect(d.get(0, 'c_prog').last('set')).toEqual(['set', '0 / 39']);
  });

  it('switches the six skins in both views without touching the data', () => {
    const d = load();
    d.call('init');
    d.call('task', 0, 0, 0, 'text', 'Kick 909');
    const before = decodeState(d.saved()[0]);
    for (let n = 1; n < 6; n++) {
      d.call('skin', n);
      const s = decodeState(d.saved()[d.saved().length - 1]);
      expect(s.skin).toBe(n);
      expect(s.t).toEqual(before.t);
      expect(s.d).toEqual(before.d);
      expect(d.get(0, 'cbg').last('bgfillcolor_type')).toEqual(['bgfillcolor_type', 'gradient']);
      expect(d.get(1, 'ebg').last('bgfillcolor_color1')).toBeDefined();
    }
    const n = d.saved().length;
    d.call('skin', 5); // already there
    d.call('skin', 9);
    d.call('skin', -1);
    expect(d.saved()).toHaveLength(n);
  });

  it('LOOPVX lime is the accent of the lime skins, Titanium keeps its blue, nothing is purple', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SKINS } = require('../ableton/src/session-notes.js') as { SKINS: { name: string; accent: number[] }[] };
    expect(SKINS.map((s) => s.name)).toEqual(['CHROME LIME', 'DARK CHROME', 'BLACKOUT', 'TITANIUM', 'LIME CYBER', 'PURE SILVER']);
    const lime = [0.776, 1, 0.239];
    for (const s of SKINS) {
      const [r, g, b] = s.accent;
      if (s.name === 'TITANIUM') expect(b).toBeGreaterThan(r);
      else [r, g, b].forEach((v, i) => expect(v).toBeCloseTo(lime[i], 2));
      expect(r > b && g > b ? true : s.name === 'TITANIUM').toBe(true); // never a violet (blue and red above green)
    }
  });

  it('the reset buttons ask once: the second click within three seconds does it, otherwise the question expires', () => {
    const d = load();
    d.call('init');
    d.call('check', 0, 0, 0, 1);
    d.call('check', 0, 2, 3, 1);
    d.call('btn', 'checks');
    expect(d.get(1, 'e_b_checks').last('text')![1]).toBe('SICHER? NOCHMAL KLICKEN');
    expect(decodeState(d.saved()[d.saved().length - 1]).d.filter(Boolean)).toHaveLength(2); // nothing cleared yet
    d.tasks[d.tasks.length - 1].fn(); // three seconds pass
    expect(d.get(1, 'e_b_checks').last('text')![1]).toBe('ALLE HÄKCHEN LÖSCHEN');
    d.clock.now += 5000;
    d.call('btn', 'checks');
    d.clock.now += 1000;
    d.call('btn', 'checks');
    const s = decodeState(d.saved()[d.saved().length - 1]);
    expect(s.d.filter(Boolean)).toHaveLength(0);
    expect(s.t[0]).toBe('Kick'); // tasks stay
    expect(d.get(0, 'ck_0_0').last('set')).toEqual(['set', 0]);
    // a double event of one click (press and release) is one click
    d.clock.now += 5000;
    d.call('btn', 'tasks');
    d.call('btn', 'tasks');
    expect(decodeState(d.saved()[d.saved().length - 1]).t.filter(Boolean)).toHaveLength(40);
    d.clock.now += 1000;
    d.call('btn', 'tasks');
    expect(decodeState(d.saved()[d.saved().length - 1]).t.filter(Boolean)).toHaveLength(0);
    d.clock.now += 5000;
    d.call('info', 'genre', 'text', 'Schranz');
    d.call('btn', 'info');
    d.clock.now += 1000;
    d.call('btn', 'info');
    expect(decodeState(d.saved()[d.saved().length - 1]).i.genre).toBe('');
  });

  it('keeps project info and restores everything when the project is opened again (state, skin, mode)', () => {
    const a = load();
    a.call('init');
    a.get(0, 'ct_2_1').typed = 'Screech 7 voices';
    a.call('task', 0, 2, 1, 'text');
    a.call('check', 1, 0, 3, 1);
    a.call('info', 'project', 'text', 'Afterglow');
    a.call('info', 'key', 'text', 'F', 'minor');
    a.call('info', 'genre', 'text', 'Hard', 'Techno');
    a.call('skin', 4);
    a.call('btn', 'expand');
    expect(a.out.some((o) => o.outlet === 1 && o.args[0] === 'open')).toBe(true);
    const sym = a.saved()[a.saved().length - 1];
    expect(sym).toMatch(/^[A-Za-z0-9%._~!*'()-]+$/); // one symbol, nothing [pattr] could split

    // "reopen": a new device gets the symbol back from [pattr] before and after Live says it is ready
    for (const early of [true, false]) {
      const b = load();
      if (early) b.call('restore', sym);
      b.call('init');
      if (!early) b.call('restore', sym);
      expect(b.get(0, 'ct_2_1').last('set')).toEqual(['set', 'Screech 7 voices']);
      expect(b.get(1, 'et_2_1').last('set')).toEqual(['set', 'Screech 7 voices']);
      expect(b.get(0, 'ck_0_3').last('set')).toEqual(['set', 1]);
      expect(b.get(1, 'e_i_project').last('set')).toEqual(['set', 'Afterglow']);
      expect(b.get(1, 'e_i_key').last('set')).toEqual(['set', 'F minor']);
      expect(b.get(1, 'e_i_genre').last('set')).toEqual(['set', 'Hard Techno']);
      expect(b.get(1, 'e_skin').last('set')).toEqual(['set', 4]);
      expect(b.out.some((o) => o.outlet === 1 && o.args[0] === 'open')).toBe(true); // the window it was saved with
      expect(b.saved()).toHaveLength(0);
      b.call('restore', sym); // [pattr] echoes what it holds: no change, no new save
      expect(b.saved()).toHaveLength(0);
    }
    a.call('btn', 'compact');
    expect(decodeState(a.saved()[a.saved().length - 1]).mode).toBe(0);
    expect(a.out[a.out.length - 1]).toEqual({ outlet: 1, args: ['close'] });
  });

  it('survives a damaged saved state', () => {
    const d = load();
    d.call('restore', '%7Bnot json');
    d.call('restore', encodeURIComponent(JSON.stringify({ t: ['a'], d: 5, skin: 99, mode: 'x', i: { date: 7 } })));
    d.call('init');
    expect(d.get(0, 'ct_0_0').last('set')).toEqual(['set', 'Kick']);
    expect(d.get(1, 'e_i_date').last('set')![1]).toMatch(/^\d\d\.\d\d\.\d{4}$/);
    expect(d.out.some((o) => o.outlet === 1 && o.args[0] === 'open')).toBe(false);
  });
});
