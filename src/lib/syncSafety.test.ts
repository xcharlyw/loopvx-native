// Data-safety cases of the Drive sync (sync.ts) with Drive, storage and the store mocked.

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const mock = {
  kv: new Map<string, unknown>(),
  projects: [] as { id: string; updatedAt: number; name: string }[],
  samples: [] as { id: string; name: string; driveId?: string; updatedAt?: number }[],
  listing: {} as Record<string, () => Promise<unknown[]>>,
  download: (async () => new ArrayBuffer(0)) as (id: string) => Promise<ArrayBuffer>,
  storeSampleAudio: jest.fn(async (s: unknown) => s),
  syncState: undefined as unknown,
};

jest.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: 'web' } }));
jest.mock('../storage/db', () => ({
  onDbChange: () => () => {},
  db: {
    getKv: async (k: string) => mock.kv.get(k),
    setKv: async (k: string, v: unknown) => void mock.kv.set(k, JSON.parse(JSON.stringify(v))),
    getProjects: async () => mock.projects,
    putProject: async (p: { id: string; updatedAt: number; name: string }) => void (mock.projects = [...mock.projects.filter((x) => x.id !== p.id), p]),
    deleteProject: async (id: string) => void (mock.projects = mock.projects.filter((x) => x.id !== id)),
    getSamples: async () => mock.samples,
    putSample: async () => {},
    deleteSample: async (id: string) => void (mock.samples = mock.samples.filter((x) => x.id !== id)),
  },
}));
jest.mock('./drive', () => ({
  driveLinked: async () => true,
  folder: async (role: string) => role,
  childrenOf: (dir: string) => (mock.listing[dir] ? mock.listing[dir]() : Promise.resolve([])),
  download: (id: string) => mock.download(id),
  createFile: async () => ({ id: 'new' }),
  updateFile: async () => ({ id: 'upd' }),
  uploadLarge: async () => ({ id: 'up' }),
  copyFile: async () => ({ id: 'copy' }),
  trash: async () => {},
  forgetDriveToken: () => {},
  DriveAuthError: class DriveAuthError extends Error {},
  DriveRequestError: class DriveRequestError extends Error {
    status = 0;
    missing = false;
  },
}));
jest.mock('./samples', () => ({
  audioBytes: async () => 0,
  deleteSample: async () => {},
  readSampleData: async () => new ArrayBuffer(0),
  samplesWithAudio: async () => new Set<string>(),
  storeSampleAudio: (s: unknown) => mock.storeSampleAudio(s),
}));
jest.mock('./store', () => ({
  errorText: (e: unknown) => String(e),
  flushSave: async () => {},
  getState: () => ({ project: { id: 'open', updatedAt: 0, tracks: [] } }),
  openProject: () => {},
  replaceOpenProject: () => {},
  setSamples: () => {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setState: (patch: any) => { mock.syncState = typeof patch === 'function' ? patch({ sync: {} }) : patch; },
  toast: () => {},
}));

import { fetchSampleAudio, resetSync, syncNow } from './sync';

beforeEach(() => {
  mock.kv.clear();
  mock.projects = [];
  mock.samples = [];
  for (const k of Object.keys(mock.listing)) delete mock.listing[k];
  mock.download = async () => new ArrayBuffer(0);
  mock.storeSampleAudio.mockClear();
});

describe('Drive sync data safety', () => {
  it('a sample deleted while its audio downloads is not brought back', async () => {
    mock.samples = [{ id: 'drive:1', name: 'Kick.wav', driveId: 'd1' }];
    const dl = deferred<ArrayBuffer>();
    mock.download = () => dl.promise;
    const fetching = fetchSampleAudio(mock.samples[0] as never);
    await new Promise((r) => setTimeout(r, 10));
    mock.samples = []; // the user deletes it meanwhile
    dl.resolve(new ArrayBuffer(8));
    expect(await fetching).toBeUndefined();
    expect(mock.storeSampleAudio).not.toHaveBeenCalled();
  });

  it('signing out while a sync runs leaves no memory of the old account behind', async () => {
    // Account X has one project in Drive; the sync is still listing when the user signs out.
    const list = deferred<unknown[]>();
    mock.listing.projects = () => list.promise;
    mock.download = async () => new TextEncoder().encode(JSON.stringify({ id: 'p1', updatedAt: 5, name: 'Tune' })).buffer as ArrayBuffer;
    const sync = syncNow();
    await new Promise((r) => setTimeout(r, 10));
    const reset = resetSync();
    list.resolve([{ id: 'f1', name: 'Tune.loopvx.json', appProperties: { pid: 'p1', updatedAt: '5' } }]);
    await Promise.all([sync, reset]);
    const memory = mock.kv.get('driveSync') as { projects: { synced: string[] }; lastSyncAt?: number };
    expect(memory.projects.synced).toEqual([]); // else a sign-in with account Y would delete every "already synced" local project
    expect(memory.lastSyncAt ?? 0).toBe(0);
  });
});

describe('the harness itself', () => {
  it('a sync without sign-out does remember the project it synced', async () => {
    mock.listing.projects = async () => [{ id: 'f1', name: 'Tune.loopvx.json', appProperties: { pid: 'p1', updatedAt: '5' } }];
    mock.download = async () => new TextEncoder().encode(JSON.stringify({ id: 'p1', updatedAt: 5, name: 'Tune' })).buffer as ArrayBuffer;
    await syncNow();
    const memory = mock.kv.get('driveSync') as { projects: { synced: string[] } };
    expect(memory?.projects.synced).toEqual(['p1']);
  });
});
