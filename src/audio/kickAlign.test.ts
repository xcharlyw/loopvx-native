import { autoAlignKick, onsetSec, TARGET_PEAK_DB, windowRms, type LayerAudio } from './kickAlign';
import type { KickPart } from '../types';

const SR = 44100;

/** A decaying sine starting after `leadMs` of silence. */
function tone(part: KickPart, { freq, amp, leadMs, decay, seconds = 0.5 }: { freq: number; amp: number; leadMs: number; decay: number; seconds?: number }): LayerAudio {
  const data = new Float32Array(Math.round(seconds * SR));
  const lead = Math.round((leadMs / 1000) * SR);
  for (let i = lead; i < data.length; i++) {
    const t = (i - lead) / SR;
    data[i] = amp * Math.exp(-t / decay) * Math.sin(2 * Math.PI * freq * t);
  }
  return { part, data, sampleRate: SR };
}

/** The layers summed as the engine plays them. */
function play(layers: LayerAudio[], fits: ReturnType<typeof autoAlignKick>): Float32Array {
  const out = new Float32Array(SR);
  for (const l of layers) {
    const f = fits.get(l.part)!;
    const g = Math.pow(10, f.gainDb / 20);
    const off = Math.round((f.delayMs / 1000) * SR);
    for (let i = 0; i < l.data.length && i + off < out.length; i++) out[i + off] += g * l.data[i];
  }
  return out;
}

describe('kick builder auto-align', () => {
  it('finds where a layer starts, not where it is loudest', () => {
    const l = tone('body', { freq: 60, amp: 0.8, leadMs: 7, decay: 0.1 });
    expect(onsetSec(l.data, SR) * 1000).toBeGreaterThan(6);
    expect(onsetSec(l.data, SR) * 1000).toBeLessThan(7.5);
    expect(onsetSec(new Float32Array(100), SR)).toBe(0);
  });

  it('delays the early layers so every part starts together', () => {
    const layers = [
      tone('attack', { freq: 3000, amp: 0.5, leadMs: 0, decay: 0.004 }),
      tone('body', { freq: 120, amp: 0.7, leadMs: 3, decay: 0.08 }),
      tone('rumble', { freq: 50, amp: 0.6, leadMs: 12, decay: 0.25 }),
    ];
    const fits = autoAlignKick(layers);
    const starts = layers.map((l) => onsetSec(l.data, SR) * 1000 + fits.get(l.part)!.delayMs);
    expect(Math.max(...starts) - Math.min(...starts)).toBeLessThanOrEqual(1);
    expect(fits.get('rumble')!.delayMs).toBe(0);
  });

  it('sets each part against the body, whatever level its file came at', () => {
    const quiet = tone('body', { freq: 120, amp: 0.1, leadMs: 0, decay: 0.08 });
    const loud = tone('rumble', { freq: 50, amp: 0.9, leadMs: 0, decay: 0.25 });
    const fits = autoAlignKick([quiet, loud]);
    const body = windowRms(quiet.data, SR, 0, 0.12) * Math.pow(10, fits.get('body')!.gainDb / 20);
    const rumble = windowRms(loud.data, SR, 0, 0.3) * Math.pow(10, fits.get('rumble')!.gainDb / 20);
    // Rumble target -4 dB against the body; gains are rounded to 0.5 dB.
    expect(20 * Math.log10(rumble / body)).toBeCloseTo(-4, 0);
  });

  it('trims the whole kick to peak at the target level', () => {
    const layers = [tone('body', { freq: 120, amp: 0.3, leadMs: 2, decay: 0.08 }), tone('drive', { freq: 200, amp: 0.3, leadMs: 0, decay: 0.1 })];
    const fits = autoAlignKick(layers);
    let peak = 0;
    for (const x of play(layers, fits)) peak = Math.max(peak, Math.abs(x));
    expect(20 * Math.log10(peak)).toBeGreaterThan(TARGET_PEAK_DB - 0.6);
    expect(20 * Math.log10(peak)).toBeLessThan(TARGET_PEAK_DB + 0.6);
  });

  it('leaves silent layers alone and never leaves the knob ranges', () => {
    const silent: LayerAudio = { part: 'gate', data: new Float32Array(1000), sampleRate: SR };
    const tiny = tone('body', { freq: 120, amp: 1e-4, leadMs: 60, decay: 0.08 });
    const click = tone('attack', { freq: 3000, amp: 0.9, leadMs: 0, decay: 0.003 });
    const fits = autoAlignKick([silent, tiny, click]);
    expect(fits.get('gate')).toEqual({ gainDb: 0, delayMs: 0 });
    for (const f of fits.values()) {
      expect(f.gainDb).toBeGreaterThanOrEqual(-30);
      expect(f.gainDb).toBeLessThanOrEqual(6);
      expect(f.delayMs).toBeLessThanOrEqual(40);
    }
    expect(autoAlignKick([]).size).toBe(0);
  });

  it('keeps the balance when quiet files cannot be raised far enough', () => {
    const layers = [tone('body', { freq: 120, amp: 0.01, leadMs: 0, decay: 0.08 }), tone('rumble', { freq: 50, amp: 0.01, leadMs: 0, decay: 0.25 })];
    const fits = autoAlignKick(layers);
    expect(Math.max(...[...fits.values()].map((f) => f.gainDb))).toBeLessThanOrEqual(6);
    const body = windowRms(layers[0].data, SR, 0, 0.12) * Math.pow(10, fits.get('body')!.gainDb / 20);
    const rumble = windowRms(layers[1].data, SR, 0, 0.3) * Math.pow(10, fits.get('rumble')!.gainDb / 20);
    expect(20 * Math.log10(rumble / body)).toBeCloseTo(-4, 0);
  });
});
