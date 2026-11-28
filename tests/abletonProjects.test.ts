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
    const menu = outlets.filter((o) => o[0] === 'projmenu').map((o) => o.slice(1).join(' '));
    expect(menu[0]).toBe('clear');
    expect(menu[1]).toMatch(/^append Afterglow · \d+\.\d+\.$/);
    expect(menu[2]).toMatch(/^append Old Tune · /);
    expect(menu[3]).toBe('set 0');
    expect(status()).toMatch(/2 LOOPVX-Projekte gefunden/);
    handlers.projsel(1);
    handlers.projopen();
    expect(opened[0]).toEqual(['open', path.join(base, 'Old Tune Project', 'Old Tune.als')]);
  });

  it('also finds Drive in mirror mode (~/My Drive) and exports unzipped in Downloads, the newer copy of a name winning', async () => {
    const mirror = path.join(home, 'My Drive', 'LOOPVX', 'Ableton', 'Mirror Tune Project');
    fs.mkdirSync(mirror, { recursive: true });
    fs.writeFileSync(path.join(mirror, 'Mirror Tune.als'), 'x');
    fs.utimesSync(path.join(mirror, 'Mirror Tune.als'), 3000, 3000);
    // unzipped from the app's ZIP into its own folder in Downloads
    const dl = path.join(home, 'Downloads', 'Night Ableton', 'Night Project');
    fs.mkdirSync(dl, { recursive: true });
    fs.writeFileSync(path.join(dl, 'Night.als'), 'x');
    fs.writeFileSync(path.join(dl, 'Projekt-Info.txt'), 'x');
    fs.utimesSync(path.join(dl, 'Night.als'), 4000, 4000);
    // a Live set of someone else in Downloads is no LOOPVX export
    const other = path.join(home, 'Downloads', 'Random Project');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'Random.als'), 'x');
    // Afterglow again in Downloads, newer than the Drive copy
    const again = path.join(home, 'Downloads', 'Afterglow Project');
    fs.mkdirSync(again, { recursive: true });
    fs.writeFileSync(path.join(again, 'Afterglow.als'), 'x');
    fs.writeFileSync(path.join(again, 'LIES MICH.txt'), 'x');
    fs.utimesSync(path.join(again, 'Afterglow.als'), 5000, 5000);
    outlets.length = 0;
    await handlers.projscan();
    const menu = outlets.filter((o) => o[0] === 'projmenu' && o[1] === 'append').map((o) => String(o[2]).replace(/ · [\d.]+/, ''));
    expect(menu).toEqual(['Afterglow (Download)', 'Night (Download)', 'Mirror Tune', 'Old Tune']);
    handlers.projsel(2);
    handlers.projopen();
    expect(opened[opened.length - 1]).toEqual(['open', path.join(mirror, 'Mirror Tune.als')]);
  });
});
