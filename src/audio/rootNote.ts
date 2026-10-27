import { fft } from './keyDetect';

// The tuned fundamental of a kick or rumble loop (Karl: "the melody was not in key and the harmony off"): a schranz kick loop has a pitch
// (the rumble ring of the kick), and a melody in another key fights it. Pure, tested. The loop's long-term power spectrum between 30 and 95 Hz
// (blocks of 32768 samples, Hann window, averaged) has one clear peak at the rumble; parabolic interpolation on the log power gives the
// frequency to a fraction of a bin (1.3 Hz), which is a tenth of a semitone at 50 Hz.

const BLOCK = 32768;
const LOW_HZ = 30;
const HIGH_HZ = 95;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export interface RootNote {
  hz: number;
  /** 0 = C … 11 = B. */
  pitchClass: number;
  /** Name with octave, e.g. "A1". */
  name: string;
  /** Distance to the nearest equal-tempered note, -50..+50. */
  cents: number;
  /** Peak against the band's average: about 3 and up is a clear tone, below that a mere guess. */
  strength: number;
}

export function lowRoot(data: ArrayLike<number>, sampleRate: number, maxSeconds = 24): RootNote | null {
  const n = Math.min(data.length, Math.floor(maxSeconds * sampleRate));
  if (n < BLOCK) return null;
  const lo = Math.floor((LOW_HZ * BLOCK) / sampleRate);
  const hi = Math.ceil((HIGH_HZ * BLOCK) / sampleRate);
  const power = new Float64Array(hi + 2);
  const re = new Float64Array(BLOCK);
  const im = new Float64Array(BLOCK);
  let blocks = 0;
  for (let at = 0; at + BLOCK <= n; at += BLOCK / 2) {
    for (let i = 0; i < BLOCK; i++) {
      re[i] = data[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (BLOCK - 1)));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = lo - 1; k <= hi + 1; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    blocks++;
  }
  if (!blocks) return null;
  let peak = lo;
  let sum = 0;
  for (let k = lo; k <= hi; k++) {
    sum += power[k];
    if (power[k] > power[peak]) peak = k;
  }
  const mean = sum / (hi - lo + 1);
  if (!(power[peak] > 0) || !(mean > 0)) return null;
  const a = Math.log(power[peak - 1] + 1e-30);
  const b = Math.log(power[peak] + 1e-30);
  const c = Math.log(power[peak + 1] + 1e-30);
  const shift = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
  const hz = ((peak + shift) * sampleRate) / BLOCK;
  const midi = 69 + 12 * Math.log2(hz / 440);
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  return { hz, pitchClass, name: `${NAMES[pitchClass]}${Math.floor(rounded / 12) - 1}`, cents: Math.round((midi - rounded) * 100), strength: power[peak] / mean };
}
