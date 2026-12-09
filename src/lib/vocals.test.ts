jest.mock('./supabase', () => ({ getSession: jest.fn(async () => ({ access_token: 'token' })) }));
jest.mock('./elevenKey', () => ({ elevenHeaders: jest.fn(async () => ({})) }));
jest.mock('./samples', () => ({
  storeSampleAudio: jest.fn(async (sample: unknown) => sample),
  deleteSample: jest.fn(async () => undefined),
}));
jest.mock('../audio/engine', () => ({ engine: { loadBuffer: jest.fn() } }));
jest.mock('./store', () => ({
  getState: jest.fn(),
  setSamples: jest.fn(),
  setState: jest.fn(),
  updateProject: jest.fn(),
  removeSamples: jest.fn(async () => undefined),
  toast: jest.fn(),
  setClipSelection: jest.fn(),
}));
jest.mock('../storage/db', () => ({ db: { getProjects: jest.fn(async () => []), deleteSample: jest.fn(async () => undefined) } }));

import { engine } from '../audio/engine';
import { storeSampleAudio } from './samples';
import { getState, removeSamples, updateProject } from './store';
import { generateVocal } from './vocals';

const state = {
  project: { id: 'p1', bpm: 155, key: 'A minor', tracks: [], sceneCount: 8 },
  cursor: 4,
  selectedTrackId: null,
  samples: [],
};

const abortError = () => {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
};

describe('generateVocal abort', () => {
  beforeEach(() => {
    jest.mocked(getState).mockReturnValue(state as never);
    jest.mocked(storeSampleAudio).mockReset();
    jest.mocked(storeSampleAudio).mockImplementation(async (sample) => sample);
    jest.mocked(updateProject).mockReset();
    jest.mocked(removeSamples).mockClear();
    jest.mocked(engine.loadBuffer).mockReset();
  });

  it('aborts the fetch and leaves no clip or sample', async () => {
    const ac = new AbortController();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      expect(init?.signal).toBe(ac.signal);
      ac.abort();
      return Promise.reject(abortError());
    });
    await expect(
      generateVocal({ prompt: 'dunkle Stimme', lyrics: 'Nacht', bars: 8, vocalsOnly: true, language: 'de', style: 'rap' }, { signal: ac.signal }),
    ).rejects.toMatchObject({ name: 'VocalAbort' });
    expect(fetchSpy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: ac.signal }));
    expect(storeSampleAudio).not.toHaveBeenCalled();
    expect(updateProject).not.toHaveBeenCalled();
    expect(removeSamples).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('removes a sample it already stored when the request is aborted before the clip', async () => {
    const ac = new AbortController();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(new Uint8Array([1, 2, 3]).buffer, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    });
    jest.mocked(storeSampleAudio).mockImplementation(async (sample) => {
      ac.abort();
      return sample;
    });
    await expect(
      generateVocal({ prompt: 'dunkle Stimme', lyrics: 'Nacht', bars: 8, vocalsOnly: true }, { signal: ac.signal }),
    ).rejects.toMatchObject({ name: 'VocalAbort' });
    expect(storeSampleAudio).toHaveBeenCalled();
    expect(removeSamples).toHaveBeenCalled();
    expect(updateProject).not.toHaveBeenCalled();
    expect(engine.loadBuffer).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
