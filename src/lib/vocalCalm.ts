/** Largest value of the "Ruhe" knob: 300 % = calmest voice, a bit slower, two beats of rest after every line. */
export const MAX_CALM = 3;

/**
 * The "Ruhe" knob of a spoken vocal. Up to 100 % it is ElevenLabs' stability (0..1). Beyond 100 % the voice is already as
 * even as it gets, so the rest makes it calmer in two gentle ways: it speaks a little slower (10 % per 100 %, so 300 % = 0.8x,
 * natural, not a stretched take) and rests after every line (1 beat per 100 %, 300 % = 2 beats).
 */
export function calmSplit(ruhe: number | undefined): { stability: number; pauseBeats: number; slow: number } {
  const v = typeof ruhe === 'number' && Number.isFinite(ruhe) ? Math.min(MAX_CALM, Math.max(0, ruhe)) : 0.5;
  const extra = Math.max(0, v - 1);
  return { stability: Math.min(1, v), pauseBeats: Math.round(extra * 100) / 100, slow: Math.round((1 - 0.1 * extra) * 1000) / 1000 };
}

/** Seconds of silence for a number of beats at the project tempo. */
export function pauseSeconds(beats: number, bpm: number): number {
  return beats > 0 && bpm > 0 ? Math.round((beats * 60 * 1000) / bpm) / 1000 : 0;
}
