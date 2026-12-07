// Free stem separation in the browser: the tune is decoded here and handed to a Web Worker (public/stems/worker.js, built by
// scripts/build-stems.js) that runs SCNet (MIT, 13 MB int8 ONNX from Hugging Face, kept in the Cache API) with onnxruntime-web,
// on the graphics card (WebGPU) where there is one, else on the CPU (WebAssembly, single-threaded: no COOP/COEP headers).
import { engine } from '../audio/engine';
import { chunkPlan, overlapBefore, stitchInto } from './stemChunks';
import { BROWSER_STEMS, CHUNK_OVERLAP_SEC, CHUNK_SEC, MAX_LOCAL_MINUTES, TooLongForBrowser, type LocalStep } from './stemTexts';

export const WORKER_URL = '/stems/worker.js';

export const localEnv = () => {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const ua = nav?.userAgent ?? '';
  // iPadOS reports itself as a Mac: a touch screen on a "Mac" is an iPad
  const ipad = /Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1;
  return {
    web: typeof window !== 'undefined',
    mobile: /iPhone|iPad|iPod|Android|Mobile/i.test(ua) || ipad,
    worker: typeof Worker !== 'undefined',
    wasm: typeof WebAssembly !== 'undefined',
  };
};

export interface LocalStems {
  sampleRate: number;
  /** in our stem labels and order: Drums, Bass, Synth + FX, Vocal */
  stems: { stem: string; channels: Float32Array[] }[];
  device: string;
}

let running: Worker | null = null;

/** Stops a running separation (the worker is terminated: the model's memory is freed at once). */
export function cancelLocal() {
  running?.terminate();
  running = null;
}

/** Decodes the tune's bytes and separates it in the worker. Rejects with a German message. */
export async function separateLocally(data: ArrayBuffer, onStep: (s: LocalStep) => void, signal?: AbortSignal): Promise<LocalStems> {
  onStep({ phase: 'decode' });
  const buffer = await engine.decodePreview(data.slice(0));
  if (buffer.duration > MAX_LOCAL_MINUTES * 60) throw new TooLongForBrowser(buffer.duration);
  const ch0 = buffer.getChannelData(0);
  const channels = [ch0, buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0];
  return separateChannels(channels, buffer.sampleRate, onStep, signal);
}

type Runner = (channels: Float32Array[], sampleRate: number, onStep: (s: LocalStep) => void, signal?: AbortSignal) => Promise<LocalStems>;

/**
 * Separates the tune in pieces of CHUNK_SEC (CHUNK_OVERLAP_SEC overlap), one fresh worker each: the worker is terminated after
 * its piece, so the model's WebAssembly memory is freed and the peak stays that of one minute of audio whatever the tune's length.
 * The pieces' stems are crossfaded into whole-tune buffers; progress counts over all pieces.
 */
export async function separateChannels(channels: Float32Array[], sampleRate: number, onStep: (s: LocalStep) => void, signal?: AbortSignal, run: Runner = runWorker): Promise<LocalStems> {
  const total = channels[0].length;
  const plan = chunkPlan(total, sampleRate, CHUNK_SEC, CHUNK_OVERLAP_SEC);
  const whole = new Map<string, Float32Array[]>();
  let device = '';
  let rate = sampleRate;
  for (let i = 0; i < plan.length; i++) {
    if (signal?.aborted) throw new Error('Abgebrochen.');
    const { start, end } = plan[i];
    // copies: the worker takes the buffers over (transferables)
    const piece = channels.map((c) => c.slice(start, end));
    const got = await run(
      piece,
      sampleRate,
      (s) => {
        if (s.phase !== 'separate') return onStep(s);
        // the whole tune as one count: piece i of n, its own progress inside
        const frac = s.total > 0 ? s.done / s.total : 0;
        onStep({ phase: 'separate', done: Math.round((i + frac) * 100), total: plan.length * 100, device: s.device });
      },
      signal,
    );
    device = got.device || device;
    rate = got.sampleRate;
    if (rate !== sampleRate) throw new Error(`Trennung im Browser fehlgeschlagen: Abtastrate ${rate} statt ${sampleRate}.`);
    const fadeIn = overlapBefore(plan, i);
    const fadeOut = i + 1 < plan.length ? overlapBefore(plan, i + 1) : 0;
    for (const { stem, channels: chs } of got.stems) {
      if (!whole.has(stem)) whole.set(stem, chs.map(() => new Float32Array(total)));
      const out = whole.get(stem)!;
      chs.forEach((c, k) => out[k] && stitchInto(out[k], c, start, fadeIn, fadeOut));
    }
  }
  const order = Object.values(BROWSER_STEMS);
  const stems = order.filter((s) => whole.has(s)).map((stem) => ({ stem, channels: whole.get(stem)! }));
  return { sampleRate: rate, stems, device };
}

/** The worker conversation (also used by the tests with a fake Worker). */
export function runWorker(channels: Float32Array[], sampleRate: number, onStep: (s: LocalStep) => void, signal?: AbortSignal, url = WORKER_URL): Promise<LocalStems> {
  cancelLocal();
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(url, { type: 'module' });
    } catch (e) {
      reject(new Error(`Der Browser kann die Trennung nicht starten (${String((e as Error)?.message ?? e)}).`));
      return;
    }
    running = worker;
    let device = '';
    const end = () => {
      signal?.removeEventListener('abort', abort);
      if (running === worker) running = null;
      worker.terminate();
    };
    const abort = () => {
      end();
      reject(new Error('Abgebrochen.'));
    };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort);
    worker.onmessage = (e: MessageEvent) => {
      const m = e.data as { type: string; [k: string]: unknown };
      if (m.type === 'device') device = String(m.device);
      else if (m.type === 'progress') {
        const done = Number(m.done) || 0;
        const total = Number(m.total) || 0;
        onStep(m.phase === 'download' ? { phase: 'download', done, total } : { phase: 'separate', done, total, device });
      } else if (m.type === 'done') {
        end();
        const raw = m.stems as Record<string, Float32Array[]>;
        const stems = Object.keys(BROWSER_STEMS)
          .filter((k) => raw[k]?.length)
          .map((k) => ({ stem: BROWSER_STEMS[k], channels: raw[k] }));
        resolve({ sampleRate: Number(m.sampleRate) || sampleRate, stems, device: String(m.device ?? device) });
      } else if (m.type === 'error') {
        end();
        reject(new Error(localErrorText(String(m.message))));
      }
    };
    worker.onerror = (e: ErrorEvent) => {
      end();
      reject(new Error(localErrorText(e.message || 'Worker-Fehler')));
    };
    worker.postMessage({ type: 'run', channels, sampleRate, model: 'scnet' }, channels.map((c) => c.buffer));
  });
}

/** A worker error in words for Karl (memory, download, anything else as it came). */
export function localErrorText(msg: string): string {
  if (/memory|allocation|out of bounds|RangeError/i.test(msg)) return `Zu wenig Speicher für die Trennung im Browser. Schließ andere Tabs oder nimm einen kürzeren Tune. (${msg.slice(0, 120)})`;
  if (/fetch|network|Failed to load|huggingface|sha-?256/i.test(msg)) return `Das Trenn-Modell ließ sich nicht laden (Internet oder Firmen-Filter?). (${msg.slice(0, 120)})`;
  return `Trennung im Browser fehlgeschlagen: ${msg.slice(0, 200)}`;
}
