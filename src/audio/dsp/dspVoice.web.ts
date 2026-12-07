// The new synth engine on the web: loads the AudioWorklet into a context and starts one AudioWorkletNode per note.
// react-native-audio-api's web classes wrap the browser's own objects (`ctx.context`, `node.node`), so the worklet node
// is a plain browser node connected to the wrapped destination.
import type { AudioNode, BaseAudioContext } from 'react-native-audio-api';
import type { SynthSettings } from '../../types';
import { dspSpec, specKeys, spectrumFor } from './spec';

export const DSP_URL = '/dsp/loopvx-synth.js';

type Raw = globalThis.BaseAudioContext;
const rawOf = (ctx: BaseAudioContext): Raw | undefined => (ctx as unknown as { context?: Raw }).context;

const loading = new WeakMap<Raw, Promise<boolean>>();
const ready = new WeakSet<Raw>();
/** Spectrum keys a context's worklet scope already holds (sent with an earlier note). */
const sent = new WeakMap<Raw, Set<string>>();

/** Load the worklet into a context (once); resolves false where AudioWorklet is missing or the file does not load. */
export function loadDsp(ctx: BaseAudioContext): Promise<boolean> {
  const raw = rawOf(ctx);
  if (!raw || !raw.audioWorklet || typeof AudioWorkletNode === 'undefined') return Promise.resolve(false);
  let p = loading.get(raw);
  if (!p) {
    p = raw.audioWorklet
      .addModule(DSP_URL)
      .then(() => {
        ready.add(raw);
        return true;
      })
      .catch((e) => {
        console.warn('[dsp] the new synth engine did not load, the classic one plays', e);
        return false;
      });
    loading.set(raw, p);
  }
  return p;
}

export const dspReady = (ctx: BaseAudioContext) => {
  const raw = rawOf(ctx);
  return !!raw && ready.has(raw);
};

export interface DspVoiceHandle {
  stop(when?: number): void;
  lead: { onEnded: unknown };
}

/** Start one note on the new engine; null while the worklet is not loaded in this context (the caller plays the classic engine). */
export function startDspVoice(
  ctx: BaseAudioContext,
  synth: SynthSettings,
  pitch: number,
  level: number,
  when: number,
  hold: number,
  bpm: number,
  dest: AudioNode,
  fromPitch?: number,
): DspVoiceHandle | null {
  const raw = rawOf(ctx);
  const target = (dest as unknown as { node?: globalThis.AudioNode }).node;
  if (!raw || !target || !ready.has(raw)) {
    void loadDsp(ctx);
    return null;
  }
  const spec = dspSpec(synth, pitch, level, hold, bpm, fromPitch);
  let have = sent.get(raw);
  if (!have) sent.set(raw, (have = new Set()));
  const spectra: [string, ReturnType<typeof spectrumFor>][] = [];
  for (const k of specKeys(spec)) {
    if (have.has(k)) continue;
    have.add(k);
    spectra.push([k, spectrumFor(k)]);
  }
  const node = new AudioWorkletNode(raw, 'loopvx-synth', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { spec, spectra, start: when },
  });
  node.connect(target);
  let ended: (() => void) | null = null;
  let done = false;
  node.port.onmessage = (e) => {
    if (e.data !== 'ended' || done) return;
    done = true;
    node.disconnect();
    ended?.();
  };
  return {
    stop(at?: number) {
      if (!done) node.port.postMessage({ stop: at ?? raw.currentTime });
    },
    lead: {
      set onEnded(fn: unknown) {
        ended = typeof fn === 'function' ? (fn as () => void) : null;
      },
      get onEnded() {
        return ended;
      },
    },
  };
}
