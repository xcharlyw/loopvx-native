import { BROWSER_STEMS, browserCostText, canSeparateLocally, localMinutes, localStepLine, stemModeFor } from './stemTexts';
import { localErrorText, runWorker } from './stemsBrowser.web';
import { stemKindOf } from './referenceArrange';
import { encodeWav } from '../audio/wav';

jest.mock('../audio/engine', () => ({ engine: {} }));

const desktop = { web: true, mobile: false, worker: true, wasm: true };

describe('engine choice', () => {
  it('uses the browser on a computer by default, the server on a phone', () => {
    expect(stemModeFor(null, desktop)).toBe('browser');
    expect(stemModeFor('server', desktop)).toBe('server');
    expect(stemModeFor('browser', { ...desktop, mobile: true })).toBe('server');
    expect(stemModeFor(null, { ...desktop, worker: false })).toBe('server');
    expect(canSeparateLocally({ ...desktop, web: false })).toBe(false);
  });
  it('words the cost and the progress', () => {
    expect(browserCostText(300)).toMatch(/Gratis.*ca\. 5–10 Minuten.*13 MB/);
    expect(localMinutes(300, true)).toBe('5–7');
    expect(localStepLine({ phase: 'download', done: 4, total: 10 })).toMatch(/40 %/);
    expect(localStepLine({ phase: 'separate', done: 3, total: 31, device: 'webgpu' })).toBe('Trenne auf deinem Computer (Grafikkarte): 3 / 31 …');
    expect(localErrorText('RangeError: Array buffer allocation failed')).toMatch(/Zu wenig Speicher/);
  });
  it('names the 4 stems so the reference reading and the rebuild find them', () => {
    expect(Object.values(BROWSER_STEMS).map((s) => stemKindOf(`Tune - ${s}.wav`))).toEqual(['drums', 'bass', 'synth', 'vocal']);
  });
});

class FakeWorker {
  static last: FakeWorker;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  posted: { data: { type: string; channels: Float32Array[]; sampleRate: number }; transfer: ArrayBuffer[] } | null = null;
  terminated = false;
  constructor(
    readonly url: string,
    readonly opts: { type: string },
  ) {
    FakeWorker.last = this;
  }
  postMessage(data: never, transfer: ArrayBuffer[]) {
    this.posted = { data, transfer };
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    this.onmessage?.({ data });
  }
}

describe('worker conversation', () => {
  beforeAll(() => ((globalThis as unknown as { Worker: unknown }).Worker = FakeWorker));

  it('sends the audio as transferables, reports progress and returns the stems in our order', async () => {
    const steps: string[] = [];
    const ch = [new Float32Array(8), new Float32Array(8)];
    const p = runWorker(ch, 44100, (s) => steps.push(localStepLine(s)));
    const w = FakeWorker.last;
    expect(w.url).toBe('/stems/worker.js');
    expect(w.opts.type).toBe('module');
    expect(w.posted?.data).toMatchObject({ type: 'run', sampleRate: 44100 });
    expect(w.posted?.transfer).toHaveLength(2);
    w.emit({ type: 'device', device: 'wasm' });
    w.emit({ type: 'progress', phase: 'download', done: 13, total: 13 });
    w.emit({ type: 'progress', phase: 'separate', done: 1, total: 2 });
    const stem = (v: number) => [new Float32Array(4).fill(v), new Float32Array(4).fill(v)];
    w.emit({ type: 'done', sampleRate: 44100, device: 'wasm', stems: { vocals: stem(4), other: stem(3), bass: stem(2), drums: stem(1) } });
    const out = await p;
    expect(out.stems.map((s) => s.stem)).toEqual(['Drums', 'Bass', 'Synth + FX', 'Vocal']);
    expect(out.stems[0].channels[0][0]).toBe(1);
    expect(steps).toEqual(['Lade das Trenn-Modell (einmalig, 13 MB) 100 % …', 'Trenne auf deinem Computer (Prozessor): 1 / 2 …']);
    expect(w.terminated).toBe(true);
    // the WAV of a stem is a plain 16-bit stereo file
    const wav = encodeWav({ sampleRate: out.sampleRate, channels: out.stems[0].channels });
    expect(wav.byteLength).toBe(44 + 4 * 2 * 2);
  });

  it('rejects with the error in words and on cancel', async () => {
    const p = runWorker([new Float32Array(2)], 48000, () => undefined);
    FakeWorker.last.emit({ type: 'error', message: 'Failed to fetch model' });
    await expect(p).rejects.toThrow(/Trenn-Modell ließ sich nicht laden/);
    const ac = new AbortController();
    const q = runWorker([new Float32Array(2)], 48000, () => undefined, ac.signal);
    const w = FakeWorker.last;
    ac.abort();
    await expect(q).rejects.toThrow('Abgebrochen.');
    expect(w.terminated).toBe(true);
  });
});
