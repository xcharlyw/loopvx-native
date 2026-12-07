// The DSP core of the new synth engine ("Neu"): one note rendered sample by sample. It plays the same recipe as the
// classic engine (`planVoice` in synth.ts, turned into a `DspSpec` by spec.ts) but computes it itself instead of wiring
// Web Audio nodes: band-limited wavetable oscillators (a mip-map of tables per frame, chosen per block from the pitch,
// so high notes do not alias), free-running unison, position morphing between neighbouring frames, per-sample pitch
// (glide, grit, mod matrix), a TPT state-variable filter (12 / 24 dB, smooth cutoff modulation) and the Hard Techno
// drive (soft / hard / fold) with 2x oversampling.
//
// This file has NO imports and only plain `export` declarations: scripts/build-dsp.js transpiles it as it is into the
// AudioWorklet (public/dsp/loopvx-synth.js), and the tests import it directly. The iPhone app can run the same code.

/** Harmonic amplitudes of one wavetable frame: x(t) = sum re[k] cos(2 pi k t) + im[k] sin(2 pi k t), k = 1 .. length - 1. */
export interface Spectrum {
  re: ArrayLike<number>;
  im: ArrayLike<number>;
}

export type LfoShape = 'sine' | 'square' | 'sawtooth' | 'triangle';
export type DriveMode = 'soft' | 'hard' | 'fold';

export interface DspOsc {
  /** Table id ("basic:sawtooth", "fold" ...). Its frames' spectra are `${table}:${frame}` in the spectrum store. */
  table: string;
  /** Frame 0..64 (64 = the end of a wavetable); basic waves only have frame 0. */
  frame: number;
  freq: number;
  gain: number;
  /** Stereo position -1..1 of a unison copy (0 = centre, both channels at full level like a mono source). */
  pan: number;
  /** Start phase 0..1. */
  phase: number;
  /** Position modulation in frames: frame + amount * source (an LFO mapped to 0..1 around 0.5, or envelope 2). */
  morph?: { source: string; amount: number };
}

export interface DspSpec {
  oscs: DspOsc[];
  noise: number;
  /** Grit: RMS pitch jitter in cents, noise bandwidth in Hz. */
  grit: { cents: number; hz: number } | null;
  filter: {
    type: 'lowpass' | 'highpass' | 'bandpass';
    cutoff: number;
    /** Web Audio's Q: in dB for lowpass / highpass, a plain Q for bandpass (so presets sound as in the classic engine). */
    q: number;
    startCutoff: number;
    decay: number;
    steep: boolean;
    lfoHz: number;
    lfoDepthHz: number;
    lfoShape: LfoShape;
  };
  /** Amp envelope: (seconds from note-on, level) breakpoints, linear, ending at 0. */
  amp: { t: number; v: number }[];
  env2: { t: number; v: number }[] | null;
  lfos: { source: string; shape: LfoShape; hz: number }[];
  /** Mod matrix routings (position routings are on the oscillators). */
  mods: { source: string; target: 'cutoff' | 'reso' | 'pitch' | 'level' | 'pan'; amount: number }[];
  /** Glide: from this many semitones away to 0 within `time` seconds. */
  glide: { semis: number; time: number } | null;
  /** Hard Techno drive after the filter: 0..1 (0 = off). */
  drive: number;
  driveMode: DriveMode;
}

// ---------------------------------------------------------------------------------------------------------------
// Band-limited tables

export const TABLE_SIZE = 4096;
const MASK = TABLE_SIZE - 1;
/** Harmonics a level-0 table may hold (a 4096-sample cycle keeps 8 samples per period at the top). */
export const MAX_HARMONICS = 512;
/** Table levels are 1/3 octave apart: level l keeps floor(H * 2^(-l/3)) harmonics. */
export const levelHarmonics = (top: number, level: number) => Math.max(1, Math.floor(top * Math.pow(2, -level / 3)));

let SIN: Float64Array | null = null;
function sinTable(): Float64Array {
  if (!SIN) {
    SIN = new Float64Array(TABLE_SIZE);
    for (let i = 0; i < TABLE_SIZE; i++) SIN[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);
  }
  return SIN;
}

/** One cycle with harmonics 1..h of a spectrum. */
export function buildCycle(sp: Spectrum, h: number): Float32Array {
  const s = sinTable();
  const out = new Float64Array(TABLE_SIZE);
  const top = Math.min(h, sp.re.length - 1, sp.im.length - 1);
  for (let k = 1; k <= top; k++) {
    const a = sp.re[k];
    const b = sp.im[k];
    if (a === 0 && b === 0) continue;
    for (let i = 0, j = 0; i < TABLE_SIZE; i++, j = (j + k) & MASK) out[i] += a * s[(j + TABLE_SIZE / 4) & MASK] + b * s[j];
  }
  return Float32Array.from(out);
}

/** Peak of a cycle (to normalise every level by the full-band frame, like Web Audio normalises a PeriodicWave). */
function peakOf(x: ArrayLike<number>): number {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p || 1;
}

/** The tables of one spectrum: built lazily per level, all scaled by the full-band peak. */
export class TableSet {
  readonly top: number;
  private levels: (Float32Array | undefined)[] = [];
  private scale = 0;
  constructor(private sp: Spectrum) {
    let top = Math.min(MAX_HARMONICS, sp.re.length - 1);
    while (top > 1 && sp.re[top] === 0 && sp.im[top] === 0) top--;
    this.top = Math.max(1, top);
  }
  /** The level whose harmonics stay below `limit` (the top harmonic allowed at this pitch). */
  levelFor(limit: number): number {
    let l = 0;
    while (levelHarmonics(this.top, l) > limit && levelHarmonics(this.top, l) > 1) l++;
    return l;
  }
  table(level: number): Float32Array {
    let t = this.levels[level];
    if (!t) {
      if (!this.scale) this.scale = 1 / peakOf(buildCycle(this.sp, this.top));
      t = buildCycle(this.sp, levelHarmonics(this.top, level));
      for (let i = 0; i < t.length; i++) t[i] *= this.scale;
      this.levels[level] = t;
    }
    return t;
  }
}

/** Where the spectra and their tables live (one per AudioWorklet scope, shared by every voice of a context). */
export class SpectrumStore {
  private spectra = new Map<string, Spectrum>();
  private sets = new Map<string, TableSet>();
  has(key: string) {
    return this.spectra.has(key);
  }
  add(key: string, sp: Spectrum) {
    if (!this.spectra.has(key)) this.spectra.set(key, sp);
  }
  set(key: string): TableSet | undefined {
    let s = this.sets.get(key);
    if (!s) {
      const sp = this.spectra.get(key);
      if (!sp) return undefined;
      this.sets.set(key, (s = new TableSet(sp)));
    }
    return s;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Small building blocks

/** Value of linear breakpoints at time t (0 before the first point is reached from 0 at t = 0). */
export function envAt(points: { t: number; v: number }[], t: number): number {
  if (t <= 0) return 0;
  let pt = 0;
  let pv = 0;
  for (const p of points) {
    if (t <= p.t) return p.t > pt ? pv + ((p.v - pv) * (t - pt)) / (p.t - pt) : p.v;
    pt = p.t;
    pv = p.v;
  }
  return pv;
}

/** An LFO shape at phase 0..1, -1..1 (Web Audio's oscillator shapes: sine and triangle start at 0 going up). */
export function lfoAt(shape: LfoShape, ph: number): number {
  const x = ph - Math.floor(ph);
  if (shape === 'square') return x < 0.5 ? 1 : -1;
  if (shape === 'sawtooth') return x < 0.5 ? 2 * x : 2 * x - 2;
  if (shape === 'triangle') return x < 0.25 ? 4 * x : x < 0.75 ? 2 - 4 * x : 4 * x - 4;
  return Math.sin(2 * Math.PI * x);
}

/** The drive's curve: soft = tanh, hard = clip at 1, fold = a sine wavefolder. */
export function shape(mode: DriveMode, x: number): number {
  if (mode === 'hard') return x > 1 ? 1 : x < -1 ? -1 : x;
  if (mode === 'fold') return Math.sin((Math.PI / 2) * x);
  return Math.tanh(x);
}

/**
 * Input gain of the drive (1 .. 31.6 = 0 .. 30 dB) and the output gain that keeps a full-scale peak (the oscillators sum
 * to about 1 before the amp envelope) at full scale: the drive makes the sound denser, not louder at its peaks.
 */
export function driveGains(mode: DriveMode, drive: number): { pre: number; post: number } {
  const d = Math.max(0, Math.min(1, drive));
  const pre = Math.pow(10, (30 * d) / 20);
  // fold: the curve's peak is 1 at x = 1; louder input folds back, so measure the curve's largest value up to the input
  let ref = 0;
  if (mode === 'fold') for (let i = 1; i <= 64; i++) ref = Math.max(ref, Math.abs(shape(mode, (pre * i) / 64)));
  else ref = Math.abs(shape(mode, pre));
  return { pre, post: ref > 1e-6 ? 1 / ref : 1 };
}

/** Half-band lowpass for the 2x oversampler (31 taps, windowed sinc at a quarter of the doubled rate). */
const HB: number[] = (() => {
  const n = 31;
  const c = (n - 1) / 2;
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = i - c;
    const sinc = x === 0 ? 0.5 : Math.sin(Math.PI * 0.5 * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1));
    out.push(sinc * w);
    sum += sinc * w;
  }
  return out.map((v) => v / sum);
})();

/** Taps of the half-band filter that are not zero (every second one is, except the middle). */
const HB_TAPS: number[] = [];
for (let k = 0; k < HB.length; k++) if (Math.abs(HB[k]) > 1e-12) HB_TAPS.push(k);
const HB_GAIN: number[] = HB_TAPS.map((k) => HB[k]);

/** Drive with 2x oversampling: zero-stuff, lowpass, shape, lowpass, keep every second sample. */
export class Oversampled {
  // delay lines written twice (at i and i + N), so a window of N samples is always contiguous
  private up = new Float64Array(2 * HB.length);
  private down = new Float64Array(2 * HB.length);
  private ui = 0;
  private di = 0;
  constructor(
    private mode: DriveMode,
    private pre: number,
    private post: number,
  ) {}
  private static fir(buf: Float64Array, idx: number): number {
    // newest sample at idx + N - 1 (the window idx .. idx + N - 1); tap k reads the sample k steps back
    const n = HB.length;
    const newest = idx + n - 1;
    let acc = 0;
    for (let j = 0; j < HB_TAPS.length; j++) acc += HB_GAIN[j] * buf[newest - HB_TAPS[j]];
    return acc;
  }
  process(x: number): number {
    const n = HB.length;
    // phase 0: the input (x 2 for the zero-stuffing), phase 1: a zero
    this.ui = (this.ui + 1) % n;
    this.up[this.ui] = this.up[this.ui + n] = 2 * x;
    let u = Oversampled.fir(this.up, this.ui + 1);
    this.di = (this.di + 1) % n;
    this.down[this.di] = this.down[this.di + n] = shape(this.mode, u * this.pre) * this.post;
    this.ui = (this.ui + 1) % n;
    this.up[this.ui] = this.up[this.ui + n] = 0;
    u = Oversampled.fir(this.up, this.ui + 1);
    this.di = (this.di + 1) % n;
    this.down[this.di] = this.down[this.di + n] = shape(this.mode, u * this.pre) * this.post;
    return Oversampled.fir(this.down, this.di + 1);
  }
}

/** TPT state-variable filter (Zavalishin): stable under fast modulation, the response of an RBJ biquad at the same Q. */
export class Svf {
  private s1 = 0;
  private s2 = 0;
  process(x: number, g: number, k: number, type: 'lowpass' | 'highpass' | 'bandpass'): number {
    const a1 = 1 / (1 + g * (g + k));
    const hp = (x - (k + g) * this.s1 - this.s2) * a1;
    const v1 = g * hp;
    const bp = v1 + this.s1;
    const v2 = g * bp;
    const lp = v2 + this.s2;
    this.s1 = bp + v1;
    this.s2 = lp + v2;
    return type === 'lowpass' ? lp : type === 'highpass' ? hp : bp * k; // band-pass at unity gain in the middle, like the biquad
  }
}

/** The Q factor of a Web Audio filter setting (lowpass / highpass take dB, bandpass a plain Q). */
export const qFactor = (type: 'lowpass' | 'highpass' | 'bandpass', q: number) => (type === 'bandpass' ? Math.max(1e-4, q) : Math.pow(10, q / 20));

const BLOCK = 16;
const isBipolar = (source: string) => source !== 'env2';

/** Equal-power gains of Web Audio's StereoPanner for a mono input. */
function monoPan(p: number): [number, number] {
  const x = ((Math.max(-1, Math.min(1, p)) + 1) / 2) * (Math.PI / 2);
  return [Math.cos(x), Math.sin(x)];
}

// ---------------------------------------------------------------------------------------------------------------
// The voice

/**
 * One note. Time 0 is note-on; `render` fills blocks of the output from sample `t0` (since note-on) on. A voice ends
 * after the last envelope point (`done`), or 5 ms after `stopAt` (seconds since note-on).
 */
export class DspVoice {
  done = false;
  private sr: number;
  private oscPhase: Float64Array;
  private panL: Float64Array;
  private panR: Float64Array;
  private gain: Float64Array;
  private inc: Float64Array;
  private tabA: (Float32Array | null)[];
  private tabB: (Float32Array | null)[];
  private fade: Float64Array;
  private sets: (TableSet | undefined)[];
  private morphSets: (TableSet | undefined)[][];
  private lfoPhase: number[];
  private filterLfo = 0;
  private svf: Svf[];
  private drv: Oversampled[] | null;
  private noiseState = 7;
  private gritA = 0;
  private gritB = 0;
  private gritScale = 0;
  private gritCoef = 0;
  private end: number;
  private stopAt = Infinity;
  private sample = 0;

  constructor(
    private spec: DspSpec,
    sampleRate: number,
    store: SpectrumStore,
  ) {
    this.sr = sampleRate;
    this.oscPhase = Float64Array.from(spec.oscs.map((o) => o.phase));
    this.panL = Float64Array.from(spec.oscs.map((o) => (o.pan === 0 ? 1 : monoPan(o.pan)[0])));
    this.panR = Float64Array.from(spec.oscs.map((o) => (o.pan === 0 ? 1 : monoPan(o.pan)[1])));
    this.gain = Float64Array.from(spec.oscs.map((o) => o.gain));
    this.inc = new Float64Array(spec.oscs.length);
    this.tabA = spec.oscs.map(() => null);
    this.tabB = spec.oscs.map(() => null);
    this.fade = new Float64Array(spec.oscs.length);
    this.sets = spec.oscs.map((o) => store.set(`${o.table}:${Math.round(o.frame)}`));
    // For morphing oscillators: every frame the position can reach.
    this.morphSets = spec.oscs.map((o) => {
      if (!o.morph) return [];
      const lo = Math.max(0, Math.floor(Math.min(o.frame, o.frame + o.morph.amount)));
      const hi = Math.min(64, Math.ceil(Math.max(o.frame, o.frame + o.morph.amount)));
      const out: (TableSet | undefined)[] = [];
      for (let f = lo; f <= hi; f++) out[f] = store.set(`${o.table}:${f}`);
      return out;
    });
    this.lfoPhase = spec.lfos.map(() => 0);
    this.svf = [0, 1, 2, 3].map(() => new Svf()); // L1 R1 L2 R2
    if (spec.drive > 0) {
      const { pre, post } = driveGains(spec.driveMode, spec.drive);
      this.drv = [new Oversampled(spec.driveMode, pre, post), new Oversampled(spec.driveMode, pre, post)];
    } else this.drv = null;
    if (spec.grit) {
      // two one-pole lowpasses in a row at `hz`, scaled so the jitter's RMS is the cents asked for
      this.gritCoef = Math.exp((-2 * Math.PI * spec.grit.hz) / sampleRate);
      const rms = 0.577 * Math.sqrt(Math.min(1, ((Math.PI / 2) * spec.grit.hz) / (sampleRate / 2)));
      this.gritScale = spec.grit.cents / rms;
    }
    this.end = spec.amp.length ? spec.amp[spec.amp.length - 1].t + 0.01 : 0;
  }

  /** Release now-ish: a 5 ms fade from `at` (seconds since note-on), like the classic engine's hard stop without the click. */
  stop(at: number) {
    this.stopAt = Math.min(this.stopAt, Math.max(0, at));
  }

  private noise(): number {
    this.noiseState = (Math.imul(this.noiseState, 1664525) + 1013904223) >>> 0;
    return (this.noiseState / 4294967296) * 2 - 1;
  }

  private source(name: string, t: number): number {
    if (name === 'env2') return this.spec.env2 ? envAt(this.spec.env2, t) : 0;
    const i = this.spec.lfos.findIndex((l) => l.source === name);
    return i < 0 ? 0 : lfoAt(this.spec.lfos[i].shape, this.lfoPhase[i]);
  }

  /** Add `n` samples into `left` / `right` from `offset`. */
  render(left: Float32Array, right: Float32Array, offset: number, n: number) {
    const sp = this.spec;
    const sr = this.sr;
    const nyq = sr / 2;
    const f = sp.filter;
    let i = 0;
    while (i < n && !this.done) {
      const len = Math.min(BLOCK, n - i);
      const t = this.sample / sr;
      // ---- control rate: sources, cutoff, resonance, level, pan, the oscillators' table levels
      const src: Record<string, number> = {};
      for (const l of sp.lfos) src[l.source] = this.source(l.source, t);
      if (sp.env2) src.env2 = envAt(sp.env2, t);
      let cutCents = 0;
      let resoDb = 0;
      let pitchCents = 0;
      let levelMod = 0;
      let panMod = 0;
      for (const m of sp.mods) {
        const v = src[m.source] ?? 0;
        if (m.target === 'cutoff') cutCents += v * m.amount * 4800;
        else if (m.target === 'reso') resoDb += v * m.amount * 12;
        else if (m.target === 'pitch') pitchCents += v * m.amount * 1200;
        else if (m.target === 'level') levelMod += v * m.amount * 0.5;
        else panMod += v * m.amount;
      }
      let cutoff = f.startCutoff > f.cutoff && t < f.decay ? f.startCutoff * Math.pow(f.cutoff / f.startCutoff, t / f.decay) : f.cutoff;
      if (f.lfoHz > 0) cutoff += f.lfoDepthHz * lfoAt(f.lfoShape, this.filterLfo);
      cutoff = Math.max(10, cutoff) * Math.pow(2, cutCents / 1200);
      cutoff = Math.min(cutoff, nyq * 0.98);
      const g = Math.tan((Math.PI * cutoff) / sr);
      const k = 1 / qFactor(f.type, f.q + resoDb);
      const glideCents = sp.glide && t < sp.glide.time ? sp.glide.semis * 100 * (1 - t / sp.glide.time) : 0;
      const baseCents = glideCents + pitchCents;
      const maxMul = Math.pow(2, (baseCents + (sp.grit ? 3 * sp.grit.cents : 0)) / 1200);
      const levels = sp.oscs.map((o, j) => {
        const set = this.sets[j] ?? this.morphSets[j].find((s) => s);
        return set ? set.levelFor((0.45 * sr) / (o.freq * maxMul)) : 0;
      });
      // per block: the table each oscillator reads (and for a morph the next frame and how far toward it)
      const nOsc = sp.oscs.length;
      for (let j = 0; j < nOsc; j++) {
        const o = sp.oscs[j];
        if (!o.morph) {
          const set = this.sets[j];
          this.tabA[j] = set ? set.table(levels[j]) : null;
          this.tabB[j] = null;
          continue;
        }
        const v = src[o.morph.source] ?? 0;
        const u = isBipolar(o.morph.source) ? 0.5 + 0.5 * v : v;
        const fpos = Math.max(0, Math.min(64, o.frame + o.morph.amount * u));
        const f0 = Math.floor(fpos);
        const a = this.morphSets[j][f0];
        const b = this.morphSets[j][Math.min(64, f0 + 1)];
        this.tabA[j] = a ? a.table(levels[j]) : null;
        this.tabB[j] = a && b && fpos > f0 ? b.table(levels[j]) : null;
        this.fade[j] = fpos - f0;
      }
      const inc = this.inc;
      for (let j = 0; j < nOsc; j++) inc[j] = sp.oscs[j].freq / sr;
      const level = 1 + levelMod;
      const panGains = panMod !== 0 ? Math.max(-1, Math.min(1, panMod)) : 0;

      for (let s = 0; s < len; s++) {
        const ts = (this.sample + s) / sr;
        // ---- pitch: glide + mod + grit (noise FM), one multiplier for every oscillator
        let cents = baseCents;
        if (sp.grit) {
          this.gritA = this.gritA * this.gritCoef + (1 - this.gritCoef) * this.noise();
          this.gritB = this.gritB * this.gritCoef + (1 - this.gritCoef) * this.gritA;
          cents += this.gritB * this.gritScale;
        }
        const mul = cents !== 0 ? Math.exp(cents * 0.000577622650466621) : 1; // 2^(c/1200)
        let l = 0;
        let r = 0;
        for (let j = 0; j < nOsc; j++) {
          const ta = this.tabA[j];
          const ph = this.oscPhase[j];
          const next = ph + inc[j] * mul;
          this.oscPhase[j] = next - Math.floor(next);
          if (!ta) continue;
          const pos = ph * TABLE_SIZE;
          const i0 = pos | 0;
          const fr = pos - i0;
          const a0 = ta[i0 & MASK];
          let v = a0 + (ta[(i0 + 1) & MASK] - a0) * fr;
          const tb = this.tabB[j];
          if (tb) {
            const b0 = tb[i0 & MASK];
            v += (b0 + (tb[(i0 + 1) & MASK] - b0) * fr - v) * this.fade[j];
          }
          v *= this.gain[j];
          l += v * this.panL[j];
          r += v * this.panR[j];
        }
        if (sp.noise > 0) {
          const nz = this.noise() * sp.noise;
          l += nz;
          r += nz;
        }
        // ---- filter (two stages for 24 dB)
        l = this.svf[0].process(l, g, k, f.type);
        r = this.svf[1].process(r, g, k, f.type);
        if (f.steep) {
          l = this.svf[2].process(l, g, k, f.type);
          r = this.svf[3].process(r, g, k, f.type);
        }
        // ---- drive
        if (this.drv) {
          l = this.drv[0].process(l);
          r = this.drv[1].process(r);
        }
        // ---- level, amp envelope, stop fade, pan
        let amp = envAt(sp.amp, ts) * level;
        if (ts >= this.stopAt) amp *= Math.max(0, 1 - (ts - this.stopAt) / 0.005);
        l *= amp;
        r *= amp;
        if (panGains !== 0) {
          const x = (panGains <= 0 ? panGains + 1 : panGains) * (Math.PI / 2);
          if (panGains <= 0) {
            l = l + r * Math.cos(x);
            r = r * Math.sin(x);
          } else {
            r = r + l * Math.sin(x);
            l = l * Math.cos(x);
          }
        }
        left[offset + i + s] += l;
        right[offset + i + s] += r;
      }
      // ---- advance the control-rate sources
      for (let j = 0; j < sp.lfos.length; j++) this.lfoPhase[j] += (sp.lfos[j].hz * len) / sr;
      if (f.lfoHz > 0) this.filterLfo += (f.lfoHz * len) / sr;
      this.sample += len;
      i += len;
      const now = this.sample / sr;
      if (now >= this.end || now >= this.stopAt + 0.006) this.done = true;
    }
  }
}
