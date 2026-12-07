// The AudioWorklet side of the new synth engine. scripts/build-dsp.js puts core.ts (transpiled) in front of this file
// and writes public/dsp/loopvx-synth.js. One processor = one note: it waits for its note-on, renders the voice into
// its two output channels, and ends itself (returns false) when the voice is done.
/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime, SpectrumStore, DspVoice */

const STORE = new SpectrumStore();

class LoopvxSynth extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions;
    for (const [key, sp] of o.spectra) STORE.add(key, sp);
    this.start = o.start;
    this.voice = new DspVoice(o.spec, sampleRate, STORE);
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.stop === 'number') this.voice.stop(e.data.stop - this.start);
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const l = out[0];
    const r = out[1] || out[0];
    const n = l.length;
    const first = Math.round((this.start - currentTime) * sampleRate);
    if (first >= n) return true;
    const off = Math.max(0, first);
    this.voice.render(l, r, off, n - off);
    if (this.voice.done) {
      this.port.postMessage('ended');
      return false;
    }
    return true;
  }
}

registerProcessor('loopvx-synth', LoopvxSynth);
