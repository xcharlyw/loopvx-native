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
  samples: [] as { id: string; name: string; driveId?: string; updatedAt?: number; category?: string; addedAt?: number }[],
  listing: {} as Record<string, () => Promise<unknown[]>>,
  download: (async () => new ArrayBuffer(0)) as (id: string) => Promise<ArrayBuffer>,
  readSampleData: (async () => new ArrayBuffer(0)) as (sample?: { name?: string }) => Promise<ArrayBuffer>,
  copyFile: (async () => ({ id: 'copy' })) as () => Promise<unknown>,
  linked: true,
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
  driveLinked: async () => mock.linked,
  folder: async (role: string) => role,
  childrenOf: (dir: string) => (mock.listing[dir] ? mock.listing[dir]() : Promise.resolve([])),
  download: (id: string) => mock.download(id),
  createFile: async () => ({ id: 'new' }),
  updateFile: async () => ({ id: 'upd' }),
  uploadLarge: async () => ({ id: 'up' }),
  copyFile: () => mock.copyFile(),
  trash: async () => {},
  forgetDriveToken: () => {},
  DriveAuthError: class DriveAuthError extends Error {},
  DriveRequestError: class DriveRequestError extends Error {
    status = 0;
    missing = false;
  },
}));
jest.mock('./samples', () => ({
  audioBytes: async () => new Map(),
  deleteSample: async () => {},
  readSampleData: (sample?: { name?: string }) => mock.readSampleData(sample),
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

import { DriveAuthError } from './drive';
import { fetchSampleAudio, resetSync, sampleData, syncNow } from './sync';

beforeEach(() => {
  mock.kv.clear();
  mock.projects = [];
  mock.samples = [];
  for (const k of Object.keys(mock.listing)) delete mock.listing[k];
  mock.download = async () => new ArrayBuffer(0);
  mock.readSampleData = async () => new ArrayBuffer(0);
  mock.copyFile = async () => ({ id: 'copy' });
  mock.linked = true;
  mock.storeSampleAudio.mockClear();
  mock.syncState = undefined;
});

function syncResult() {
  return (mock.syncState as { sync: { state: string; warning?: string; needsSignIn?: boolean; problems?: { id: string; kind: string; name: string }[] } }).sync;
}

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

describe('missing audio is not the same as a Drive error (issues #157, #158)', () => {
  const sample = (extra: { driveId?: string } = {}) => {
    mock.samples = [{ id: 's1', name: 'Vox.wav', category: 'vocal', addedAt: 1, updatedAt: Date.now(), ...extra }];
  };

  it('counts a confirmed miss (no local file, Drive 404 or empty) as missing', async () => {
    sample();
    mock.readSampleData = async () => {
      throw new Error('Audio für "Vox.wav" nicht gefunden');
    };
    await syncNow({ manual: true });
    expect(syncResult().problems).toEqual([{ id: 's1', name: 'Vox.wav', kind: 'missing' }]);
    expect(syncResult().warning).toContain('ohne Audio');

    sample({ driveId: 'd1' });
    mock.copyFile = async () => {
      throw new Error('refused');
    };
    mock.download = async () => {
      throw new Error('Google Drive 404: File not found');
    };
    await syncNow({ manual: true });
    expect(syncResult().problems?.map((p) => p.kind)).toEqual(['missing']);

    mock.download = async () => {
      throw new Error('Google Drive 410: Gone');
    };
    await syncNow({ manual: true });
    expect(syncResult().problems?.map((p) => p.kind)).toEqual(['missing']);

    mock.download = async () => new ArrayBuffer(0);
    await syncNow({ manual: true });
    expect(syncResult().problems?.map((p) => p.kind)).toEqual(['missing']);
  });

  it('counts offline and Drive 5xx as unchecked, without the delete wording', async () => {
    sample();
    mock.readSampleData = async () => {
      throw new TypeError('Failed to fetch');
    };
    await syncNow({ manual: true });
    expect(syncResult().problems).toEqual([{ id: 's1', name: 'Vox.wav', kind: 'unchecked' }]);
    expect(syncResult().warning).toContain('konnte nicht geprüft werden, später erneut versuchen');
    expect(syncResult().warning).not.toContain('ohne Audio');
    expect(syncResult().warning).not.toContain('löschen');

    sample({ driveId: 'd1' });
    mock.copyFile = async () => {
      throw new Error('refused');
    };
    mock.readSampleData = async () => {
      throw new Error('Audio für "Vox.wav" nicht gefunden');
    };
    mock.download = async () => {
      throw new Error('Google Drive 503: Backend Error');
    };
    await syncNow({ manual: true });
    expect(syncResult().problems?.map((p) => p.kind)).toEqual(['unchecked']);
    expect(syncResult().warning).not.toContain('ohne Audio');
  });

  it('rethrows an expired Drive sign-in instead of calling the sample missing', async () => {
    sample({ driveId: 'd1' });
    mock.copyFile = async () => {
      throw new Error('refused');
    };
    mock.readSampleData = async () => {
      throw new Error('Audio für "Vox.wav" nicht gefunden');
    };
    mock.download = async () => {
      throw new DriveAuthError('Google-Drive-Zugriff abgelaufen, bitte neu mit Google anmelden');
    };
    await syncNow({ manual: true });
    expect(syncResult().state).toBe('error');
    expect(syncResult().needsSignIn).toBe(true);
    expect(syncResult().problems).toBeUndefined();
  });

  it('sampleData keeps a Drive failure instead of turning it into "not found"', async () => {
    const s = { id: 's1', name: 'Kick.wav', category: 'kick' as const, addedAt: 1, driveId: 'd1' };
    mock.samples = [s];
    mock.readSampleData = async () => {
      throw new Error('Audio für "Kick.wav" nicht gefunden');
    };
    mock.download = async () => {
      throw new Error('Google Drive 503: Backend Error');
    };
    await expect(sampleData(s)).rejects.toThrow(/503/);

    mock.download = async () => {
      throw new Error('Google Drive 404: File not found');
    };
    await expect(sampleData(s)).rejects.toThrow(/nicht gefunden/);

    mock.download = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(sampleData(s)).rejects.toThrow(/Failed to fetch/);

    mock.linked = false;
    await expect(sampleData(s)).rejects.toThrow(/nicht verbunden/);

    mock.linked = true;
    let reads = 0;
    mock.readSampleData = async () => {
      reads += 1;
      if (reads === 1) throw new Error('Audio für "Kick.wav" nicht gefunden');
      return new ArrayBuffer(0);
    };
    mock.download = async () => new ArrayBuffer(0);
    await expect(sampleData(s)).rejects.toThrow(/nicht gefunden/);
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
