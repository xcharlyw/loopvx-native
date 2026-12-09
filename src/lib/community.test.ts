import type { CommunitySample, Sample } from '../types';

const POSTGREST_MAX = 1000;

type QueryCall = { table: string; range?: [number, number]; limit?: number; ids?: string[]; orders: string[] };

const mock = {
  session: { user: { id: 'me' } } as { user: { id: string } } | null,
  tables: {} as Record<string, Record<string, unknown>[]>,
  calls: [] as QueryCall[],
  upload: (async () => ({ error: null })) as (...args: unknown[]) => Promise<{ error: { message?: string; status?: number; statusCode?: string } | null }>,
  download: (async () => ({ data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null })) as (path: string) => Promise<{ data: { arrayBuffer: () => Promise<ArrayBuffer> } | null; error: { message: string } | null }>,
  sampleData: (async () => new ArrayBuffer(4)) as (sample: Sample) => Promise<ArrayBuffer>,
  state: { project: { bpm: 150 }, samples: [] as { id: string }[] },
  playing: false,
  starts: [] as string[],
  stopped: 0,
  holdStart: false,
  releaseStart: () => {},
};

function mockQuery(table: string) {
  const call: QueryCall = { table, orders: [] };
  const api: Record<string, unknown> = {};
  const chain = () => api;
  api.select = chain;
  api.order = (col: string) => {
    call.orders.push(col);
    return api;
  };
  api.insert = chain;
  api.update = chain;
  api.delete = chain;
  api.eq = chain;
  api.limit = (n: number) => {
    call.limit = n;
    return api;
  };
  api.range = (from: number, to: number) => {
    call.range = [from, to];
    return api;
  };
  api.in = (_col: string, ids: string[]) => {
    call.ids = ids;
    return api;
  };
  api.single = () => Promise.resolve({ data: null, error: { message: 'unused' } });
  api.then = (onOk?: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => {
    mock.calls.push({ ...call, ids: call.ids?.slice(), orders: [...call.orders] });
    const key = table === 'community_samples' ? 'id' : 'sample_id';
    let rows = (mock.tables[table] ?? []).slice();
    if (call.ids) {
      const wanted = new Set(call.ids);
      rows = rows.filter((row) => wanted.has(String(row[key])));
    }
    const from = call.range?.[0] ?? 0;
    const to = call.range ? call.range[1] : call.limit != null ? from + call.limit - 1 : from + POSTGREST_MAX - 1;
    return Promise.resolve({ data: rows.slice(from, to + 1), error: null }).then(onOk, onErr);
  };
  return api;
}

jest.mock('./supabase', () => ({
  getSession: async () => mock.session,
  supabase: () => ({
    from: (table: string) => mockQuery(table),
    storage: { from: () => ({ upload: (path: string, data: ArrayBuffer) => mock.upload(path, data), download: (path: string) => mock.download(path), remove: async () => ({}) }) },
  }),
}));
jest.mock('./sync', () => ({ sampleData: (sample: Sample) => mock.sampleData(sample) }));
jest.mock('./samples', () => ({ previewSource: async (id: string) => id, storeSampleAudio: async (s: unknown) => s }));
jest.mock('./social', () => ({ loadProfiles: async () => {}, nameOf: (id: string) => id }));
jest.mock('./store', () => ({ getState: () => mock.state, setSamples: () => {} }));
jest.mock('../audio/engine', () => ({
  engine: {
    isPreviewing: () => mock.playing,
    stopPreview: () => {
      mock.playing = false;
      mock.stopped += 1;
    },
    preview: async () => {
      mock.playing = true;
    },
    decodePreview: async (source: string) => ({ source }),
    startPreview: async (buf: { source: string }) => {
      mock.starts.push(buf.source);
      mock.playing = true;
      if (mock.holdStart) await new Promise<void>((resolve) => { mock.releaseStart = resolve; });
    },
  },
}));

import { COMMUNITY_PAGE } from './sharing';
import { listSharedSamples, loadFeedback, previewingShared, shareSample, togglePreviewShared } from './community';

beforeEach(() => {
  mock.session = { user: { id: 'me' } };
  mock.tables = {};
  mock.calls = [];
  mock.upload = async () => ({ error: null });
  mock.download = async () => ({ data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null });
  mock.sampleData = async () => new ArrayBuffer(4);
  mock.state = { project: { bpm: 150 }, samples: [] };
  mock.playing = false;
  mock.starts = [];
  mock.stopped = 0;
  mock.holdStart = false;
  mock.releaseStart = () => {};
});

function row(i: number) {
  return {
    id: `s${i}`,
    user_id: 'u',
    name: `Loop ${i}`,
    category: 'kick',
    bpm: 150,
    key: null,
    size: 8,
    storage_path: `u/s${i}.wav`,
    visibility: 'public',
    created_at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
  };
}

function shared(id: string): CommunitySample {
  return { id, userId: 'u', name: id, category: 'kick', size: 8, storagePath: `u/${id}.wav`, visibility: 'public', createdAt: 0 };
}

const kick = { id: 'local', name: 'Hard Kick.wav', category: 'kick', addedAt: 0 } as Sample;

async function until(pred: () => boolean) {
  for (let i = 0; i < 40 && !pred(); i++) await new Promise((r) => setTimeout(r, 0));
  expect(pred()).toBe(true);
}

describe('sharing audio errors', () => {
  it('says the audio is nowhere only for a confirmed miss or an empty file', async () => {
    mock.sampleData = async () => {
      throw new Error('Audio für "Hard Kick.wav" nicht gefunden');
    };
    await expect(shareSample(kick, 'friends')).rejects.toThrow('weder auf diesem Gerät noch in Google Drive');
    mock.sampleData = async () => new ArrayBuffer(0);
    await expect(shareSample(kick, 'friends')).rejects.toThrow('weder auf diesem Gerät noch in Google Drive');
  });

  it('turns offline, an expired Drive sign-in and other failures into a retry, not a missing file', async () => {
    mock.sampleData = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(shareSample(kick, 'friends')).rejects.toThrow(/Keine Verbindung/);
    await expect(shareSample(kick, 'friends')).rejects.not.toThrow(/weder auf diesem Gerät/);

    mock.sampleData = async () => {
      const error = new Error('Google Drive ist nicht verbunden');
      error.name = 'DriveAuthError';
      throw error;
    };
    await expect(shareSample(kick, 'friends')).rejects.toThrow(/neu anmelden/);

    mock.sampleData = async () => {
      throw new Error('Google Drive 503: Backend Error');
    };
    await expect(shareSample(kick, 'friends')).rejects.toThrow(/später erneut versuchen/);
    await expect(shareSample(kick, 'friends')).rejects.not.toThrow(/weder auf diesem Gerät/);
  });

  it('maps a storage failure to German as well', async () => {
    mock.upload = async () => ({ error: { message: 'Failed to fetch' } });
    await expect(shareSample(kick, 'public')).rejects.toThrow(/Keine Verbindung/);
    mock.upload = async () => ({ error: { message: 'Object not found', statusCode: '404' } });
    await expect(shareSample(kick, 'public')).rejects.toThrow(/Existiert nicht mehr/);
  });
});

describe('community lists are not silently capped', () => {
  it('pages the sample list past the old limit of 300', async () => {
    mock.tables.community_samples = Array.from({ length: 450 }, (_, i) => row(i));
    const list = await listSharedSamples();
    expect(list).toHaveLength(450);
    const calls = mock.calls.filter((c) => c.table === 'community_samples');
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every((c) => c.limit == null && c.range)).toBe(true);
    expect(calls.every((c) => c.orders[0] === 'created_at' && c.orders[1] === 'id')).toBe(true);
  });

  it('orders by id so tied timestamps cannot skip a row, and drops an id that still appears twice', async () => {
    const tied = new Date(1_700_000_000_000).toISOString();
    mock.tables.community_samples = [
      { ...row(1), id: 'b', created_at: tied },
      { ...row(2), id: 'a', created_at: tied },
      { ...row(1), id: 'b', created_at: tied },
    ];
    const list = await listSharedSamples();
    expect(list.map((s) => s.id)).toEqual(['b', 'a']);
    expect(mock.calls.filter((c) => c.table === 'community_samples').every((c) => c.orders.includes('id'))).toBe(true);
  });

  it('a one-page read does not continue into the rest of the table', async () => {
    mock.tables.community_samples = Array.from({ length: 450 }, (_, i) => row(i));
    const page = await listSharedSamples({ maxPages: 1 });
    expect(page).toHaveLength(COMMUNITY_PAGE);
    expect(mock.calls.filter((c) => c.table === 'community_samples')).toHaveLength(1);
  });

  it('pages comments and reactions, and chunks the id filter', async () => {
    mock.tables.sample_comments = Array.from({ length: 600 }, (_, i) => ({
      id: `c${i}`,
      sample_id: 's0',
      user_id: 'u',
      body: i === 0 ? 'oldest' : i === 599 ? 'newest' : 'hi',
      created_at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
    }));
    mock.tables.sample_reactions = Array.from({ length: 1100 }, (_, i) => ({ sample_id: 's0', user_id: `u${i}`, emoji: '❤️' }));
    const one = await loadFeedback(['s0']);
    expect(one.comments).toHaveLength(600);
    expect(one.comments.map((c) => c.body)).toEqual(expect.arrayContaining(['oldest', 'newest']));
    expect(one.reactions).toHaveLength(1100);
    expect(mock.calls.filter((c) => c.table === 'sample_comments').every((c) => c.limit == null)).toBe(true);
    expect(mock.calls.filter((c) => c.table === 'sample_reactions').every((c) => c.limit == null && c.range)).toBe(true);

    mock.calls = [];
    mock.tables.sample_comments = [];
    mock.tables.sample_reactions = Array.from({ length: 100 }, (_, i) => ({ sample_id: `s${i}`, user_id: 'u', emoji: '🔥' }));
    const many = await loadFeedback(Array.from({ length: 100 }, (_, i) => `s${i}`));
    expect(many.reactions).toHaveLength(100);
    const ins = mock.calls.filter((c) => c.ids);
    expect(ins.length).toBeGreaterThan(0);
    expect(ins.every((c) => (c.ids?.length ?? 0) <= 40)).toBe(true);
  });
});

describe('shared sample preview', () => {
  it('plays only the latest tap when a second sample is chosen while the first is still loading', async () => {
    const resolvers: ((value: { data: { arrayBuffer: () => Promise<ArrayBuffer> }; error: null }) => void)[] = [];
    mock.download = () => new Promise((resolve) => resolvers.push(resolve));
    const blob = { data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null };
    const first = togglePreviewShared(shared('a'));
    const second = togglePreviewShared(shared('b'));
    expect(resolvers).toHaveLength(2);
    resolvers[0](blob);
    resolvers[1](blob);
    await Promise.all([first, second]);
    expect(mock.starts).toEqual(['community-b']);
    expect(previewingShared()).toBe('b');
  });

  it('a second tap on the same sample while it is loading does not start two plays', async () => {
    const resolvers: ((value: { data: { arrayBuffer: () => Promise<ArrayBuffer> }; error: null }) => void)[] = [];
    mock.download = () => new Promise((resolve) => resolvers.push(resolve));
    const blob = { data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null };
    const first = togglePreviewShared(shared('c'));
    const second = togglePreviewShared(shared('c'));
    resolvers.forEach((resolve) => resolve(blob));
    await Promise.all([first, second]);
    expect(mock.starts).toEqual(['community-c']);
    expect(previewingShared()).toBe('c');
  });

  it('drops a play that finishes after a newer tap already took over', async () => {
    mock.holdStart = true;
    const resolvers: ((value: { data: { arrayBuffer: () => Promise<ArrayBuffer> }; error: null }) => void)[] = [];
    mock.download = () => new Promise((resolve) => resolvers.push(resolve));
    const blob = { data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null };
    const first = togglePreviewShared(shared('d'));
    await until(() => resolvers.length === 1);
    resolvers[0](blob);
    await until(() => mock.starts.length === 1);
    const second = togglePreviewShared(shared('e'));
    await until(() => resolvers.length === 2);
    resolvers[1](blob);
    mock.holdStart = false;
    mock.releaseStart();
    await Promise.all([first, second]);
    expect(mock.starts).toEqual(['community-d', 'community-e']);
    expect(previewingShared()).toBe('e');
  });
});
