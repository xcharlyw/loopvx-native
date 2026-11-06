import type { KickPart } from '../types';
import { MAX_DELAY_MS, MAX_LAYER_DB, MIN_LAYER_DB } from './kickbuilder';

// Auto-align for the Kick Builder (issue #64): layers from different packs start at different points in their files and come at very
// different levels, so the parts of a kick do not hit together and one part buries the others. Pure maths (tested): find where each
// layer's sound really starts, delay the early ones so all start together, set each part's level against the body and trim the whole
// kick so its sum peaks at TARGET_PEAK_DB. The target levels are starting points for the ear, not a rule.

export interface LayerAudio {
  part: KickPart;
  /** Mono samples. */
  data: Float32Array;
  sampleRate: number;
}

export interface LayerFit {
  gainDb: number;
  delayMs: number;
}

/** Each part's level against the body (dB, RMS over the part's own window). */
export const PART_TARGET_DB: Record<KickPart, number> = { body: 0, attack: -3, rumble: -4, drive: -6, gate: -9 };

/** How long a part is measured from its start: a click is short, a rumble long. */
const PART_WINDOW_S: Record<KickPart, number> = { attack: 0.015, body: 0.12, rumble: 0.3, drive: 0.15, gate: 0.15 };

/** The level the combined kick peaks at, leaving headroom for the track's effects. */
export const TARGET_PEAK_DB = -3;

/** Which layer the others are measured against when there is no body. */
const REFERENCE_ORDER: KickPart[] = ['body', 'rumble', 'drive', 'attack', 'gate'];

const dbOf = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));

function peakOf(data: Float32Array): number {
  let p = 0;
  for (let i = 0; i < data.length; i++) p = Math.max(p, Math.abs(data[i]));
  return p;
}

/**
 * Seconds until the layer's sound starts: the first sample reaching 10 % of the layer's peak, moved back to the last moment before it
 * that was still near silence (2 % of the peak, at most 5 ms back), so the start of the attack is kept and not its loudest point.
 * A silent layer starts at 0.
 */
export function onsetSec(data: Float32Array, sampleRate: number): number {
  const peak = peakOf(data);
  if (peak <= 1e-6) return 0;
  let i = 0;
  while (i < data.length && Math.abs(data[i]) < 0.1 * peak) i++;
  const limit = Math.max(0, i - Math.round(0.005 * sampleRate));
  let j = i;
  while (j > limit && Math.abs(data[j - 1]) >= 0.02 * peak) j--;
  return j / sampleRate;
}

/** RMS of `seconds` from `start`. */
export function windowRms(data: Float32Array, sampleRate: number, start: number, seconds: number): number {
  const a = Math.max(0, Math.round(start * sampleRate));
  const b = Math.min(data.length, a + Math.max(1, Math.round(seconds * sampleRate)));
  if (b <= a) return 0;
  let sum = 0;
  for (let i = a; i < b; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / (b - a));
}

const clampDb = (v: number) => Math.min(MAX_LAYER_DB, Math.max(MIN_LAYER_DB, Math.round(v * 2) / 2));

/** The sum of the layers as they would play (time in the first layer's rate). */
function mixPeak(layers: LayerAudio[], fits: Map<KickPart, LayerFit>): number {
  const sr = layers[0].sampleRate;
  let length = 0;
  for (const l of layers) length = Math.max(length, Math.ceil(((fits.get(l.part)!.delayMs / 1000) + l.data.length / l.sampleRate) * sr));
  const mix = new Float32Array(length);
  for (const l of layers) {
    const fit = fits.get(l.part)!;
    const gain = Math.pow(10, fit.gainDb / 20);
    const offset = Math.round((fit.delayMs / 1000) * sr);
    const ratio = l.sampleRate / sr;
    for (let i = 0; i + offset < length; i++) {
      const k = Math.round(i * ratio);
      if (k >= l.data.length) break;
      mix[i + offset] += gain * l.data[k];
    }
  }
  return peakOf(mix);
}

/**
 * Gain and delay for every layer with audio. Silent layers keep 0 dB / 0 ms. One layer alone only gets its level trimmed.
 */
export function autoAlignKick(layers: LayerAudio[]): Map<KickPart, LayerFit> {
  const sounding = layers.filter((l) => l.data.length > 0 && peakOf(l.data) > 1e-6);
  const fits = new Map<KickPart, LayerFit>();
  for (const l of layers) fits.set(l.part, { gainDb: 0, delayMs: 0 });
  if (!sounding.length) return fits;

  const onsets = new Map(sounding.map((l) => [l.part, onsetSec(l.data, l.sampleRate)]));
  const latest = Math.max(...onsets.values());
  const ref = REFERENCE_ORDER.map((p) => sounding.find((l) => l.part === p)).find(Boolean)!;
  const refLevel = dbOf(windowRms(ref.data, ref.sampleRate, onsets.get(ref.part)!, PART_WINDOW_S[ref.part]));

  for (const l of sounding) {
    const delayMs = Math.min(MAX_DELAY_MS, Math.round((latest - onsets.get(l.part)!) * 1000));
    const level = dbOf(windowRms(l.data, l.sampleRate, onsets.get(l.part)!, PART_WINDOW_S[l.part]));
    // The reference sits at 0 dB before the trim; every other part lands at its target against it.
    const gainDb = l === ref ? 0 : refLevel + PART_TARGET_DB[l.part] - PART_TARGET_DB[ref.part] - level;
    fits.set(l.part, { gainDb, delayMs });
  }

  // The balance between the parts matters more than the loudness: when the trim would push a part past the knob's top, the whole
  // kick stays quieter instead (raise the track or the instrument level).
  const highest = Math.max(...sounding.map((l) => fits.get(l.part)!.gainDb));
  const trim = Math.min(TARGET_PEAK_DB - dbOf(mixPeak(sounding, fits)), MAX_LAYER_DB - highest);
  for (const l of sounding) {
    const f = fits.get(l.part)!;
    fits.set(l.part, { ...f, gainDb: clampDb(f.gainDb + trim) });
  }
  return fits;
}
