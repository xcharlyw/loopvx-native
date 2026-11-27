import fs from 'fs';
import os from 'os';
import path from 'path';

// Karl: "and import my LOOPVX projects". The app writes the Ableton export into Drive LOOPVX/Ableton; Google Drive for desktop puts it on the
// Mac; the Bridge's page "Projekte" lists those folders and opens the .als with macOS `open`.
const handlers: Record<string, (...a: unknown[]) => unknown> = {};
const outlets: unknown[][] = [];
const opened: string[][] = [];
jest.mock('max-api', () => ({ addHandler: (n: string, f: (...a: unknown[]) => unknown) => (handlers[n] = f), outlet: (...a: unknown[]) => outlets.push(a), post: () => {} }), { virtual: true });
jest.mock('child_process', () => ({ execFile: (cmd: string, args: string[], cb: (e: Error | null) => void) => { opened.push([cmd, ...args]); cb(null); } }));

describe('Bridge page Projekte', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loopvx-proj-'));
  const status = () => String([...outlets].reverse().find((o) => o[0] === 'status')![1]);
  beforeAll(() => {
    process.env.LOOPVX_HOME = home;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../ableton/src/loopvx-net.js');
  });
  afterAll(() => delete process.env.LOOPVX_HOME);

  it('says when Google Drive for desktop is not there', async () => {
    await handlers.projscan();
    expect(status()).toMatch(/Google Drive für Desktop nicht gefunden/);
  });

  it('lists the exported projects, newest first, and opens the chosen one in Live', async () => {
    const base = path.join(home, 'Library', 'CloudStorage', 'GoogleDrive-karl@example.com', 'Meine Ablage', 'LOOPVX', 'Ableton');
    const mk = (name: string, t: number) => {
      const dir = path.join(base, `${name} Project`);
      fs.mkdirSync(path.join(dir, 'Samples'), { recursive: true });
      const als = path.join(dir, `${name}.als`);
      fs.writeFileSync(als, 'x');
      fs.utimesSync(als, t, t);
    };
    mk('Old Tune', 1000);
    mk('Afterglow', 2000);
    fs.mkdirSync(path.join(base, 'No Set Project'), { recursive: true }); // a folder without a .als is no project
    outlets.length = 0;
    await handlers.projscan();
    expect(outlets.filter((o) => o[0] === 'projmenu').map((o) => o.slice(1).join(' '))).toEqual(['clear', 'append Afterglow', 'append Old Tune', 'set 0']);
    expect(status()).toMatch(/2 LOOPVX-Projekte in Google Drive/);
    handlers.projsel(1);
    handlers.projopen();
    expect(opened[0]).toEqual(['open', path.join(base, 'Old Tune Project', 'Old Tune.als')]);
  });
});
