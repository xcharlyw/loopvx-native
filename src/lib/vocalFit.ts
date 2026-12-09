import { BEATS_PER_BAR } from '../config';

/** Tempo the line budget is calibrated to: one line per bar. */
const REF_BPM = 150;

const bpmOf = (bpm: number): number => (Number.isFinite(bpm) && bpm > 0 ? bpm : REF_BPM);

const barsOf = (bars: number): number => (Number.isFinite(bars) && bars > 0 ? bars : 0);

/**
 * How many lyric lines sit comfortably in `bars` at `bpm`.
 * One line per bar at 150 BPM. A faster bar is shorter, so fewer lines fit
 * (8 bars at 155 BPM is still 8: round(8 × 150/155) = 8).
 */
export function linesThatFit(bars: number, bpm: number): number {
  const count = barsOf(bars);
  if (count <= 0) return 1;
  return Math.max(1, Math.round(count * (REF_BPM / bpmOf(bpm))));
}

/** Non-empty lines. Blank lines are breaks, not lines that have to fit. */
export function lyricLineCount(text: string): number {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).length;
}

export interface VocalFit {
  lines: number;
  /** Lines that fit in the chosen length at this tempo. */
  fit: number;
  /** "≈ 8 Zeilen passen in 8 Takte bei 155 BPM" */
  hint: string;
  tooLong: boolean;
  /** Set when the text has more lines than fit. */
  warning: string | null;
}

const barWord = (n: number) => (n === 1 ? 'Takt' : 'Takte');

/** The hint under the lyrics field, and a warning when the text is longer than the bars can hold. */
export function vocalFit(text: string, bars: number, bpm: number): VocalFit {
  const lines = lyricLineCount(text);
  const fit = linesThatFit(bars, bpm);
  const shownBars = barsOf(bars) || bars;
  const shownBpm = Math.round(bpmOf(bpm));
  const hint =
    fit === 1
      ? `≈ 1 Zeile passt in ${shownBars} ${barWord(shownBars)} bei ${shownBpm} BPM`
      : `≈ ${fit} Zeilen passen in ${shownBars} ${barWord(shownBars)} bei ${shownBpm} BPM`;
  const tooLong = lines > fit;
  const warning = tooLong ? `${lines} Zeilen sind zu lang für ${shownBars} ${barWord(shownBars)} (etwa ${fit} passen).` : null;
  return { lines, fit, hint, tooLong, warning };
}

/**
 * Sample tempo that makes `durationSec` of audio last exactly `bars` bars.
 * The same number the clip sheet's "Strecken auf" passes to `stretchClipToBars`.
 */
export function fitBpm(bars: number, durationSec: number): number {
  if (!(durationSec > 0) || !(bars > 0)) return 0;
  return Math.round(((bars * BEATS_PER_BAR * 60) / durationSec) * 100) / 100;
}
