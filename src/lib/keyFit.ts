import type { Sample } from '../types';
import { keyPitch } from './libraryFilter';

// "All tracks in key": a sample with a known key that does not play in the project's key is shifted by the fewest semitones that bring
// it there (`Clip.pitch`, played by the time-stretcher so the tempo stays). Pure, so it is tested; the arranger applies it to its clips.

const wrap = (n: number) => ((n % 12) + 12) % 12;
/** -5..+6: the shorter way round the octave (a tritone goes up). */
const signed = (n: number) => {
  const w = wrap(n);
  return w > 6 ? w - 12 : w;
};

/**
 * Semitones to move a sample from `sampleKey` so it plays in `projectKey`: the key itself or its relative (same notes). 0 when it
 * already does, or when either key is unknown. The smallest move wins, a tie goes up.
 */
export function pitchToKey(sampleKey: string | undefined, projectKey: string): number {
  const s = keyPitch(sampleKey);
  const p = keyPitch(projectKey);
  if (!s || !p) return 0;
  const mode = p.mode ?? 'minor';
  // The roots that give the project's notes: its own in its mode, and the relative key in the other mode.
  const targets: { root: number; mode: 'major' | 'minor' }[] = [
    { root: p.root, mode },
    { root: wrap(mode === 'minor' ? p.root + 3 : p.root - 3), mode: mode === 'minor' ? 'major' : 'minor' },
  ];
  let best: number | undefined;
  for (const t of targets) {
    if (s.mode && s.mode !== t.mode) continue; // a sample with a known mode only matches the target of that mode
    const d = signed(t.root - s.root);
    if (best === undefined || Math.abs(d) < Math.abs(best) || (Math.abs(d) === Math.abs(best) && d > best)) best = d;
  }
  return best ?? 0;
}

/** How far a re-pitch warp (the default) moves a sample's pitch at the project tempo, in semitones; 0 for a stretched or tempo-less sample. */
export function warpDrift(sample: Pick<Sample, 'bpm' | 'warp'>, projectBpm: number): number {
  if (sample.warp === 'stretch' || !sample.bpm || !projectBpm) return 0;
  return 12 * Math.log2(projectBpm / sample.bpm);
}

/**
 * The `pitch` a clip of this sample needs to play in the project's key, or undefined to leave the clip alone (key unknown, or already in key
 * and the warp does not move it). A set pitch makes the clip time-stretched, which also keeps a key that a re-pitch warp would drift away
 * from when the project tempo differs from the sample's (more than 15 cents): then the answer is 0.
 */
export function clipPitchFor(sample: Pick<Sample, 'key' | 'bpm' | 'warp'>, projectBpm: number, projectKey: string): number | undefined {
  if (!keyPitch(sample.key)) return undefined;
  const shift = pitchToKey(sample.key, projectKey);
  if (shift !== 0) return shift;
  return Math.abs(warpDrift(sample, projectBpm)) > 0.15 ? 0 : undefined;
}

/** "+3" / "−2" for the result texts. */
export const pitchText = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}`;
