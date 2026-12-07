// Turns a synth note into the new engine's recipe (`DspSpec`) and names the wavetable spectra it needs. Pure: the
// recipe is the classic engine's own (`planVoice`, `adsrPoints`, `glideTime`), so every preset plays the same notes,
// envelopes and modulation in both engines.
import type { OscWave, SynthSettings } from '../../types';
import { adsrPoints, glideTime, morphRange, planVoice } from '../synth';
import { tableSpectrum } from '../wavetables';
import type { DspSpec, LfoShape, Spectrum } from './core';

/** Spectrum of a basic wave (Web Audio's built-in shapes), 512 harmonics. */
export function basicSpectrum(wave: OscWave, harmonics = 512): Spectrum {
  const re = new Float32Array(harmonics + 1);
  const im = new Float32Array(harmonics + 1);
  for (let k = 1; k <= harmonics; k++) {
    if (wave === 'sine') im[k] = k === 1 ? 1 : 0;
    else if (wave === 'sawtooth') im[k] = ((k % 2 ? 1 : -1) * 2) / (Math.PI * k);
    else if (wave === 'square') im[k] = k % 2 ? 4 / (Math.PI * k) : 0;
    else im[k] = k % 2 ? ((((k - 1) / 2) % 2 ? -1 : 1) * 8) / (Math.PI * Math.PI * k * k) : 0;
  }
  return { re, im };
}

const cache = new Map<string, Spectrum>();

/** The spectrum behind a store key: "basic:<wave>:0" or "<table id>:<frame 0..64>". */
export function spectrumFor(key: string): Spectrum {
  let sp = cache.get(key);
  if (!sp) {
    const [id, a, b] = key.split(':');
    if (id === 'basic') sp = basicSpectrum(a as OscWave);
    else {
      const t = tableSpectrum(id, Number(b ?? a) / 64);
      sp = { re: t.real, im: t.imag };
    }
    cache.set(key, sp);
  }
  return sp;
}

/** Every spectrum key a recipe plays (static frames and the whole range a morph can reach). */
export function specKeys(spec: DspSpec): string[] {
  const out = new Set<string>();
  for (const o of spec.oscs) {
    if (!o.morph) out.add(`${o.table}:${Math.round(o.frame)}`);
    else {
      const lo = Math.max(0, Math.floor(Math.min(o.frame, o.frame + o.morph.amount)));
      const hi = Math.min(64, Math.ceil(Math.max(o.frame, o.frame + o.morph.amount)));
      for (let f = lo; f <= hi; f++) out.add(`${o.table}:${f}`);
    }
  }
  return [...out];
}

/**
 * The recipe of one note: `level` is the amp envelope's peak, `hold` how long the key is held (s), `fromPitch` the note it
 * glides from. Positions come from `planVoice`, so a modulated wavetable runs between the same two positions as the classic
 * engine's crossfade (`morphRange`), but through every frame in between.
 */
export function dspSpec(synth: SynthSettings, pitch: number, level: number, hold: number, bpm: number, fromPitch?: number): DspSpec {
  const plan = planVoice(synth, pitch, bpm);
  const slots = plan.mod.slots;
  const oscs: DspSpec['oscs'] = plan.oscs.map((o) => {
    const table = o.table ? o.table.id : `basic:${o.wave}`;
    const slot = o.table ? slots.find((m) => m.target === (o.osc === 'B' ? 'posB' : 'posA')) : undefined;
    let frame = o.table ? Math.round(o.table.pos * 64) : 0;
    let morph: DspSpec['oscs'][number]['morph'];
    if (o.table && slot) {
      const { lo, hi } = morphRange(o.table.pos, slot.amount);
      // the source value 1 sits at pos + amount: start at that end's opposite and move toward it
      const from = slot.amount >= 0 ? lo : hi;
      const to = slot.amount >= 0 ? hi : lo;
      frame = Math.round(from * 64);
      morph = { source: slot.source, amount: Math.round(to * 64) - frame };
    }
    return { table, frame, freq: o.freq, gain: o.gain, pan: o.pan ?? 0, phase: o.phase ?? 0, ...(morph ? { morph } : {}) };
  });
  if (plan.sub) oscs.push({ table: 'basic:sine', frame: 0, freq: plan.sub.freq, gain: plan.sub.gain, pan: 0, phase: 0 });
  const glide = glideTime(synth);
  const f = plan.filter;
  return {
    oscs,
    noise: plan.noise,
    grit: plan.grit,
    filter: { ...f, lfoShape: (synth.lfoShape ?? 'sine') as LfoShape },
    amp: adsrPoints(synth, level, hold),
    env2: plan.mod.env2 ? adsrPoints(plan.mod.env2, 1, hold) : null,
    lfos: plan.mod.lfos.map((l) => ({ source: l.source, shape: l.shape as LfoShape, hz: l.hz })),
    mods: slots.filter((m) => m.target !== 'posA' && m.target !== 'posB').map((m) => ({ source: m.source, target: m.target as DspSpec['mods'][number]['target'], amount: m.amount })),
    glide: fromPitch !== undefined && glide > 0 && fromPitch !== pitch ? { semis: fromPitch - pitch, time: glide } : null,
    drive: Math.max(0, Math.min(1, synth.drive ?? 0)),
    driveMode: synth.driveMode ?? 'soft',
  };
}

/** Whether a sound plays on the new engine (an oscillator synth set to it). */
export const usesDsp = (synth: Pick<SynthSettings, 'wave' | 'engine'>) =>
  synth.engine === 'dsp' && (synth.wave === 'sawtooth' || synth.wave === 'square' || synth.wave === 'sine' || synth.wave === 'triangle');
