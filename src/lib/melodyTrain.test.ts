// eslint-disable-next-line @typescript-eslint/no-require-imports
const { writeMidiFile: mockWrite } = jest.requireActual('./midi');

const mockKv = new Map<string, unknown>();
jest.mock('../storage/db', () => ({ db: { getKv: async (k: string) => mockKv.get(k), setKv: async (k: string, v: unknown) => void mockKv.set(k, v) } }));
jest.mock('./styleRun', () => ({ decode: jest.fn() }));
jest.mock('./midiFiles', () => ({ listMidiFiles: async () => [] }));
const mockRiff = [0, 1, 2, 3].flatMap((b) => [0, 2, 6, 8, 10].map((s, i) => ({ pitch: [65, 65, 68, 65, 72][i], start: b + s / 16, length: 1 / 16, velocity: 0.8 })));
const mockFiles: Record<string, Uint8Array> = { m1: mockWrite(mockRiff, { bpm: 155, lengthBars: 4 }), m2: mockWrite([], { bpm: 155, lengthBars: 1 }) };
jest.mock('./drive', () => ({
  download: async (id: string) => {
    if (id === 'bad') throw new Error('nope');
    return mockFiles[id].buffer.slice(mockFiles[id].byteOffset, mockFiles[id].byteOffset + mockFiles[id].byteLength);
  },
  driveLinked: async () => true,
  driveCanRead: async () => true,
  listFiles: async () => [{ id: 'm1', name: 'Rave_Hook_F.mid', parents: ['p'] }],
  folderInfo: async () => ({ name: 'HBVC MIDI' }),
}));

import { decode } from './styleRun';
import { driveMidiFolders, learnLoops, learnMidiFiles, resultText, training } from './melodyTrain';

describe('melody training runs', () => {
  it('learns MIDI files from Drive, names the empty and the unreadable ones, and saves', async () => {
    const r = await learnMidiFiles([
      { id: 'm1', name: 'Rave_Hook_F.mid' },
      { id: 'm2', name: 'Empty.mid' },
      { id: 'bad', name: 'Broken.mid' },
    ]);
    expect(r.phrases).toBe(1);
    expect(r.empty).toEqual(['Empty']);
    expect(r.failed).toEqual(['Broken']);
    expect(resultText(r, 'MIDI-Dateien')).toBe('1 Phrase aus 2 MIDI-Dateien gelernt, 1 ohne Melodie, 1 nicht lesbar.');
    expect(training().corpus[0]).toMatchObject({ name: 'Rave_Hook_F', source: 'midi', from: 'm1' });
    expect((mockKv.get('melodyCorpus') as unknown[]).length).toBe(1);
    // the folder list knows it is learned
    const [f] = await driveMidiFolders();
    expect(f).toMatchObject({ name: 'HBVC MIDI', fresh: 0 });
  });

  it('learns a synth loop from its audio (a saw riff at 150 BPM)', async () => {
    const sr = 22050;
    const spb = 240 / 150;
    const len = Math.floor(4 * spb * sr);
    const data = new Float32Array(len);
    const notes = [0, 1, 2, 3].flatMap((b) => [0, 4, 8, 12].map((s, i) => ({ t: (b + s / 16) * spb, f: 440 * 2 ** ([0, 0, 3, 7][i] / 12) })));
    for (const n of notes) {
      const a = Math.floor(n.t * sr);
      const b = Math.min(len, a + Math.floor(0.15 * sr));
      for (let i = a; i < b; i++) data[i] += 0.5 * (((i - a) * n.f) / sr % 1 - 0.5) * Math.exp(-(i - a) / sr / 0.2);
    }
    (decode as jest.Mock).mockResolvedValue({ sampleRate: sr, numberOfChannels: 1, getChannelData: () => data });
    const r = await learnLoops([{ id: 'loop1', name: 'Lead Loop 150 Am.wav', bpm: 150, key: 'A minor', category: 'synth', addedAt: 0 } as never]);
    expect(r.phrases).toBeGreaterThanOrEqual(1);
    const p = training().corpus.find((x) => x.from === 'loop1')!;
    const d = p.notes.slice(0, 4).map((x) => x.deg - p.notes[0].deg);
    expect(d).toEqual([0, 0, 2, 4]);
    expect(p.notes.slice(0, 4).map((x) => x.step)).toEqual([0, 4, 8, 12]);
  });
});
