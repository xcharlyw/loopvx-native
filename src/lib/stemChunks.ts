// Chunks for the browser stem separation (pure, tested): a long tune is separated in pieces of about a minute, each in a fresh
// worker, so the model's memory does not grow with the tune's length; the pieces overlap and are crossfaded linearly.

export interface Chunk {
  start: number;
  end: number;
}

/** Pieces of `chunkSec` seconds that overlap by `overlapSec` and cover samples 0..total. */
export function chunkPlan(total: number, sampleRate: number, chunkSec: number, overlapSec: number): Chunk[] {
  const size = Math.max(1, Math.round(chunkSec * sampleRate));
  const overlap = Math.min(Math.round(overlapSec * sampleRate), Math.floor(size / 2));
  const step = size - overlap;
  const out: Chunk[] = [];
  for (let start = 0; ; start += step) {
    const end = Math.min(total, start + size);
    out.push({ start, end });
    if (end >= total) break;
  }
  return out;
}

/** The overlap of chunk i with the one before (0 for the first). */
export const overlapBefore = (plan: Chunk[], i: number) => (i > 0 ? Math.max(0, plan[i - 1].end - plan[i].start) : 0);

/**
 * Adds a separated piece into the whole-tune buffer at `start`, faded in over `fadeIn` samples and out over `fadeOut` samples
 * (the overlaps with its neighbours). Complementary linear ramps: two neighbours' weights sum to 1 in their overlap.
 */
export function stitchInto(out: Float32Array, piece: Float32Array, start: number, fadeIn: number, fadeOut: number): void {
  const n = Math.min(piece.length, out.length - start);
  for (let i = 0; i < n; i++) {
    let w = 1;
    if (fadeIn > 0 && i < fadeIn) w = (i + 0.5) / fadeIn;
    const tail = n - i;
    if (fadeOut > 0 && tail <= fadeOut) w = Math.min(w, (tail - 0.5) / fadeOut);
    out[start + i] += piece[i] * w;
  }
}
