// Audio to MIDI for chords (Karl: "the first loop went to MIDI, the second not so well": the second was a chord loop, and the
// melody tracker follows one voice only, so it jumped between the chord tones and their octaves). Pure, tested on synthetic chords.
//
// 1. Onsets: spectral flux of short frames (log magnitudes, only rises count), peaks over a running median, at least `minGap` apart.
//    Flux sees a chord change even when the level stays the same (a legato pad), which the level alone would not.
// 2. Each piece from one onset to the next (or until it falls silent) is analysed as a whole: one long Hann window, zero-padded, so low
//    notes are resolved as well as the piece allows.
// 3. Several pitches per piece by iterative harmonic summation (after Klapuri 2006): the pitch whose harmonics add up to the most
//    is taken, most of its harmonics are subtracted from the spectrum, and the next one is searched, while it is at least
//    `RELATIVE` of the first and up to `MAX_VOICES`. A candidate an octave above or below a pitch already taken must be clearly
//    stronger than its harmonics alone would make it, else it is a leftover of that pitch.

import { fft } from './keyDetect';
import type { MelodyNote } from './pitchTrack';

const RATE = 11025;
const FRAME = 1024;
const HOP = 128;
const FFT_N = 8192;
const MIN_MIDI = 28; // E1
const MAX_MIDI = 96; // C7
const MAX_VOICES = 4;
const RELATIVE = 0.3;
/**
 * A pitch an octave above or below one already found shares its harmonics. In a detuned supersaw the beating voices leave uneven partials,
 * so the octave above a single note can keep a quarter of the first pitch's weight: an octave doubling must be strong to count (a missed
 * doubling keeps the chord's notes right; a false one is the octave chaos this module exists to avoid).
 */
const RELATIVE_OCTAVE = 0.45;
/** The same for a twelfth, a 17th or a 19th above (3rd, 5th, 6th harmonic): measured leftovers 0.30-0.31, real notes there 0.34-0.43. */
const RELATIVE_HARMONIC = 0.32;
/** Semitones from a pitch to its 2nd..6th harmonic. */
const HARMONIC_STEPS = new Set([12, 19, 24, 28, 31]);
/** A semitone next to a pitch already found is mostly the flank of its peak in a short window: it must be nearly as strong as the first. */
const RELATIVE_SEMITONE = 0.7;
const MAX_HARMONICS = 10;
const MAX_HZ = 4500;

export interface ChordOptions {
  /** Shortest time between two chords in seconds (default 60 ms; the caller passes ~half a 16th at the loop's tempo). */
  minGap?: number;
  /**
   * Seconds per 16th when the audio is a loop at a known tempo that starts on a bar line: onsets are then looked for at the grid steps only
   * (`gridOnsets`), which keeps working under reverb and does not mistake the swing of detuned voices for attacks.
   */
  grid?: number;
}

function downsample(x: ArrayLike<number>, sampleRate: number): { y: Float32Array; rate: number } {
  const factor = Math.max(1, Math.round(sampleRate / RATE));
  const y = new Float32Array(Math.floor(x.length / factor));
  for (let i = 0; i < y.length; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) s += x[i * factor + k];
    y[i] = s / factor;
  }
  return { y, rate: sampleRate / factor };
}

const hann = (n: number) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1)));

/** Magnitude spectrum (FFT_N / 2 bins) of y[from, from + len), Hann-windowed and zero-padded. */
function spectrum(y: Float32Array, from: number, len: number, size = FFT_N): Float64Array {
  const n = Math.min(len, size, y.length - from);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const w = hann(n);
  for (let i = 0; i < n; i++) re[i] = y[from + i] * w[i];
  fft(re, im);
  const mag = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

/** Onset times (in samples of `y`) and the level of every frame. */
function onsetsOf(y: Float32Array, rate: number, minGap: number, grid?: number): { onsets: number[]; rms: Float32Array } {
  const frames = Math.max(0, Math.floor((y.length - FRAME) / HOP) + 1);
  const rms = new Float32Array(frames);
  const flux = new Float32Array(frames);
  const superFlux = new Float32Array(frames);
  const history: Float64Array[] = [];
  const w = hann(FRAME);
  let prev: Float64Array | null = null;
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const bins = FRAME / 2;
  for (let f = 0; f < frames; f++) {
    const at = f * HOP;
    let e = 0;
    for (let i = 0; i < FRAME; i++) {
      const v = y[at + i];
      e += v * v;
      re[i] = v * w[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(e / FRAME);
    fft(re, im);
    const cur = new Float64Array(bins);
    let sum = 0;
    for (let i = 1; i < bins; i++) {
      cur[i] = Math.log1p(100 * Math.hypot(re[i], im[i]));
      if (prev) sum += Math.max(0, cur[i] - prev[i]);
    }
    flux[f] = sum;
    // SuperFlux (Böck & Widmer 2013): against the frame two hops back, maximum-filtered over neighbouring bins, so beating and vibrato
    // (energy moving between neighbouring bins) do not count, and a rise smeared by reverb still adds up over two hops.
    const back = history[history.length - 2];
    if (back) {
      let sf = 0;
      for (let i = 1; i < bins - 1; i++) sf += Math.max(0, cur[i] - Math.max(back[i - 1], back[i], back[i + 1]));
      superFlux[f] = sf;
    }
    history.push(cur);
    if (history.length > 2) history.shift();
    prev = cur;
  }
  const loudest = rms.reduce((m, v) => Math.max(m, v), 0);
  const half = Math.round((0.4 * rate) / HOP);
  // Energy of y[a, b): the level right before and right after a point, in windows of 35 ms (low chords beat at 20-50 Hz, so a shorter
  // window would see their own swing as attacks).
  const W = 384;
  const energy = (a: number, b: number) => {
    let e = 0;
    for (let i = Math.max(0, a); i < Math.min(y.length, b); i++) e += y[i] * y[i];
    return e;
  };
  if (grid) return { onsets: gridOnsets(superFlux, y, rate, grid, energy, W, loudest, rms), rms };
  const candidates: { at: number; strength: number; struck: boolean }[] = [];
  for (let f = 1; f < frames - 1; f++) {
    if (rms[f] < loudest * 0.05 && rms[f + 1] < loudest * 0.05) continue;
    if (!(flux[f] >= flux[f - 1] && flux[f] > flux[f + 1])) continue;
    const near: number[] = [];
    for (let k = Math.max(0, f - half); k <= Math.min(frames - 1, f + half); k++) near.push(flux[k]);
    near.sort((a, b) => a - b);
    const median = near[near.length >> 1];
    const peak = near[near.length - 1];
    // Without a grid the margin stays strict (dense 16ths of a loop with a tempo go through `gridOnsets`, which handles them).
    if (flux[f] < median * 1.5 + 0.1 * peak) continue;
    // Log magnitudes jump as soon as a new sound enters the window, so the change is near the frame's end. The exact point is where the
    // level rises most clearly within the frame, at least fourfold (a struck chord after a rest or a decay); a legato change, or the swing of
    // detuned unison voices and beating low chords, has no such rise and keeps that estimate.
    const estimate = Math.min(y.length - 1, f * HOP + FRAME - HOP);
    let at = estimate;
    let best = 4;
    for (let s = estimate - FRAME; s <= estimate + HOP; s += 32) {
      if (s < W) continue;
      const after = energy(s, s + W);
      const ratio = after / (energy(s - W, s) + 1e-9 * W);
      if (ratio > best && after > W * (loudest * 0.05) ** 2) {
        best = ratio;
        at = s;
      }
    }
    // A note that ends also splashes over the spectrum (the cut is broadband): after an onset the sound goes on, after an ending it is
    // (nearly) gone. Only a drop to a quarter counts: detuned unison voices make the level of a held chord swing by half and more.
    if (energy(at, at + W) < energy(at - W, at) * 0.25) continue;
    candidates.push({ at, strength: flux[f], struck: at !== estimate });
  }
  // Peaks closer than `minGap` are one attack. The flux of one attack also spreads over a whole analysis frame: a peak placed on a real
  // rise and one without (left at its estimate) within a frame of each other are one attack too. Keep the one on the rise, else the stronger.
  const gap = minGap * rate;
  const kept: { at: number; strength: number; struck: boolean }[] = [];
  for (const c of candidates.sort((a, b) => a.at - b.at)) {
    const last = kept[kept.length - 1];
    const d = last ? c.at - last.at : Infinity;
    // A plain estimate after a placed rise is that rise's own flux, unless the level dipped in between (a fast arp: a new note).
    const dipped = () => {
      const [a, b] = last.at < c.at ? [last.at, c.at] : [c.at, last.at];
      const level = energy(b, b + W);
      for (let s = a + W; s < b - W / 2; s += 32) if (energy(s, s + W / 2) * 2 < level * 0.35) return true;
      return false;
    };
    if (last && (d < gap || (c.struck !== last.struck && d <= FRAME && !dipped()))) {
      if ((c.struck && !last.struck) || (c.struck === last.struck && c.strength > last.strength)) kept[kept.length - 1] = c;
      continue;
    }
    kept.push(c);
  }
  const starts = kept.map((c) => c.at);
  // A sound that starts at the very beginning has no rise before it; its own flux peak (left at its estimate) is then the same attack.
  if (frames && rms[0] > loudest * 0.05) {
    if (starts.length && !kept[0].struck && starts[0] <= FRAME) starts[0] = 0;
    else if (!starts.length || starts[0] > gap) starts.unshift(0);
  }
  return { onsets: starts, rms };
}

/**
 * Onsets of a loop on its 16th grid: at every step the strongest SuperFlux whose change point lies from 25 ms before to 35 ms after the
 * step. A step is an onset when that is at least 30 % of the loop's strong steps (98th percentile) and twice the general flux level. The
 * onset sits on the step, or on the clear level rise next to it (a loop's notes are a little early or late against the grid).
 */
function gridOnsets(
  flux: Float32Array,
  y: Float32Array,
  rate: number,
  grid: number,
  energy: (a: number, b: number) => number,
  W: number,
  loudest: number,
  rms: Float32Array,
): number[] {
  const step = grid * rate;
  // Steps that start in the last 40 ms of the file are the next loop pass, not this one.
  const count = Math.max(0, Math.ceil((y.length - 0.04 * rate) / step));
  const edge = (f: number) => f * HOP + FRAME - HOP;
  const strengths: number[] = [];
  for (let k = 0; k < count; k++) {
    const t = k * step;
    let best = 0;
    for (let f = 0; f < flux.length; f++) {
      const e = edge(f);
      if (e < t - 0.025 * rate) continue;
      if (e > t + 0.035 * rate) break;
      best = Math.max(best, flux[f]);
    }
    strengths.push(best);
  }
  const sorted = [...strengths].sort((a, b) => a - b);
  const strong = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))] ?? 0;
  const all = Array.from(flux).sort((a, b) => a - b);
  const level = all[all.length >> 1] ?? 0;
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const t = Math.round(k * step);
    const sounding = rms[Math.min(rms.length - 1, Math.floor(t / HOP))] > loudest * 0.05;
    const first = k === 0 && sounding;
    // Under reverb a note struck again while its own tail still rings barely rises in the (log) spectrum, but its direct sound still lifts
    // the level: a moderate rise together with a level jump counts too (measured: re-struck arp notes under reverb jump 2.3-3.5x, the swing
    // of a held detuned chord 1.4-1.6x). When the note before is still loud (an arp stepping down from its top note) the level moves less
    // (1.6-1.8x), but the spectrum then rises clearly (twice the general level, a held chord's swing 1.4-1.5x): a smaller jump does then.
    const jump = t >= W ? energy(t, t + W) / (energy(t - W, t) + 1e-12) : 0;
    const clearRise = strengths[k] >= 0.3 * strong && strengths[k] >= 2 * level;
    // ... and a pitch must really arrive there: the swing of a held chord's detuned voices also lifts the level now and then, but its
    // spectrum after minus before is scattered, without a note standing out.
    const softRise = strengths[k] >= 1.35 * level && jump >= (strengths[k] >= 2 * level ? 1.4 : 1.8) && t >= W && newNote(y, t, rate) >= 0.3;
    if (!first && !clearRise && !softRise) continue;
    // Place it on the clear rise near the step (at least a doubling; of those the point where the most energy is added, which is the attack
    // itself: just before it the window after only holds the start of the note), else on the step.
    let at = t;
    let rise = 0;
    for (let s = Math.max(W, t - Math.round(0.02 * rate)); s <= t + Math.round(0.03 * rate); s += 16) {
      const after = energy(s, s + W);
      const before = energy(s - W, s);
      if (after > 2 * before && after > W * (loudest * 0.05) ** 2 && after - before > rise) {
        rise = after - before;
        at = s;
      }
    }
    out.push(Math.min(y.length - 1, at));
  }
  return out;
}

const hzOf = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** The largest magnitude within ±`cents` of `hz`. */
function peakNear(mag: Float64Array, hz: number, binHz: number, cents = 45): { value: number; bin: number } {
  const lo = Math.max(1, Math.floor((hz * Math.pow(2, -cents / 1200)) / binHz));
  const hi = Math.min(mag.length - 1, Math.ceil((hz * Math.pow(2, cents / 1200)) / binHz));
  let value = 0;
  let bin = lo;
  for (let b = lo; b <= hi; b++) {
    if (mag[b] > value) {
      value = mag[b];
      bin = b;
    }
  }
  // The largest value at the edge of the range, still rising outside it, is the flank of a neighbour's peak, not a partial of this pitch.
  if ((bin === lo && mag[lo - 1] > value) || (bin === hi && hi + 1 < mag.length && mag[hi + 1] > value)) value *= 0.2;
  return { value, bin };
}

/** How much the harmonics of `midi` add up to in `mag` (weighted: the fundamental and low harmonics count most). */
function salience(mag: Float64Array, midi: number, binHz: number): number {
  const f0 = hzOf(midi);
  let s = 0;
  for (let h = 1; h <= MAX_HARMONICS && h * f0 < MAX_HZ; h++) s += peakNear(mag, h * f0, binHz).value / Math.pow(h, 0.7);
  return s;
}

/**
 * Takes the harmonics of `midi` out of the spectrum (in place). Only the part a smooth harmonic series explains is removed (Klapuri's
 * spectral smoothness): a harmonic that another note shares (A2's second harmonic is A3, its third is E4) stands out above its neighbours,
 * and what stands out is left for that other note.
 */
function subtract(mag: Float64Array, midi: number, binHz: number) {
  const f0 = hzOf(midi);
  const count = Math.min(MAX_HARMONICS * 2, Math.floor(RATE / 2 / f0));
  const v = Array.from({ length: count + 2 }, (_, h) => (h >= 1 && h <= count ? peakNear(mag, h * f0, binHz).value : 0));
  for (let h = 1; h <= count; h++) {
    if (!v[h]) continue;
    const neighbours = h === 1 ? v[2] : h === count ? v[h - 1] : (v[h - 1] + v[h + 1]) / 2;
    const smooth = Math.min(v[h], h === 1 ? v[h] : Math.max(neighbours, v[h] * 0.15));
    const keep = 1 - Math.min(0.97, smooth / v[h]);
    const lo = Math.max(1, Math.floor((h * f0 * Math.pow(2, -60 / 1200)) / binHz));
    const hi = Math.min(mag.length - 1, Math.ceil((h * f0 * Math.pow(2, 60 / 1200)) / binHz));
    for (let b = lo; b <= hi; b++) mag[b] *= keep;
  }
}

/** The pitches sounding together in one spectrum, lowest first. */
export function pitchesOf(mag: Float64Array, binHz: number, maxVoices = MAX_VOICES): number[] {
  const work = Float64Array.from(mag);
  const chosen: { midi: number; s: number }[] = [];
  let first = 0;
  let rejected = 0;
  const banned = new Set<number>();
  for (let voice = 0; voice < maxVoices; voice++) {
    let best = -1;
    let bestS = 0;
    for (let m = MIN_MIDI; m <= MAX_MIDI; m++) {
      if (banned.has(m) || chosen.some((c) => c.midi === m)) continue;
      const s = salience(work, m, binHz);
      if (s > bestS) {
        bestS = s;
        best = m;
      }
    }
    if (best < 0) break;
    if (!voice) first = bestS;
    else {
      // On a harmonic of a lower pitch already found (octave, twelfth, two octaves, major 17th, 19th): every partial of the candidate is
      // one of that pitch's, so a leftover of it looks like a note. Only upwards: a bass note under the chord (F2 under C4) is real, and a
      // false sub-octave has no fundamental of its own (checked above).
      const above = chosen.map((c) => best - c.midi).filter((d) => HARMONIC_STEPS.has(d));
      const octave = above.length > 0;
      const needed = above.some((d) => d % 12 === 0) ? RELATIVE_OCTAVE : RELATIVE_HARMONIC;
      const semitone = chosen.some((c) => Math.abs(c.midi - best) === 1);
      if (bestS < first * (octave ? needed : RELATIVE)) {
        if (!octave) break;
        // Too weak for an octave doubling: maybe another, non-octave pitch is still strong enough.
        banned.add(best);
        voice--;
        if (++rejected > 8) break;
        continue;
      }
      if (semitone && bestS < first * RELATIVE_SEMITONE) {
        banned.add(best);
        voice--;
        if (++rejected > 8) break;
        continue;
      }
    }
    // A sub-octave candidate only sums the even harmonics of a pitch above it: real only when its own fundamental is there.
    const fund = peakNear(work, hzOf(best), binHz).value;
    const strongest = Math.max(...Array.from({ length: 4 }, (_, h) => peakNear(work, hzOf(best) * (h + 1), binHz).value));
    if (fund < strongest * 0.2) {
      subtract(work, best, binHz);
      if (++rejected > 8) break;
      voice--;
      continue;
    }
    chosen.push({ midi: best, s: bestS });
    subtract(work, best, binHz);
  }
  return chosen.map((c) => c.midi).sort((a, b) => a - b);
}

/** The chords of a mono signal: for every piece between two onsets, one note per pitch sounding in it (same start and end). */
export function chordNotes(mono: ArrayLike<number>, sampleRate: number, opts: ChordOptions = {}): MelodyNote[] {
  const { y, rate } = downsample(mono, sampleRate);
  if (y.length < FRAME * 2) return [];
  const minGap = opts.minGap ?? 0.06;
  const { onsets, rms } = onsetsOf(y, rate, minGap, opts.grid);
  const loudest = rms.reduce((m, v) => Math.max(m, v), 0);
  if (!loudest) return [];
  const binHz = rate / FFT_N;
  const out: MelodyNote[] = [];
  const pieces: { from: number; to: number; peak: number }[] = [];
  for (let i = 0; i < onsets.length; i++) {
    const from = onsets[i];
    let to = i + 1 < onsets.length ? onsets[i + 1] : y.length;
    // The piece ends early when it falls silent (a short stab followed by a rest).
    const f0 = Math.floor(from / HOP);
    let peak = 0;
    for (let f = f0; f < Math.min(rms.length, Math.ceil(to / HOP)); f++) {
      peak = Math.max(peak, rms[f]);
      if (f > f0 + 2 && rms[f] < Math.max(peak * 0.1, loudest * 0.02)) {
        to = Math.min(to, f * HOP + FRAME / 2);
        break;
      }
    }
    if (peak < loudest * 0.05 || to - from < 0.03 * rate) continue;
    pieces.push({ from, to, peak });
  }
  for (const p of pieces) {
    // Skip the attack's first 10 ms (clicks and noise), analyse up to 0.7 s of the piece.
    const skip = Math.min(Math.round(0.01 * rate), Math.floor((p.to - p.from) / 4));
    const len = Math.min(FFT_N, Math.round(0.7 * rate), p.to - p.from - skip);
    // Under ~45 ms a spectrum cannot tell neighbouring notes apart: such a sliver (the end of one stab before the next) gives no notes.
    if (len < 0.045 * rate) continue;
    const mag = spectrum(y, p.from + skip, len);
    const velocity = Math.round((0.5 + 0.5 * (p.peak / loudest)) * 100) / 100;
    for (const pitch of withoutTails(pitchesOf(mag, binHz), y, p.from, skip, rate, binHz)) out.push({ start: p.from / rate, end: p.to / rate, pitch, velocity });
  }
  return out;
}

/**
 * Reverb (or a long release) lets the notes before an onset ring on into the piece. A pitch that only gets quieter across the onset was
 * not struck there: its harmonics in a short window right after the onset are below 85 % of the same window right before. Struck notes
 * jump up; a held chord note (a legato pad, a pitch two chords share) stays about level and is kept. The strongest pitch is always kept.
 */
function withoutTails(pitches: number[], y: Float32Array, from: number, skip: number, rate: number, binHz: number): number[] {
  const len = Math.round(0.08 * rate);
  if (pitches.length < 2 || from < len + skip) return pitches;
  const before = spectrum(y, from - len - skip, len);
  const after = spectrum(y, from + skip, len);
  const scored = pitches.map((m) => ({ m, a: salience(after, m, binHz), b: salience(before, m, binHz) }));
  const top = scored.reduce((best, x) => (x.a > best.a ? x : best), scored[0]);
  // The note struck just before rings on only as its tail here: well under its level before the onset. A held note swings with its
  // detuned voices, so only a clear drop (under 60 %) counts as a tail.
  return scored.filter((x) => x === top || !(x.b > 0 && x.a < TAIL_RATIO * x.b)).map((x) => x.m);
}

const TAIL_RATIO = 0.6;

/** How much of the strongest pitch right after `t` is new there (its salience in the change against its salience after), 0..1. */
function newNote(y: Float32Array, t: number, rate: number): number {
  const binHz = rate / FFT_N;
  const skip = Math.round(0.008 * rate);
  const diff = arrived(y, t, skip, rate, Math.round(0.2 * rate));
  const [top] = pitchesOf(diff, binHz, 1);
  if (top === undefined) return 0;
  const after = spectrum(y, t + skip, Math.round(0.07 * rate));
  const whole = salience(after, top, binHz);
  return whole > 0 ? salience(diff, top, binHz) / whole : 0;
}

/** The positive spectral change across an onset: the spectrum right after it minus the one right before (what arrived there). */
function arrived(y: Float32Array, from: number, skip: number, rate: number, room: number): Float64Array {
  const len = Math.round(0.07 * rate);
  const after = spectrum(y, from + skip, Math.max(256, Math.min(len, room - skip)));
  if (from < len + skip) return after;
  const before = spectrum(y, from - len, len);
  return after.map((v, k) => Math.max(0, v - before[k]));
}

/**
 * How many pitches arrive together at the onsets: the share of onsets where two or more do (0..1). Unlike `polyphony` of a chord
 * analysis, ringing reverb tails do not count, so it tells an arp in a big room from a chord loop.
 */
export function arrivalPolyphony(mono: ArrayLike<number>, sampleRate: number, opts: ChordOptions = {}): number {
  const { y, rate } = downsample(mono, sampleRate);
  if (y.length < FRAME * 2) return 0;
  const { onsets } = onsetsOf(y, rate, opts.minGap ?? 0.06, opts.grid);
  const binHz = rate / FFT_N;
  let poly = 0;
  let counted = 0;
  for (let i = 0; i < onsets.length; i++) {
    const room = (i + 1 < onsets.length ? onsets[i + 1] : y.length) - onsets[i];
    if (room < 0.03 * rate) continue;
    counted++;
    if (pitchesOf(arrived(y, onsets[i], Math.round(0.008 * rate), rate, room), binHz).length >= 2) poly++;
  }
  return counted ? poly / counted : 0;
}

/**
 * A line played into reverb (Karl: an arp or a melody "with too much reverb"): for every onset, the one pitch that **arrived** there, taken
 * from the spectrum right after the onset minus the spectrum right before it. The reverb of the earlier notes is in both and cancels; what
 * is left is the new note. Used when the frame-by-frame tracker finds no clear period in much of the sound (`lineConfidence`).
 */
export function struckLine(mono: ArrayLike<number>, sampleRate: number, opts: ChordOptions = {}): MelodyNote[] {
  const { y, rate } = downsample(mono, sampleRate);
  if (y.length < FRAME * 2) return [];
  const { onsets, rms } = onsetsOf(y, rate, opts.minGap ?? 0.06, opts.grid);
  const loudest = rms.reduce((m, v) => Math.max(m, v), 0);
  if (!loudest) return [];
  const binHz = rate / FFT_N;
  const skip = Math.round(0.008 * rate);
  const out: MelodyNote[] = [];
  for (let i = 0; i < onsets.length; i++) {
    const from = onsets[i];
    const to = i + 1 < onsets.length ? onsets[i + 1] : y.length;
    if (to - from < 0.03 * rate) continue;
    const [pitch] = pitchesOf(arrived(y, from, skip, rate, to - from), binHz, 1);
    if (pitch === undefined) continue;
    const f = Math.min(rms.length - 1, Math.floor(from / HOP) + 2);
    out.push({ start: from / rate, end: to / rate, pitch, velocity: Math.round((0.5 + 0.5 * Math.min(1, rms[f] / loudest)) * 100) / 100 });
  }
  return out;
}

/** How many pitches the pieces of a chord analysis hold: the share of pieces with two or more (0..1). */
export function polyphony(notes: MelodyNote[]): number {
  const per = new Map<number, number>();
  for (const n of notes) per.set(n.start, (per.get(n.start) ?? 0) + 1);
  if (!per.size) return 0;
  let poly = 0;
  for (const c of per.values()) if (c >= 2) poly++;
  return poly / per.size;
}
