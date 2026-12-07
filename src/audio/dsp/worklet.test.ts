// The built AudioWorklet (scripts/build-dsp.js) run in a fake worklet scope: it must load, take a note through
// processorOptions, wait for its note-on, sound, stop on a message and end itself.
import vm from 'vm';
import { source } from '../../../scripts/build-dsp';
import { dspSpec, specKeys, spectrumFor } from './spec';
import type { SynthSettings } from '../../types';

const SR = 48000;

function scope() {
  const processors: Record<string, any> = {};
  const g: any = {
    sampleRate: SR,
    currentTime: 0,
    AudioWorkletProcessor: class {
      port = { onmessage: null as any, sent: [] as unknown[], postMessage(m: unknown) { this.sent.push(m); } };
    },
    registerProcessor: (name: string, cls: unknown) => (processors[name] = cls),
    Math,
    Float32Array,
    Float64Array,
    Map,
    Array,
    Number,
    Object,
  };
  vm.createContext(g);
  vm.runInContext(source(), g);
  return { g, processors };
}

const SAW: SynthSettings = { wave: 'sawtooth', cutoff: 8000, resonance: 0, attack: 0.001, decay: 0.1, sustain: 1, release: 0.01, engine: 'dsp', drive: 0.5, driveMode: 'hard', unison: 3, spread: 20, width: 0.5 };

it('the worklet loads and plays a note from its start time until it ends', () => {
  const { g, processors } = scope();
  const P = processors['loopvx-synth'];
  expect(P).toBeDefined();
  const spec = dspSpec(SAW, 45, 0.25, 0.1, 150);
  const spectra = specKeys(spec).map((k) => [k, spectrumFor(k)]);
  const p = new P({ processorOptions: { spec, spectra, start: 0.01 } });
  const blocks: number[] = [];
  let alive = true;
  let t = 0;
  while (alive && t < 1) {
    g.currentTime = t;
    const l = new Float32Array(128);
    const r = new Float32Array(128);
    alive = p.process([], [[l, r]]);
    blocks.push(Math.max(...Array.from(l).map(Math.abs)));
    t += 128 / SR;
  }
  expect(blocks[0]).toBe(0); // before the note-on at 10 ms
  expect(Math.max(...blocks)).toBeGreaterThan(0.1);
  expect(alive).toBe(false); // ended after the release
  expect(t).toBeLessThan(0.2);
  expect(p.port.sent).toContain('ended');
});

it('a stop message ends a long note', () => {
  const { g, processors } = scope();
  const P = processors['loopvx-synth'];
  const spec = dspSpec(SAW, 45, 0.25, 30, 150);
  // the spectra were sent with the first note of this scope: a second note may come without them
  new P({ processorOptions: { spec, spectra: specKeys(spec).map((k) => [k, spectrumFor(k)]), start: 0 } });
  const p = new P({ processorOptions: { spec, spectra: [], start: 0 } });
  p.port.onmessage({ data: { stop: 0.05 } });
  let alive = true;
  let t = 0;
  let loud = 0;
  while (alive && t < 1) {
    g.currentTime = t;
    const l = new Float32Array(128);
    alive = p.process([], [[l, new Float32Array(128)]]);
    if (t < 0.04) loud = Math.max(loud, ...Array.from(l).map(Math.abs));
    t += 128 / SR;
  }
  expect(loud).toBeGreaterThan(0.1);
  expect(alive).toBe(false);
  expect(t).toBeLessThan(0.07);
});
