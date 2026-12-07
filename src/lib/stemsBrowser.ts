// Native: the free browser separation needs a Web Worker with WebAssembly/WebGPU and a lot of memory; the app uses the server path.
import type { LocalStep } from './stemTexts';

export const localEnv = () => ({ web: false, mobile: true, worker: false, wasm: false });

export interface LocalStems {
  sampleRate: number;
  stems: { stem: string; channels: Float32Array[] }[];
  device: string;
}

export async function separateLocally(_data: ArrayBuffer, _onStep: (s: LocalStep) => void, _signal?: AbortSignal): Promise<LocalStems> {
  throw new Error('Die Gratis-Trennung geht nur am Computer im Browser (Chrome oder Safari).');
}

export const cancelLocal = () => undefined;
