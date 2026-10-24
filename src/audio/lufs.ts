import { LoudnessMeter } from './meterMath';

// Loudness of a rendered buffer (ITU-R BS.1770 / EBU R128): the K-weighting filter (a +4 dB high shelf around 1.7 kHz and a
// 38 Hz high-pass), the channels' mean squares summed, gated integration through `LoudnessMeter`. Pure, so the auto mix and the
// master can measure offline renders the same way the Meter device measures the live mix.

type Coeffs = [number, number, number, number, number];

/** Pre-filter (high shelf) of BS.1770 for any sample rate, from the analog prototype the standard's 48 kHz coefficients come from. */
function shelf(sampleRate: number): Coeffs {
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sampleRate);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  return [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
}

/** RLB high-pass of BS.1770. */
function highpass(sampleRate: number): Coeffs {
  const f0 = 38.13547087602444;
  const Q = 0.5003270373238773;
  const K = Math.tan((Math.PI * f0) / sampleRate);
  const a0 = 1 + K / Q + K * K;
  return [1 / a0, -2 / a0, 1 / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
}

function filter(x: ArrayLike<number>, [b0, b1, b2, a1, a2]: Coeffs): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** One channel through the K-weighting filter. */
export const kWeight = (x: ArrayLike<number>, sampleRate: number): Float32Array => filter(filter(x, shelf(sampleRate)), highpass(sampleRate));

/** Integrated loudness (LUFS, gated) of the channels; -Infinity for silence. Mono counts as one channel, like BS.1770. */
export function lufsOf(channels: ArrayLike<number>[], sampleRate: number): number {
  if (!channels.length || !channels[0].length) return -Infinity;
  const weighted = channels.map((c) => kWeight(c, sampleRate));
  const meter = new LoudnessMeter();
  const hop = Math.max(1, Math.round(sampleRate * 0.1));
  const length = weighted[0].length;
  for (let at = 0; at < length; at += hop) {
    const end = Math.min(length, at + hop);
    let ms = 0;
    for (const w of weighted) {
      let sum = 0;
      for (let i = at; i < end; i++) sum += w[i] * w[i];
      ms += sum / (end - at);
    }
    meter.push(ms, (end - at) / sampleRate);
  }
  return meter.integrated;
}

/** Highest absolute sample over all channels, in dBFS. */
export function peakDbOf(channels: ArrayLike<number>[]): number {
  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}
