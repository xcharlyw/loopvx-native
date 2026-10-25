import type { Sample } from '../types';
import type { RefAnalysis } from './refRun';

// The decision flow of reading a reference tune: stems when possible, else signal processing. The DSP is tested in refStems.test.ts.

const mockState = { samples: [] as Sample[] };
const mockSession = jest.fn();
const mockDrive = jest.fn();
const mockSeparate = jest.fn();

jest.mock('../audio/engine', () => ({ engine: {} }));
jest.mock('./store', () => ({ getState: () => mockState, upsertSamples: jest.fn(), errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }));
jest.mock('./supabase', () => ({ getSession: () => mockSession() }));
jest.mock('./drive', () => ({ driveLinked: () => mockDrive() }));
jest.mock('./samples', () => ({ readSampleData: async () => new ArrayBuffer(8), sampleSource: async () => new ArrayBuffer(8) }));
jest.mock('./stems', () => ({ separateTune: (...a: unknown[]) => mockSeparate(...a) }));

// eslint-disable-next-line import/first
import { readReference } from './refRun';

const sample: Sample = { id: 'ref', name: 'Kirk - The Clock.mp3', category: 'kick', addedAt: 1 };
const stem = (kind: string): Sample => ({ id: `s-${kind}`, name: `Kirk - The Clock - ${kind}.mp3`, folder: 'Stems Export/Kirk - The Clock', category: 'kick', addedAt: 1 });
const analysis = (source: RefAnalysis['source']): RefAnalysis => ({ sampleId: 'ref', name: 'Kirk - The Clock', bpm: 155, offsetSec: 0, bars: 64, seconds: 100, sections: [], source });
const read = { fromStems: jest.fn(async () => analysis('stems')), fromMix: jest.fn(async () => analysis('signal')) };
const hooks = (ask: boolean) => ({ askSeparate: jest.fn(async () => ask), onStep: jest.fn() });

beforeEach(() => {
  jest.clearAllMocks();
  mockState.samples = [];
  mockSession.mockResolvedValue({ access_token: 't' });
  mockDrive.mockResolvedValue(true);
  mockSeparate.mockResolvedValue([]);
});

describe('readReference', () => {
  it('reads the stems already in the library without asking (nothing costs credits)', async () => {
    mockState.samples = [stem('Drums'), stem('Bass')];
    const h = hooks(true);
    const r = await readReference(sample, h, read);
    expect(r.analysis.source).toBe('stems');
    expect(h.askSeparate).not.toHaveBeenCalled();
    expect(mockSeparate).not.toHaveBeenCalled();
    expect(r.note).toBeUndefined();
  });

  it('asks before it separates, makes the stems, and reads them', async () => {
    mockSeparate.mockImplementation(async (_file: unknown, onStep: (s: string, d?: string) => void) => {
      onStep('separate');
      mockState.samples = [stem('Drums'), stem('Bass'), stem('Synth + FX')];
      return mockState.samples;
    });
    const h = hooks(true);
    const r = await readReference(sample, h, read);
    expect(h.askSeparate).toHaveBeenCalledWith('Kirk - The Clock');
    expect(mockSeparate).toHaveBeenCalledTimes(1);
    expect(h.onStep).toHaveBeenCalledWith(expect.stringContaining('ElevenLabs trennt'));
    expect(r.analysis.source).toBe('stems');
  });

  it('reads the mix when the user does not want to spend the credits', async () => {
    const h = hooks(false);
    const r = await readReference(sample, h, read);
    expect(mockSeparate).not.toHaveBeenCalled();
    expect(r.analysis.source).toBe('signal');
  });

  it('reads the mix, and says why, when not signed in or without Drive: it does not even ask', async () => {
    mockSession.mockResolvedValue(null);
    const h = hooks(true);
    const r = await readReference(sample, h, read);
    expect(h.askSeparate).not.toHaveBeenCalled();
    expect(r.analysis.source).toBe('signal');
    expect(r.note).toMatch(/Anmeldung/);
    mockSession.mockResolvedValue({});
    mockDrive.mockResolvedValue(false);
    expect((await readReference(sample, h, read)).note).toMatch(/Drive/);
  });

  it('falls back to the mix with the reason when ElevenLabs fails (no credits, no permission)', async () => {
    mockSeparate.mockRejectedValue(new Error('ElevenLabs: quota_exceeded'));
    const r = await readReference(sample, hooks(true), read);
    expect(r.analysis.source).toBe('signal');
    expect(r.note).toContain('quota_exceeded');
    expect(r.note).toContain('Signalverarbeitung');
  });

  it('falls back to the mix when the stems cannot be read', async () => {
    mockState.samples = [stem('Drums')];
    const broken = { ...read, fromStems: jest.fn(async () => { throw new Error('Audio fehlt'); }) };
    const r = await readReference(sample, hooks(true), broken);
    expect(r.analysis.source).toBe('signal');
    expect(r.note).toContain('Audio fehlt');
  });

  it('falls back when the separation answers but no stems arrive in the tune folder', async () => {
    mockSeparate.mockResolvedValue([stem('Drums')]); // reported, but not in the library state
    const r = await readReference(sample, hooks(true), read);
    expect(r.analysis.source).toBe('signal');
    expect(r.note).toMatch(/liegen nicht/);
  });
});
