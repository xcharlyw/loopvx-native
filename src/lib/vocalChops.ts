import type { Clip } from '../types';
import { uid } from './project';

/** Chop lengths in bars the clip sheet offers. */
export const CHOP_BARS = [0.5, 1, 2] as const;

/** Fade at the end of every chop (bars): a cut in the middle of a word would click without it. */
const CHOP_FADE = 1 / 64;

/**
 * Hook chops of a vocal clip, like the vocal chops in a techno drop: the first `chopBars` of the clip's material repeat at the start
 * of every `2 * chopBars` over the clip's own span (½ bar = a stutter on every beat pair, 1 bar = call / rest, 2 bars = a hook every
 * 4 bars). Each chop keeps the clip's offset, gain and pitch and gets a short fade out; the fade-in stays on the first chop
 * only. The last chop is cut at the clip's end. Returns the clip unchanged (in a list) when it is not longer than one chop.
 */
export function chopClip(clip: Clip, chopBars: number): Clip[] {
  if (!(chopBars > 0) || clip.notes || clip.length <= chopBars) return [clip];
  const step = chopBars * 2;
  const end = clip.start + clip.length;
  const out: Clip[] = [];
  for (let at = clip.start, n = 0; at < end - 1e-6; at += step, n++) {
    const length = Math.min(chopBars, end - at);
    out.push({
      id: uid(),
      sampleId: clip.sampleId,
      start: at,
      length,
      offset: clip.offset,
      ...(clip.gainDb !== undefined ? { gainDb: clip.gainDb } : {}),
      ...(clip.pitch !== undefined ? { pitch: clip.pitch } : {}),
      ...(clip.muted ? { muted: true } : {}),
      ...(n === 0 && (clip.fadeIn ?? 0) > 0 ? { fadeIn: clip.fadeIn } : {}),
      fadeOut: Math.min(CHOP_FADE, length / 4),
    });
  }
  return out;
}
