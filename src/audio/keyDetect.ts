// Key detection for loops whose file name says nothing about the key: a chromagram (energy per pitch class from an FFT between
// 60 Hz and 2 kHz over up to 40 s) correlated with the Krumhansl-Kessler major and minor profiles in all 12 transpositions. Pure, so
// it is tested on synthetic chords; the arranger uses it to put generated MIDI parts into the key of the user's own synth loop.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const N = 4096;
const TARGET_RATE = 11025;

/** In-place radix-2 FFT (re, im of length N, a power of two). */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Energy per pitch class (C = 0), normalised to a sum of 1; null for silence. */
export function chroma(mono: ArrayLike<number>, sampleRate: number, maxSeconds = 40): number[] | null {
  const step = Math.max(1, Math.round(sampleRate / TARGET_RATE));
  const rate = sampleRate / step;
  const len = Math.min(Math.floor(mono.length / step), Math.floor(maxSeconds * rate));
  if (len < N) return null;
  const x = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    for (let k = 0; k < step; k++) s += mono[i * step + k] ?? 0;
    x[i] = s / step;
  }
  const window = Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  const pcOfBin: number[] = [];
  for (let k = 0; k < N / 2; k++) {
    const f = (k * rate) / N;
    pcOfBin.push(f >= 60 && f <= 2000 ? (((Math.round(12 * Math.log2(f / 440)) + 9) % 12) + 12) % 12 : -1);
  }
  const out = new Array(12).fill(0);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let start = 0; start + N <= len; start += N / 2) {
    for (let i = 0; i < N; i++) {
      re[i] = x[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) {
      const pc = pcOfBin[k];
      if (pc >= 0) out[pc] += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    }
  }
  const sum = out.reduce((a, b) => a + b, 0);
  return sum > 1e-9 ? out.map((v) => v / sum) : null;
}

function correlate(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** The key that fits a chromagram best, with every key's score (correlation). */
export function keyFromChroma(c: number[]): { key: string; score: number; runnerUp: number } {
  const scores: { key: string; score: number }[] = [];
  for (let root = 0; root < 12; root++) {
    for (const [mode, profile] of [['minor', MINOR], ['major', MAJOR]] as const) {
      const rotated = c.map((_, i) => c[(i + root) % 12]);
      scores.push({ key: `${NAMES[root]} ${mode}`, score: correlate(rotated, profile) });
    }
  }
  scores.sort((a, b) => b.score - a.score);
  return { key: scores[0].key, score: scores[0].score, runnerUp: scores[1].score };
}

/**
 * The key of a loop, or null when it is unclear: silence, drums only (a flat chromagram correlates weakly with every profile) or two
 * keys almost tied. Relative major/minor ties go to minor (the techno default) because both profiles share the notes.
 */
export function detectKey(mono: ArrayLike<number>, sampleRate: number): string | null {
  const c = chroma(mono, sampleRate);
  if (!c) return null;
  const best = keyFromChroma(c);
  if (best.score < 0.5) return null;
  if (best.score - best.runnerUp < 0.02) {
    // a near tie between a key and its relative: say minor
    const [root, mode] = best.key.split(' ');
    if (mode === 'major') return `${NAMES[(NAMES.indexOf(root) + 9) % 12]} minor`;
  }
  return best.key;
}
