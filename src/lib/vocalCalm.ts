/** Largest value of the "Ruhe" knob: 300 % = four beats of silence after every line. */
export const MAX_CALM = 3;

/**
 * The "Ruhe" knob of a spoken vocal. Up to 100 % it is ElevenLabs' stability (0..1). Beyond 100 % the voice is already as
 * even as it gets, so the rest becomes silence between the lines (not a slowed-down voice): every 100 % above adds two beats
 * after each line, 200 % = 2 beats, 300 % = 4 beats.
 */
export function calmSplit(ruhe: number | undefined): { stability: number; pauseBeats: number } {
  const v = typeof ruhe === 'number' && Number.isFinite(ruhe) ? Math.min(MAX_CALM, Math.max(0, ruhe)) : 0.5;
  return { stability: Math.min(1, v), pauseBeats: Math.round(Math.max(0, v - 1) * 2 * 100) / 100 };
}

/** Seconds of silence for a number of beats at the project tempo. */
export function pauseSeconds(beats: number, bpm: number): number {
  return beats > 0 && bpm > 0 ? Math.round((beats * 60 * 1000) / bpm) / 1000 : 0;
}
