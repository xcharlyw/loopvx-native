jest.mock('./songTextSync', () => ({ recordAbletonExport: jest.fn(async () => undefined) }));
import { drivePlan, mimeOf } from './abletonDrive';

describe('Ableton export into Drive', () => {
  it('creates every folder once, parents first, and puts each file in its folder', () => {
    const d = (n: number) => new Uint8Array(n);
    const plan = drivePlan([
      { path: 'Tune Project/Samples/Imported/01 Kick.wav', data: d(3) },
      { path: 'Tune Project/Samples/Imported/02 Top.wav', data: d(3) },
      { path: 'Tune Project/MIDI/03 Lead.mid', data: d(1) },
      { path: 'Tune Project/Tune.als', data: d(2) },
    ]);
    expect(plan.folders).toEqual(['Tune Project', 'Tune Project/Samples', 'Tune Project/Samples/Imported', 'Tune Project/MIDI']);
    expect(plan.files.map((f) => [f.parent, f.name])).toEqual([
      ['Tune Project/Samples/Imported', '01 Kick.wav'],
      ['Tune Project/Samples/Imported', '02 Top.wav'],
      ['Tune Project/MIDI', '03 Lead.mid'],
      ['Tune Project', 'Tune.als'],
    ]);
  });

  it('names the file types', () => {
    expect(mimeOf('a.wav')).toBe('audio/wav');
    expect(mimeOf('a.MID')).toBe('audio/midi');
    expect(mimeOf('Tune.als')).toBe('application/octet-stream');
  });
});

jest.mock('./drive', () => {
  const calls: string[] = [];
  let n = 0;
  return {
    calls,
    folder: jest.fn(async (role: string) => `id-${role}`),
    childrenOf: jest.fn(async () => [{ id: 'old', name: 'Tune Project', mimeType: 'application/vnd.google-apps.folder' }, { id: 'other', name: 'Other Project', mimeType: 'application/vnd.google-apps.folder' }]),
    trash: jest.fn(async (id: string) => void calls.push(`trash ${id}`)),
    createFile: jest.fn(async (meta: { name: string; parents: string[]; mimeType?: string }) => {
      calls.push(`${meta.mimeType ? 'dir' : 'file'} ${meta.name} in ${meta.parents[0]}`);
      return { id: `f${++n}` };
    }),
    uploadLarge: jest.fn(async (meta: { name: string; parents: string[] }) => {
      calls.push(`large ${meta.name} in ${meta.parents[0]}`);
      return { id: `f${++n}` };
    }),
  };
});

describe('saveExportToDrive', () => {
  it('trashes the older export of the project, makes the folders and uploads big files in pieces', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { saveExportToDrive } = require('./abletonDrive');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { calls } = require('./drive');
    const steps: string[] = [];
    const where = await saveExportToDrive(
      [
        { path: 'Tune Project/Samples/Imported/01 Kick.wav', data: new Uint8Array(5 * 1024 * 1024) },
        { path: 'Tune Project/Tune.als', data: new Uint8Array(10) },
      ],
      (done: number, total: number, name: string) => void steps.push(`${done + 1}/${total} ${name}`),
    );
    expect(where).toBe('LOOPVX/Ableton/Tune Project');
    expect(calls).toEqual([
      'trash old',
      'dir Tune Project in id-ableton',
      'dir Samples in f1',
      'dir Imported in f2',
      'large 01 Kick.wav in f3',
      'file Tune.als in f1',
    ]);
    expect(steps).toEqual(['1/2 01 Kick.wav', '2/2 Tune.als']);
  });
});
