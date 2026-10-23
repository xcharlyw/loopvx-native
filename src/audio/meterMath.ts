// The maths of the Meter device (a MiniMeters-style analyser): loudness after ITU-R BS.1770 / EBU R128 (momentary 400 ms,
// short-term 3 s, integrated with the -70 LUFS absolute and -10 LU relative gate), log-spaced spectrum bands and peak hold.
// Pure, so it is tested; the device's nodes (devicenodes.ts) only deliver the analyser data.

/** LUFS of a K-weighted mean square summed over the channels. -0.691 dB makes a 997 Hz sine read like its RMS level. */
export const msToLufs = (ms: number): number => (ms > 0 ? -0.691 + 10 * Math.log10(ms) : -Infinity);

/**
 * An analyser hands out the mono downmix (L + R) / 2, but BS.1770 sums the energy of the channels. For correlated material (what
 * a club mix mostly is in the bass, where the energy sits) the sum is 2x the downmix's mean square; uncorrelated stereo reads up
 * to 3 dB low. Without a channel splitter (react-native-audio-api has none) this is the closest estimate.
 */
export const stereoMs = (monoMs: number): number => 2 * monoMs;

export const meanSquare = (data: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return data.length ? sum / data.length : 0;
};

export const peakOf = (data: ArrayLike<number>): number => {
  let p = 0;
  for (let i = 0; i < data.length; i++) p = Math.max(p, Math.abs(data[i]));
  return p;
};

export const gainToDb = (g: number): number => (g > 0 ? 20 * Math.log10(g) : -Infinity);

const BLOCK = 0.4;
const STEP = 0.1; // gating blocks overlap by 75 %
const SHORT = 3;
const MAX_BLOCKS = 36000; // one hour of gating blocks

/**
 * Loudness from a stream of measurements: `push(ms, seconds)` adds `seconds` of audio whose K-weighted (channel-summed) mean
 * square was `ms`. Momentary and short-term are energy averages over the last 0.4 s and 3 s; every 0.1 s a 0.4 s block goes into
 * the integrated loudness, which is gated like EBU R128.
 */
export class LoudnessMeter {
  private recent: { ms: number; dur: number }[] = [];
  private blocks: number[] = [];
  private sinceBlock = 0;

  push(ms: number, seconds: number) {
    if (!(seconds > 0) || !Number.isFinite(ms)) return;
    this.recent.push({ ms: Math.max(0, ms), dur: seconds });
    let total = this.recent.reduce((t, r) => t + r.dur, 0);
    while (this.recent.length > 1 && total - this.recent[0].dur >= SHORT) total -= this.recent.shift()!.dur;
    this.sinceBlock += seconds;
    while (this.sinceBlock >= STEP) {
      this.sinceBlock -= STEP;
      if (this.covered() >= BLOCK - 1e-9) {
        this.blocks.push(this.average(BLOCK));
        if (this.blocks.length > MAX_BLOCKS) this.blocks.shift();
      }
    }
  }

  private covered(): number {
    return this.recent.reduce((t, r) => t + r.dur, 0);
  }

  /** Energy average over the last `window` seconds (or what there is). */
  private average(window: number): number {
    let left = window;
    let energy = 0;
    let time = 0;
    for (let i = this.recent.length - 1; i >= 0 && left > 1e-9; i--) {
      const take = Math.min(left, this.recent[i].dur);
      energy += this.recent[i].ms * take;
      time += take;
      left -= take;
    }
    return time > 0 ? energy / time : 0;
  }

  get momentary(): number {
    return this.covered() > 0 ? msToLufs(this.average(BLOCK)) : -Infinity;
  }

  get shortTerm(): number {
    return this.covered() > 0 ? msToLufs(this.average(SHORT)) : -Infinity;
  }

  /** Integrated loudness since the last reset: blocks under -70 LUFS are out, then those 10 LU under their own average. */
  get integrated(): number {
    const loud = this.blocks.filter((b) => msToLufs(b) > -70);
    if (!loud.length) return -Infinity;
    const gate = msToLufs(loud.reduce((a, b) => a + b, 0) / loud.length) - 10;
    const kept = loud.filter((b) => msToLufs(b) > gate);
    return kept.length ? msToLufs(kept.reduce((a, b) => a + b, 0) / kept.length) : -Infinity;
  }

  reset() {
    this.recent = [];
    this.blocks = [];
    this.sinceBlock = 0;
  }
}

/**
 * The analyser's FFT (dB per bin) in `n` log-spaced bands from 20 Hz to 20 kHz: the power average of each band's bins, or the bins around
 * its centre where bands are narrower than a bin (the bass). `tilt` dB per octave around 1 kHz makes music read flatter (pink).
 */
export function logBands(db: ArrayLike<number>, sampleRate: number, n: number, tilt = 3, lo = 20, hi = 20000): number[] {
  const binHz = sampleRate / 2 / db.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const f0 = lo * Math.pow(hi / lo, i / n);
    const f1 = lo * Math.pow(hi / lo, (i + 1) / n);
    const fc = Math.sqrt(f0 * f1);
    let a = Math.floor(f0 / binHz);
    let b = Math.ceil(f1 / binHz);
    if (b - a < 2) {
      a = Math.max(0, Math.floor(fc / binHz) - 1);
      b = a + 2;
    }
    // The power average of the band's bins (a max would let single bins spike the wide treble bands)
    let power = 0;
    let count = 0;
    for (let k = Math.max(0, a); k < Math.min(db.length, b); k++) {
      if (Number.isFinite(db[k])) power += Math.pow(10, db[k] / 10);
      count++;
    }
    const level = count && power > 0 ? 10 * Math.log10(power / count) : -140;
    out.push(level + tilt * Math.log2(fc / 1000));
  }
  return out;
}

/** Peak hold that falls back at `fall` dB per second once the signal drops below it. */
export function holdPeaks(prev: number[] | null, next: number[], seconds: number, fall = 18): number[] {
  if (!prev || prev.length !== next.length) return next.slice();
  return next.map((v, i) => Math.max(v, prev[i] - fall * seconds));
}

/** Low / mid / high energy shares of an FFT frame (dB per bin): the colour of a waveform column (bass red, mids green, highs blue). */
export function bandShares(db: ArrayLike<number>, sampleRate: number, splits: [number, number] = [250, 4000]): [number, number, number] {
  const binHz = sampleRate / 2 / db.length;
  const e = [0, 0, 0];
  for (let k = 1; k < db.length; k++) {
    const f = k * binHz;
    const p = Math.pow(10, db[k] / 10);
    e[f < splits[0] ? 0 : f < splits[1] ? 1 : 2] += p;
  }
  const sum = e[0] + e[1] + e[2];
  return sum > 0 ? [e[0] / sum, e[1] / sum, e[2] / sum] : [0, 0, 0];
}

/** Loudness targets the meter can show a line for. */
export const LUFS_TARGETS = [-14, -9, -6];
