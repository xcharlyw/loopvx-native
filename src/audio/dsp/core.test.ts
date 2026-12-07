import type { SynthSettings } from '../../types';
import { DspVoice, Oversampled, SpectrumStore, Svf, TableSet, driveGains, envAt, levelHarmonics, qFactor, shape } from './core';
import { basicSpectrum, dspSpec, specKeys, spectrumFor, usesDsp } from './spec';

const SR = 48000;

function store(spec: ReturnType<typeof dspSpec>): SpectrumStore {
  const s = new SpectrumStore();
  for (const k of specKeys(spec)) s.add(k, spectrumFor(k));
  return s;
}

function render(synth: SynthSettings, pitch: number, seconds: number, hold = seconds, opts: { level?: number; from?: number } = {}) {
  const spec = dspSpec(synth, pitch, opts.level ?? 0.25, hold, 150, opts.from);
  const v = new DspVoice(spec, SR, store(spec));
  const n = Math.round(seconds * SR);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i += 128) v.render(l, r, i, Math.min(128, n - i));
  return { l, r, v };
}

const SAW: SynthSettings = { wave: 'sawtooth', cutoff: 20000, resonance: 0, attack: 0.001, decay: 0.1, sustain: 1, release: 0.01, engine: 'dsp' };

/** Magnitude of the DFT of x at frequency hz (Hann window). */
function mag(x: Float32Array, hz: number, from = 0, len = 8192): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < len; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1));
    const a = (2 * Math.PI * hz * i) / SR;
    re += x[from + i] * w * Math.cos(a);
    im -= x[from + i] * w * Math.sin(a);
  }
  return (2 * Math.hypot(re, im)) / (len / 2);
}

const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / (to - from));
};
const peak = (x: Float32Array, from = 0, to = x.length) => {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
};

describe('band-limited tables', () => {
  it('keeps fewer harmonics on higher levels, 1/3 octave apart', () => {
    expect(levelHarmonics(512, 0)).toBe(512);
    expect(levelHarmonics(512, 3)).toBe(256);
    expect(levelHarmonics(512, 30)).toBe(1);
    const set = new TableSet(basicSpectrum('sawtooth'));
    expect(set.levelFor(1000)).toBe(0);
    expect(levelHarmonics(set.top, set.levelFor(10))).toBeLessThanOrEqual(10);
  });

  it('normalises every level by the full-band peak', () => {
    const set = new TableSet(basicSpectrum('square'));
    const p0 = Math.max(...Array.from(set.table(0)).map(Math.abs));
    expect(p0).toBeCloseTo(1, 5);
    const p9 = Math.max(...Array.from(set.table(9)).map(Math.abs));
    expect(p9).toBeLessThan(1.05); // fewer harmonics: less Gibbs overshoot, never louder
  });

  it('a high saw has no aliasing: nothing between its harmonics', () => {
    // 2 kHz saw at 48 kHz: harmonics up to 22 kHz, a naive saw folds back onto 1 kHz, 3 kHz ...
    const pitch = 12 * Math.log2(2000 / 440) + 69;
    const { l } = render(SAW, pitch, 0.4);
    const h1 = mag(l, 2000, 4800);
    let alias = 0;
    for (const hz of [1000, 3000, 5000, 7000, 9000]) alias = Math.max(alias, mag(l, hz, 4800));
    expect(alias / h1).toBeLessThan(0.003); // below -50 dB
  });
});

describe('voice', () => {
  it('a single saw peaks at the envelope level and ends after the release', () => {
    const { l, r, v } = render(SAW, 57, 0.4, 0.2);
    expect(peak(l, 2400, 9000)).toBeGreaterThan(0.2);
    expect(peak(l, 2400, 9000)).toBeLessThan(0.3);
    expect(Array.from(l)).toEqual(Array.from(r)); // mono source: both channels alike
    expect(peak(l, Math.round(0.25 * SR))).toBe(0);
    expect(v.done).toBe(true);
  });

  it('stop() fades within 5 ms and ends the voice', () => {
    const spec = dspSpec(SAW, 57, 0.25, 10, 150);
    const v = new DspVoice(spec, SR, store(spec));
    v.stop(0.1);
    const l = new Float32Array(SR);
    const r = new Float32Array(SR);
    for (let i = 0; i < SR; i += 128) v.render(l, r, i, 128);
    expect(peak(l, Math.round(0.106 * SR))).toBe(0);
    expect(v.done).toBe(true);
  });

  it('stereo unison is wide, and unison does not get louder', () => {
    const wide = render({ ...SAW, unison: 7, spread: 40, width: 1 }, 45, 1);
    const one = render(SAW, 45, 1);
    let lr = 0;
    let ll = 0;
    let rr = 0;
    for (let i = 4800; i < wide.l.length; i++) {
      lr += wide.l[i] * wide.r[i];
      ll += wide.l[i] ** 2;
      rr += wide.r[i] ** 2;
    }
    expect(lr / Math.sqrt(ll * rr)).toBeLessThan(0.8);
    // half the copies sit on each side: the sum of both channels' energy stays near the mono sound's (2 x rms^2)
    const energy = (rms(wide.l, 4800) ** 2 + rms(wide.r, 4800) ** 2) / (2 * rms(one.l, 4800) ** 2);
    expect(energy).toBeGreaterThan(0.5);
    expect(energy).toBeLessThan(1.5);
  });

  it('the lowpass darkens, the filter envelope opens the start', () => {
    const open = render(SAW, 45, 0.3);
    const closed = render({ ...SAW, cutoff: 400 }, 45, 0.3);
    expect(mag(closed.l, 1760, 4800) / mag(open.l, 1760, 4800)).toBeLessThan(0.1);
    const env = render({ ...SAW, cutoff: 300, filterEnv: 5, filterDecay: 0.1 }, 45, 0.5);
    expect(mag(env.l, 1760, 0, 2048)).toBeGreaterThan(mag(env.l, 1760, 14400, 2048) * 3);
  });

  it('glide starts at the note before and arrives', () => {
    const { l } = render({ ...SAW, wave: 'sine', glide: 0.1 }, 69, 0.5, 0.5, { from: 57 });
    expect(mag(l, 220, 0, 2048)).toBeGreaterThan(mag(l, 440, 0, 2048));
    expect(mag(l, 440, 9600, 8192)).toBeGreaterThan(mag(l, 220, 9600, 8192) * 10);
  });

  it('a modulated wavetable moves through its frames', () => {
    const synth: SynthSettings = { ...SAW, tableA: 'fold', posA: 0, mods: [{ source: 'env2', target: 'posA', amount: 1 }], env2: { attack: 0.3, decay: 0.1, sustain: 1, release: 0.1 } };
    const spec = dspSpec(synth, 45, 0.25, 0.6, 150);
    expect(spec.oscs[0].morph).toEqual({ source: 'env2', amount: 64 });
    expect(specKeys(spec)).toHaveLength(65);
    const { l } = render(synth, 45, 0.6);
    // folding adds high harmonics: the top band grows as the position rises
    const hi = (from: number) => mag(l, 110 * 15, from, 4096) + mag(l, 110 * 21, from, 4096);
    expect(hi(Math.round(0.4 * SR))).toBeGreaterThan(hi(480) * 2);
  });

  it('only oscillator synths set to it use the new engine', () => {
    expect(usesDsp(SAW)).toBe(true);
    expect(usesDsp({ ...SAW, engine: 'classic' })).toBe(false);
    expect(usesDsp({ ...SAW, wave: 'sample' })).toBe(false);
  });
});

describe('drive', () => {
  it('keeps a full-scale peak and makes a sine denser', () => {
    for (const mode of ['soft', 'hard'] as const) {
      const { pre, post } = driveGains(mode, 0.6);
      expect(Math.abs(shape(mode, pre) * post)).toBeCloseTo(1, 5);
    }
    const fold = driveGains('fold', 0.6);
    expect(Math.abs(shape('fold', fold.pre) * fold.post)).toBeLessThanOrEqual(1.0001);
    const clean = render({ ...SAW, wave: 'sine' }, 57, 0.3, 0.3, { level: 1 });
    const hot = render({ ...SAW, wave: 'sine', drive: 0.7 }, 57, 0.3, 0.3, { level: 1 });
    expect(rms(hot.l, 4800, 12000)).toBeGreaterThan(rms(clean.l, 4800, 12000) * 1.15);
    expect(peak(hot.l, 4800, 12000)).toBeLessThan(peak(clean.l, 4800, 12000) * 1.1);
  });

  it('oversampling keeps the hard clip of a high sine cleaner than clipping at the base rate', () => {
    const f = 5300;
    const n = 16384;
    const os = new Oversampled('hard', 8, 0.5);
    const a = new Float32Array(n);
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = 0.5 * Math.sin((2 * Math.PI * f * i) / SR);
      a[i] = os.process(x);
      b[i] = shape('hard', x * 8) * 0.5;
    }
    // the 5th harmonic (26.5 kHz) folds to 21.5 kHz; the 7th (37.1 kHz) to 10.9 kHz
    const aliasA = mag(a, 48000 - 7 * f, 4096) + mag(a, 48000 - 5 * f, 4096);
    const aliasB = mag(b, 48000 - 7 * f, 4096) + mag(b, 48000 - 5 * f, 4096);
    expect(aliasA).toBeLessThan(aliasB * 0.35);
  });
});

describe('filter and envelope helpers', () => {
  it('the SVF lowpass has the resonance of Web Audio at the cutoff', () => {
    const svf = new Svf();
    const fc = 1000;
    const g = Math.tan((Math.PI * fc) / SR);
    const k = 1 / qFactor('lowpass', 6);
    const n = 48000;
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = svf.process(Math.sin((2 * Math.PI * fc * i) / SR), g, k, 'lowpass');
    expect(20 * Math.log10(peak(y, n / 2))).toBeCloseTo(6, 0);
  });

  it('envAt is linear between points and holds the last', () => {
    const pts = [
      { t: 0.1, v: 1 },
      { t: 0.3, v: 0.5 },
      { t: 0.4, v: 0 },
    ];
    expect(envAt(pts, 0.05)).toBeCloseTo(0.5);
    expect(envAt(pts, 0.2)).toBeCloseTo(0.75);
    expect(envAt(pts, 1)).toBe(0);
  });
});
