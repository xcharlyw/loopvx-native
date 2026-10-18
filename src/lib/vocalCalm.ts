/** Largest value of the "Ruhe" knob: 300 % = the take plays three times as long. */
export const MAX_CALM = 3;

/**
 * The "Ruhe" knob of a spoken vocal. Up to 100 % it is ElevenLabs' stability (0..1). Beyond 100 % the voice is already as
 * even as it gets, so the rest calms the take down in time: 200 % plays it twice as long, 300 % three times (pitch kept),
 * so the same eight lines fill 16 or 24 bars instead of 8.
 */
export function calmSplit(ruhe: number | undefined): { stability: number; stretch: number } {
  const v = typeof ruhe === 'number' && Number.isFinite(ruhe) ? Math.min(MAX_CALM, Math.max(0, ruhe)) : 0.5;
  return { stability: Math.min(1, v), stretch: Math.max(1, v) };
}

/**
 * The tempo to store on a sample so that it plays `stretch` times as long at the project tempo (clips warp by
 * project tempo / sample tempo, so a sample "at" twice the tempo plays at half speed).
 */
export function stretchedBpm(projectBpm: number, stretch: number): number {
  return Math.round(projectBpm * stretch * 100) / 100;
}
