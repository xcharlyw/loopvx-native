import { BROWSER_STEMS, MAX_LOCAL_MINUTES, TooLongForBrowser, browserCostText, canSeparateLocally, localMinutes, localStepLine, stemModeFor } from './stemTexts';
import { localErrorText, runWorker, separateChannels, separateLocally, type LocalStems } from './stemsBrowser.web';
import { engine } from '../audio/engine';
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
    expect(localStepLine({ phase: 'separate', done: 3, total: 31, device: 'webgpu' })).toBe('Trenne auf deinem Computer (Grafikkarte) 10 % …');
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
    expect(steps).toEqual(['Lade das Trenn-Modell (einmalig, 13 MB) 100 % …', 'Trenne auf deinem Computer (Prozessor) 50 % …']);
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

describe('separation in pieces', () => {
  const sr = 100;
  // a fake worker that "separates" a piece into drums = input and bass = half the input
  const runs: number[] = [];
  const fake = async (chs: Float32Array[], rate: number, onStep: (s: never) => void): Promise<LocalStems> => {
    runs.push(chs[0].length);
    (onStep as (s: unknown) => void)({ phase: 'separate', done: 1, total: 2, device: 'wasm' });
    (onStep as (s: unknown) => void)({ phase: 'separate', done: 2, total: 2, device: 'wasm' });
    return { sampleRate: rate, device: 'wasm', stems: [{ stem: 'Bass', channels: chs.map((c) => c.map((v) => v / 2)) }, { stem: 'Drums', channels: chs.map((c) => c.slice()) }] };
  };

  it('runs one worker per minute, stitches the stems back seamlessly and counts progress over the whole tune', async () => {
    runs.length = 0;
    const total = 150 * sr; // 2:30
    const left = Float32Array.from({ length: total }, (_, i) => Math.sin(i / 13));
    const right = Float32Array.from({ length: total }, (_, i) => Math.cos(i / 9));
    const steps: number[] = [];
    const out = await separateChannels([left, right], sr, (s) => s.phase === 'separate' && steps.push(s.done / s.total), undefined, fake);
    expect(runs).toEqual([6000, 6000, 3800]);
    expect(out.stems.map((s) => s.stem)).toEqual(['Drums', 'Bass']);
    for (let i = 0; i < total; i += 37) {
      expect(out.stems[0].channels[0][i]).toBeCloseTo(left[i], 5);
      expect(out.stems[0].channels[1][i]).toBeCloseTo(right[i], 5);
      expect(out.stems[1].channels[0][i]).toBeCloseTo(left[i] / 2, 5);
    }
    expect(steps[steps.length - 1]).toBe(1);
    expect(steps.every((v, k) => k === 0 || v >= steps[k - 1])).toBe(true);
    // the input is not handed over (the page keeps it), pieces are copies
    expect(left.length).toBe(total);
  });

  it('stops between pieces when cancelled', async () => {
    const ac = new AbortController();
    let n = 0;
    const p = separateChannels([new Float32Array(200 * sr)], sr, () => undefined, ac.signal, async (chs, rate, onStep, signal) => {
      n++;
      ac.abort();
      return fake(chs, rate, onStep as never);
    });
    await expect(p).rejects.toThrow('Abgebrochen.');
    expect(n).toBe(1);
  });

  it('refuses a tune over the limit with a message that names the server', async () => {
    (engine as unknown as { decodePreview: unknown }).decodePreview = async () => ({ duration: MAX_LOCAL_MINUTES * 60 + 5, sampleRate: sr, numberOfChannels: 1, getChannelData: () => new Float32Array(1) });
    const err = await separateLocally(new ArrayBuffer(4), () => undefined).catch((e) => e);
    expect(err).toBeInstanceOf(TooLongForBrowser);
    expect(err.message).toMatch(/8:05 lang.*bis 8 Minuten.*Server/);
  });
});
