// eslint-disable-next-line @typescript-eslint/no-require-imports
const B = require('../scripts/build-ableton.js');
import fs from 'fs';
import os from 'os';
import path from 'path';

type Box = { box: { id: string; maxclass: string; text?: string; numinlets: number; numoutlets: number; presentation?: number; presentation_rect?: number[]; parameter_enable?: number; varname?: string } };
type Line = { patchline: { source: [string, number]; destination: [string, number] } };

describe('Ableton device files', () => {
  const devices = { vocals: B.vocalsDevice(), arranger: B.arrangerDevice() };

  it('writes the .amxd header Live expects around the patcher JSON', () => {
    const buf: Buffer = B.amxd(devices.vocals);
    expect(buf.subarray(0, 4).toString()).toBe('ampf');
    expect(buf.readUInt32LE(4)).toBe(4);
    expect(buf.subarray(8, 12).toString()).toBe('aaaa');
    expect(buf.subarray(12, 16).toString()).toBe('meta');
    expect(buf.subarray(24, 28).toString()).toBe('ptch');
    const len = buf.readUInt32LE(28);
    expect(32 + len).toBe(buf.length);
    const json = buf.subarray(32, buf.length - 2).toString('utf8');
    expect(JSON.parse(json).patcher.devicewidth).toBe(520);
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

  it('keeps the Live-side scripts in ES5 (Max\'s classic [js])', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const acorn = require('acorn');
    for (const f of ['loopvx-live.js', 'loopvx-layout.js']) {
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
    expect(names).toEqual(expect.arrayContaining(['LOOPVX Ableton/LOOPVX AI Vocals.amxd', 'LOOPVX Ableton/LOOPVX AI Arranger.amxd', 'LOOPVX Ableton/loopvx-net.js', 'LOOPVX Ableton/loopvx-layout.js', 'LOOPVX Ableton/loopvx-live.js', 'LOOPVX Ableton/LIES MICH.txt']));
    // the net script requires the layout from its own folder
    const net = files.find((f: { name: string }) => f.name.endsWith('loopvx-net.js')).data.toString();
    expect(net).toContain("require('./loopvx-layout.js')");
    expect(B.crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});
