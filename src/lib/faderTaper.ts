// A volume fader that moves like a console's (Karl: "when I go down in dB I can hardly set it"): a linear gain wastes the whole lower half of the
// travel on the last 6 dB. The travel is a dB scale instead, bent through a few points so the useful range (-30 .. 0 dB) gets most of it. Pure, tested.

/** Fader position (0 bottom .. 1 top) and the level there: below the first point the gain falls to zero (-∞). */
const POINTS: { r: number; db: number }[] = [
  { r: 0.03, db: -60 },
  { r: 0.25, db: -30 },
  { r: 0.5, db: -15 },
  { r: 0.75, db: -5 },
];

const toLinear = (db: number) => Math.pow(10, db / 20);
const toDbFloat = (g: number) => 20 * Math.log10(g);

/** The gain (linear) at a fader position; `maxGain` is the gain at the top. */
export function faderGain(ratio: number, maxGain: number): number {
  const r = Math.max(0, Math.min(1, ratio));
  const top = { r: 1, db: toDbFloat(maxGain) };
  if (r <= POINTS[0].r) return (r / POINTS[0].r) * toLinear(POINTS[0].db);
  const pts = [...POINTS, top];
  for (let i = 1; i < pts.length; i++) {
    if (r <= pts[i].r) {
      const a = pts[i - 1];
      const b = pts[i];
      return toLinear(a.db + ((b.db - a.db) * (r - a.r)) / (b.r - a.r));
    }
  }
  return maxGain;
}

/** The fader position (0..1) of a gain: the inverse of `faderGain`. */
export function faderRatio(gain: number, maxGain: number): number {
  if (gain <= 0) return 0;
  const g = Math.min(gain, maxGain);
  const first = toLinear(POINTS[0].db);
  if (g <= first) return (g / first) * POINTS[0].r;
  const db = toDbFloat(g);
  const pts = [...POINTS, { r: 1, db: toDbFloat(maxGain) }];
  for (let i = 1; i < pts.length; i++) {
    if (db <= pts[i].db) {
      const a = pts[i - 1];
      const b = pts[i];
      return a.r + ((b.r - a.r) * (db - a.db)) / (b.db - a.db);
    }
  }
  return 1;
}
