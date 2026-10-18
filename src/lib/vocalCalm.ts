/** Largest value of the "Ruhe" knob: 300 % = calmest voice, clearly slower, four beats of rest after every line. */
export const MAX_CALM = 3;

/**
 * The "Ruhe" knob of a spoken vocal. Up to 100 % it is ElevenLabs' stability (0..1). Beyond 100 % the voice is already as
 * even as it gets, so the rest makes it calmer in two gentle ways: it speaks slower (12 % per 100 %, so 200 % = 0.88x and 300 % = 0.76x,
 * the voice's own speed, not a stretched take) and rests after every line (2 beats per 100 %, 200 % = 2 beats, 300 % = 4 beats).
 */
export function calmSplit(ruhe: number | undefined): { stability: number; pauseBeats: number; slow: number } {
  const v = typeof ruhe === 'number' && Number.isFinite(ruhe) ? Math.min(MAX_CALM, Math.max(0, ruhe)) : 0.5;
  const extra = Math.max(0, v - 1);
  return { stability: Math.min(1, v), pauseBeats: Math.round(extra * 2 * 100) / 100, slow: Math.round((1 - 0.12 * extra) * 1000) / 1000 };
}

/** Seconds of silence for a number of beats at the project tempo. */
export function pauseSeconds(beats: number, bpm: number): number {
  return beats > 0 && bpm > 0 ? Math.round((beats * 60 * 1000) / bpm) / 1000 : 0;
}
