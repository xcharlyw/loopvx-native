// eslint-disable-next-line @typescript-eslint/no-require-imports
const B = require('../scripts/build-ableton.js');
import fs from 'fs';
import os from 'os';
import path from 'path';

type Box = { box: { id: string; maxclass: string; text?: string; numinlets: number; numoutlets: number; presentation?: number; presentation_rect?: number[]; parameter_enable?: number; varname?: string } };
type Line = { patchline: { source: [string, number]; destination: [string, number] } };

describe('Ableton device files', () => {
  const devices = { bridge: B.bridgeDevice() };

  it('writes the .amxd header Live expects around the patcher JSON', () => {
    const buf: Buffer = B.amxd(devices.bridge);
    expect(buf.subarray(0, 4).toString()).toBe('ampf');
    expect(buf.readUInt32LE(4)).toBe(4);
    expect(buf.subarray(8, 12).toString()).toBe('aaaa');
    expect(buf.subarray(12, 16).toString()).toBe('meta');
    expect(buf.subarray(24, 28).toString()).toBe('ptch');
    const len = buf.readUInt32LE(28);
    expect(32 + len).toBe(buf.length);
    const json = buf.subarray(32, buf.length - 2).toString('utf8');
    expect(JSON.parse(json).patcher.devicewidth).toBe(620);
    expect(buf.subarray(buf.length - 1)[0]).toBe(0);
  });

  for (const [name, dev] of Object.entries(devices)) {
    it(`${name}: every wire joins existing boxes on real inlets and outlets, parameters are unique`, () => {
      const boxes: Box[] = dev.patcher.boxes;
      const lines: Line[] = dev.patcher.lines;
      const byId = new Map(boxes.map((b) => [b.box.id, b.box]));
      expect(byId.size).toBe(boxes.length);
      for (const { patchline: l } of lines) {
        const src = byId.get(l.source[0]);
        const dst = byId.get(l.destination[0]);
        expect(src && dst).toBeTruthy();
        expect(l.source[1]).toBeLessThan(src!.numoutlets);
        expect(l.destination[1]).toBeLessThan(dst!.numinlets);
      }
      // a route has one outlet per selector plus the rest
      for (const b of boxes) if (b.box.text?.startsWith('route ')) expect(b.box.numoutlets).toBe(b.box.text.split(' ').length);
      const params = boxes.filter((b) => b.box.parameter_enable).map((b) => b.box.varname);
      expect(new Set(params).size).toBe(params.length);
      // audio passes through: plugin~ both channels into plugout~
      expect(lines.filter((l) => l.patchline.source[0] === 'plugin' && l.patchline.destination[0] === 'plugout')).toHaveLength(2);
      // everything shown fits the device (169 px high)
      for (const b of boxes) if (b.box.presentation) {
        const [x, y, w, h] = b.box.presentation_rect!;
        expect(x + w).toBeLessThanOrEqual(dev.patcher.devicewidth);
        expect(y + h).toBeLessThanOrEqual(169);
      }
      // the scripts the patch names are the ones shipped beside it
      const scripts = boxes.map((b) => b.box.text ?? '').filter((t) => /^(js|node\.script) /.test(t)).map((t) => t.split(' ')[1]);
      expect(scripts.sort()).toEqual(['loopvx-live.js', 'loopvx-net.js']);
    });
  }

  it('switches six pages: every page box has a scripting name, only the Vocals page shows at first, each page message shows its own boxes and hides the rest', () => {
    const dev = devices.bridge;
    const boxes: Box[] = dev.patcher.boxes;
    const byName = new Map(boxes.map((b) => [(b.box as { varname?: string }).varname, b.box as { hidden?: number; varname?: string }]));
    const pages: Record<string, string[]> = dev.pages;
    expect(Object.keys(pages)).toEqual(['v', 's', 'a', 't', 'p', 'm']);
    for (const [k, names] of Object.entries(pages)) {
      expect(names.length).toBeGreaterThan(3);
      for (const n of names) {
        expect(byName.has(n)).toBe(true);
        expect(!!byName.get(n)!.hidden).toBe(k !== 'v');
      }
      const msg = boxes.find((b) => b.box.id === `page_${k}`)!.box.text!;
      for (const [o, other] of Object.entries(pages)) for (const n of other) expect(msg).toContain(`script ${o === k ? 'show' : 'hide'} ${n}`);
    }
    // pages share the same area: boxes of one page may not overlap each other
    const rect = (n: string) => (boxes.find((b) => (b.box as { varname?: string }).varname === n)!.box.presentation_rect as number[]);
    for (const names of Object.values(pages)) {
      for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
        const [a, b] = [rect(names[i]), rect(names[j])];
        const overlap = a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
        expect(overlap ? `${names[i]} × ${names[j]}` : '').toBe('');
      }
    }
    expect(JSON.stringify(B.amxd(dev).toString())).not.toContain('"pages"');
  });

  it('MIDI page: every pattern button asks the Live script, and the tabs are re-sent once node is up', () => {
    const dev = devices.bridge;
    const boxes: Box[] = dev.patcher.boxes;
    const lines: { patchline: { source: [string, number]; destination: [string, number] } }[] = dev.patcher.lines;
    const msgs = boxes.filter((b) => b.box.text?.startsWith('patternctx ')).map((b) => b.box.text!.split(' ')[1]);
    expect(msgs.sort()).toEqual(['acid', 'arp', 'bass', 'beat', 'chords', 'clap', 'hats16', 'kick', 'offbeat', 'perc', 'ride', 'riff', 'roll', 'screech']);
    for (const b of boxes.filter((x) => x.box.text?.startsWith('patternctx '))) {
      expect(lines.some((l) => l.patchline.source[0] === b.box.id && l.patchline.destination[0] === 'defer')).toBe(true);
    }
    for (const t of ['mgenre', 'mlen', 'mtarget']) expect(lines.some((l) => l.patchline.source[0] === 'readyt' && l.patchline.destination[0] === t)).toBe(true);
    const readyHello = lines.find((l) => l.patchline.source[0] === 'readyt' && l.patchline.destination[0] === 'hello')!;
    expect(readyHello.patchline.source[1]).toBe(9); // hello first (a trigger fires right to left)
  });

  it('hides the key row behind ⚙ and keeps the page tabs in the left sidebar', () => {
    const boxes: Box[] = devices.bridge.patcher.boxes;
    const b = (id: string) => boxes.find((x) => x.box.id === id)!.box as Box['box'] & { hidden?: number };
    for (const id of ['keylabel', 'keyfield', 'keysave']) expect(b(id).hidden).toBe(1);
    expect(b('pagetab').presentation_rect![0]).toBeLessThan(100);
    expect(b('keytoggle').hidden).toBeUndefined();
    // every page box sits right of the sidebar
    for (const x of boxes) if (/^pg_/.test(x.box.varname ?? '')) expect(x.box.presentation_rect![0]).toBeGreaterThanOrEqual(100);
  });

  it('keeps the Live-side scripts in ES5 (Max\'s classic [js])', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const acorn = require('acorn');
    for (const f of ['loopvx-live.js', 'loopvx-layout.js', 'loopvx-patterns.js']) {
      expect(() => acorn.parse(fs.readFileSync(path.join(__dirname, '..', 'ableton', 'src', f), 'utf8'), { ecmaVersion: 5 })).not.toThrow();
    }
  });

  it('packs the devices, the scripts and the readme into one valid ZIP', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abl-build-'));
    const { out, files } = B.build(dir);
    const zip = fs.readFileSync(out);
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
    expect(zip.readUInt16LE(zip.length - 12)).toBe(files.length);
    const names = files.map((f: { name: string }) => f.name);
    expect(names).not.toContain('LOOPVX Ableton/LOOPVX AI Vocals.amxd');
    expect(names).toEqual(expect.arrayContaining(['LOOPVX Ableton/LOOPVX Bridge.amxd', 'LOOPVX Ableton/loopvx-net.js', 'LOOPVX Ableton/loopvx-layout.js', 'LOOPVX Ableton/loopvx-live.js', 'LOOPVX Ableton/loopvx-patterns.js', 'LOOPVX Ableton/LOOPVX Session Notes.amxd', 'LOOPVX Ableton/session-notes.js', 'LOOPVX Ableton/LIES MICH.txt']));
    // the net script requires the layout from its own folder
    const net = files.find((f: { name: string }) => f.name.endsWith('loopvx-net.js')).data.toString();
    expect(net).toContain("require('./loopvx-layout.js')");
    expect(net).toContain("require('./loopvx-patterns.js')");
    expect(B.crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});
