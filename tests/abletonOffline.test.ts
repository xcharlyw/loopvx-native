import fs from 'fs';
import os from 'os';
import path from 'path';

// Karl: "without internet the AI Arranger can still use the 20 templates". Templates never touch the network or the plugin key.
const handlers: Record<string, (...a: unknown[]) => unknown> = {};
const outlets: unknown[][] = [];
jest.mock('max-api', () => ({ addHandler: (n: string, f: (...a: unknown[]) => unknown) => (handlers[n] = f), outlet: (...a: unknown[]) => outlets.push(a), post: () => {} }), { virtual: true });

describe('Ableton templates offline, without a key', () => {
  it('saves and builds from a template, and arranges, with no key and no reachable server', () => {
    process.env.LOOPVX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'loopvx-off-'));
    process.env.LOOPVX_BASE = 'http://127.0.0.1:9'; // nothing listens there
    const http = jest.requireActual('http');
    const spy = jest.spyOn(http, 'request');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../ableton/src/loopvx-net.js');
    handlers.hello();
    expect(String([...outlets].reverse().find((o) => o[0] === 'status')![1])).toMatch(/Aufbau-Vorlagen gehen sofort, auch offline/);
    handlers.tplname('text', 'Offline');
    handlers.capture(JSON.stringify({ bpb: 4, cues: [{ time: 0, name: 'Intro' }, { time: 32, name: 'Drop' }], tracks: [{ name: 'Kick', midi: false, color: 1, clips: [[0, 96]] }] }));
    handlers.tplapply();
    handlers.tplctx(JSON.stringify({ bpb: 4, arrEnd: 0, tracks: [{ index: 0, name: 'Kick', midi: false, clipBeats: 4, clipName: 'K' }] }));
    const layout = outlets.find((o) => o[0] === 'layout');
    expect(JSON.parse(String(layout![1])).placements).toHaveLength(24);
    // "Arrangieren" without a key: the club default, still no network
    outlets.length = 0;
    handlers.arrange(JSON.stringify({ bpb: 4, arrEnd: 0, tracks: [{ index: 0, name: 'Kick', midi: false, clipBeats: 4, clipName: 'K' }] }));
    return new Promise<void>((done) => setTimeout(() => {
      expect(outlets.some((o) => o[0] === 'layout')).toBe(true);
      expect(outlets.map((o) => String(o[1])).join(' | ')).toMatch(/Ohne Plugin-Schlüssel: Standard-Clubaufbau/);
      expect(spy).not.toHaveBeenCalled();
      delete process.env.LOOPVX_HOME;
      delete process.env.LOOPVX_BASE;
      done();
    }, 50));
  });
});
