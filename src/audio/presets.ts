import { devicesKeptOnSoundChange } from '../lib/vocalFx';
import { DEFAULT_SYNTH, uid } from '../lib/project';
import type { Device, DeviceType, SynthSettings, Track, TrackFx } from '../types';
import { MAX_DEVICES } from './devices';
import { KICKBUILDER_PRESET, KICK_PRESET, KIT909_PRESET, NOISE_PRESET, SAMPLER_PRESET } from './synth';

// The sound library of the oscillator synth, drum voices included: what the sound browser lists.
// A preset sets the whole instrument (so nothing of the previous sound lingers) and the "sound" effects
// of the track (drive, reverb, delay, pump); the DJ filter and pan stay as the user left them. A preset can also bring its own effects
// (`devices`, like the FX page of a plugin synth): they sit at the front of the track's device chain, marked `preset`, and the next sound
// replaces them; devices the user added stay, and so does a Techno-Vocal-FX chain.

export type PresetCategory = 'Hard Techno' | 'Bass' | 'Lead' | 'Pad' | 'Pluck & Stab' | 'Drums';
export const PRESET_CATEGORIES: PresetCategory[] = ['Hard Techno', 'Bass', 'Lead', 'Pad', 'Pluck & Stab', 'Drums'];

/** An effect a preset brings: a device type and the parameters that differ from its defaults. */
export interface PresetDevice {
  type: DeviceType;
  params?: Record<string, number>;
}

export interface SoundPreset {
  id: string;
  name: string;
  category: PresetCategory;
  /** One line for the browser. */
  hint: string;
  /** The pitch to audition it on. */
  note: number;
  synth: SynthSettings;
  fx?: Pick<TrackFx, 'drive' | 'reverb' | 'delay' | 'pump'>;
  /** The sound's own effects, in signal order (they go in front of the user's devices). */
  devices?: PresetDevice[];
}

const synth = (patch: Partial<SynthSettings>): SynthSettings => ({ ...DEFAULT_SYNTH, ...patch });
const BASS = 36;
const MID = 60;

const RAW_PRESETS: SoundPreset[] = [
  // ---------------- Hard Techno (neo-rave: Reese, screeches, rave leads, hoovers) ----------------
  // Built like a Serum patch with its FX page: the synth makes the raw sound, the preset's own devices (saturation, EQ, glue, space) make
  // it hard. Matched against Karl's own loops (PYREZ / Wraith screeches and leads, a NNW reese, an FSS acid line) by measured spectra:
  // screeches are dense and smeared on top (grit = noise FM), very wide, with pitch swoops and glide; reeses are near mono with the body
  // at 120-400 Hz. Levels were matched by offline renders (see presets.test.ts and CLAUDE.md), so switching sounds keeps the mix in place.
  {
    id: 'ht-reese',
    name: 'Raveyard Reese',
    category: 'Hard Techno',
    hint: 'Zwei Sägen gegeneinander verstimmt, fast mono, Körper in den Tiefmitten, satt verzerrt: der Neo-Rave-Bass',
    note: BASS,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'sawtooth', octave: 0, detune: 17, level: 0.95 }, unison: 3, spread: 22, width: 0.25, grit: 0.3, sub: 0.15, cutoff: 1500, resonance: 1.5, filterEnv: 0.8, filterDecay: 0.3, lfo2Rate: 0.5, mods: [{ source: 'lfo2', target: 'cutoff', amount: 0.12 }], attack: 0.004, decay: 0.3, sustain: 0.95, release: 0.18 }),
    devices: [
      { type: 'sat', params: { mode: 3, drive: 16, tone: 12000, out: -10 } },
      { type: 'eq', params: { hp: 35, p1F: 250, p1G: 2, p1Q: 0.8, p2F: 700, p2G: -3 } },
    ],
  },
  {
    id: 'ht-reese-dark',
    name: 'Dark Phase Reese',
    category: 'Hard Techno',
    hint: 'Dunkler Reese, der durch einen Flanger dreht: schiebt im Break',
    note: BASS,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'sawtooth', octave: -1, detune: -9, level: 0.8 }, unison: 2, spread: 14, width: 0.3, grit: 0.2, sub: 0.25, cutoff: 750, resonance: 3, filter24: true, lfo2Rate: 0.25, mods: [{ source: 'lfo2', target: 'cutoff', amount: 0.18 }], attack: 0.01, decay: 0.3, sustain: 1, release: 0.25 }),
    devices: [
      { type: 'chorus', params: { rate: 0.25, depth: 0.7, delay: 4, feedback: 0.55, mix: 0.5 } },
      { type: 'sat', params: { mode: 3, drive: 14, tone: 8000, out: -10 } },
      { type: 'eq', params: { hp: 32, p1F: 300, p1G: -2, hsF: 6000, hsG: -3 } },
    ],
  },
  {
    id: 'ht-reese-hard',
    name: 'Clipped Reese',
    category: 'Hard Techno',
    hint: 'Säge gegen Rechteck, gefaltet und hart geclippt: aggressiv im Drop',
    note: BASS,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: 0, detune: 24, level: 0.85 }, unison: 3, spread: 18, width: 0.3, grit: 0.3, sub: 0.15, cutoff: 1600, resonance: 3, filter24: true, filterEnv: 1.5, filterDecay: 0.18, attack: 0.003, decay: 0.25, sustain: 0.9, release: 0.15 }),
    devices: [
      { type: 'sat', params: { mode: 2, drive: 9, tone: 12000, mix: 0.55, out: -3 } },
      { type: 'sat', params: { mode: 1, drive: 12, tone: 10000, out: -13 } },
      { type: 'eq', params: { hp: 35, p1F: 250, p1G: 2, p2F: 2500, p2G: 2 } },
    ],
  },
  {
    id: 'ht-reese-wobble',
    name: 'Wobble Reese',
    category: 'Hard Techno',
    hint: 'Reese, dessen Filter in Vierteln pumpt: treibt die Groove-Teile',
    note: BASS,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'sawtooth', octave: 0, detune: 12, level: 0.9 }, unison: 3, spread: 16, width: 0.3, grit: 0.25, sub: 0.25, cutoff: 700, resonance: 5, filter24: true, lfo2Rate: 4, lfo2Shape: 'triangle', mods: [{ source: 'lfo2', target: 'cutoff', amount: 0.3 }], attack: 0.004, decay: 0.3, sustain: 0.95, release: 0.15 }),
    devices: [
      { type: 'sat', params: { mode: 3, drive: 14, tone: 9000, out: -10 } },
      { type: 'eq', params: { hp: 30, p1F: 400, p1G: -2 } },
    ],
  },
  {
    id: 'ht-screech',
    name: 'Raveyard Screech',
    category: 'Hard Techno',
    hint: 'Hard-Sync-Screech mit Grit: oben verschmiert und schreiend, rutscht in jeden Ton, extrem breit, mit Hall',
    note: 72,
    synth: synth({ wave: 'sawtooth', tableA: 'sync', posA: 0.45, oscB: { wave: 'sawtooth', octave: 0, detune: 17, level: 0.8 }, unison: 7, spread: 45, width: 1, noise: 0.15, grit: 0.75, glide: 0.05, cutoff: 13000, resonance: 1, lfo2Rate: 8, lfo2Shape: 'triangle', env2: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.1 }, mods: [{ source: 'env2', target: 'pitch', amount: -0.12 }, { source: 'env2', target: 'posA', amount: 0.3 }, { source: 'lfo2', target: 'pitch', amount: 0.015 }], attack: 0.002, decay: 0.22, sustain: 0.7, release: 0.15 }),
    fx: { delay: 0.15 },
    devices: [
      { type: 'sat', params: { mode: 1, drive: 22, tone: 16000, out: -14 } },
      { type: 'sat', params: { mode: 0, drive: 12, tone: 15000, out: -9 } },
      { type: 'eq', params: { hp: 220, p2F: 3000, p2G: 2, p2Q: 0.7, hsF: 8000, hsG: 3 } },
      { type: 'reverb', params: { size: 2.6, predelay: 10, lowcut: 350, damp: 12000, mix: 0.28 } },
    ],
  },
  {
    id: 'ht-screech-siren',
    name: 'Siren Screech',
    category: 'Hard Techno',
    hint: 'Resonanter Bandpass, der im Takt heult, steigt in jede Note hinein: die Rave-Sirene',
    note: 72,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'sawtooth', octave: 1, detune: 9, level: 0.6 }, unison: 5, spread: 30, width: 1, grit: 0.45, noise: 0.1, cutoff: 2200, resonance: 11, filterType: 'bandpass', lfoRate: 2, lfoShape: 'triangle', lfoDepth: 0, env2: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.2 }, mods: [{ source: 'lfo1', target: 'cutoff', amount: 0.35 }, { source: 'env2', target: 'pitch', amount: -0.25 }], attack: 0.01, decay: 0.3, sustain: 0.9, release: 0.25 }),
    devices: [
      { type: 'sat', params: { mode: 2, drive: 12, tone: 14000, mix: 0.7, out: -4 } },
      { type: 'sat', params: { mode: 1, drive: 14, tone: 12000, out: -3 } },
      { type: 'eq', params: { hp: 300 } },
      { type: 'reverb', params: { size: 3, predelay: 15, lowcut: 500, mix: 0.28 } },
    ],
  },
  {
    id: 'ht-screech-acid',
    name: 'Acid Scream',
    category: 'Hard Techno',
    hint: '303 mit Slide: Filter klappt bei jedem Ton zu, wandert über vier Takte, doppelt verzerrt, mit punktiertem Echo',
    note: 43,
    synth: synth({ wave: 'sawtooth', unison: 1, grit: 0.2, glide: 0.07, cutoff: 700, resonance: 11, filter24: true, filterEnv: 2.6, filterDecay: 0.16, lfoRate: 0.25, lfoShape: 'triangle', lfoDepth: 0, mods: [{ source: 'lfo1', target: 'cutoff', amount: 0.3 }], attack: 0.002, decay: 0.2, sustain: 0.75, release: 0.08 }),
    devices: [
      { type: 'sat', params: { mode: 3, drive: 22, tone: 9000, out: -14 } },
      { type: 'sat', params: { mode: 1, drive: 10, tone: 9000, out: -11 } },
      { type: 'eq', params: { hp: 60, p1F: 900, p1G: 2 } },
      { type: 'echo', params: { sync: 1, division: 2, feedback: 0.35, hp: 400, lp: 6000, mix: 0.2 } },
      { type: 'reverb', params: { size: 1.6, lowcut: 500, mix: 0.12 } },
    ],
  },
  {
    id: 'ht-screech-metal',
    name: 'Metal Screech',
    category: 'Hard Techno',
    hint: 'FM-Wavetable mit viel Grit, springt in 16teln: metallisch, schneidend, ganz oben',
    note: 72,
    synth: synth({ wave: 'sawtooth', tableA: 'fm', posA: 0.7, oscB: { wave: 'square', table: 'screech', pos: 0.6, octave: 1, detune: -13, level: 0.6 }, unison: 7, spread: 35, width: 1, grit: 0.9, glide: 0.03, cutoff: 14000, resonance: 1, lfo2Rate: 4, lfo2Shape: 'square', mods: [{ source: 'lfo2', target: 'posA', amount: 0.3 }], attack: 0.002, decay: 0.18, sustain: 0.6, release: 0.12 }),
    devices: [
      { type: 'sat', params: { mode: 1, drive: 24, tone: 16000, out: -15 } },
      { type: 'sat', params: { mode: 2, drive: 8, tone: 14000, mix: 0.4, out: -3 } },
      { type: 'eq', params: { hp: 300, p2F: 3500, p2G: 2, lp: 15000 } },
      { type: 'reverb', params: { size: 1.8, lowcut: 500, mix: 0.2 } },
    ],
  },
  {
    id: 'ht-screech-vox',
    name: 'Vox Screech',
    category: 'Hard Techno',
    hint: 'Vokal-Wavetable, die im halben Takt „schreit“, mit Grit und Slide: menschlich, verzerrt',
    note: 72,
    synth: synth({ wave: 'sawtooth', tableA: 'vowel', posA: 0.3, oscB: { wave: 'sawtooth', table: 'sync', pos: 0.5, octave: 0, detune: 12, level: 0.55 }, unison: 7, spread: 40, width: 1, grit: 0.6, noise: 0.1, glide: 0.06, cutoff: 11000, resonance: 3, lfo2Rate: 2, env2: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.1 }, mods: [{ source: 'lfo2', target: 'posA', amount: 0.5 }, { source: 'env2', target: 'pitch', amount: -0.1 }], attack: 0.003, decay: 0.3, sustain: 0.85, release: 0.2 }),
    fx: { delay: 0.12 },
    devices: [
      { type: 'sat', params: { mode: 1, drive: 20, tone: 14000, out: -13 } },
      { type: 'eq', params: { hp: 250, p1F: 900, p1G: 2, lp: 14000 } },
      { type: 'reverb', params: { size: 2.4, predelay: 20, lowcut: 400, mix: 0.25 } },
    ],
  },
  {
    id: 'ht-rave-lead',
    name: 'Raveyard Lead',
    category: 'Hard Techno',
    hint: 'Supersaw mit Oktave und Grit, rutscht in jeden Ton, verzerrt, mit Hall und Echo: die große Rave-Hook',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'sawtooth', octave: 1, detune: 9, level: 0.5 }, unison: 7, spread: 42, width: 1, grit: 0.35, glide: 0.04, cutoff: 12000, resonance: 1.5, filterEnv: 0.5, filterDecay: 0.25, env2: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.2 }, mods: [{ source: 'env2', target: 'pitch', amount: -0.06 }], attack: 0.003, decay: 0.3, sustain: 0.85, release: 0.3 }),
    fx: { delay: 0.15 },
    devices: [
      { type: 'sat', params: { mode: 1, drive: 16, tone: 14000, out: -11 } },
      { type: 'eq', params: { hp: 90, p1F: 350, p1G: 2, p2F: 2500, p2G: 5, hsF: 8000, hsG: 5 } },
      { type: 'reverb', params: { size: 3, predelay: 25, lowcut: 300, damp: 11000, mix: 0.25 } },
    ],
  },
  {
    id: 'ht-rave-stab',
    name: 'Neo Rave Stab',
    category: 'Hard Techno',
    hint: 'Kurzer, breiter Akkord-Schlag mit Filter-Zupfen, etwas Grit und viel Raum',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: 0, detune: -10, level: 0.6 }, unison: 7, spread: 38, width: 1, grit: 0.2, cutoff: 1800, resonance: 2, filterEnv: 2.2, filterDecay: 0.12, attack: 0.001, decay: 0.18, sustain: 0, release: 0.12 }),
    devices: [
      { type: 'sat', params: { mode: 1, drive: 12, tone: 12000, out: -8.5 } },
      { type: 'eq', params: { hp: 200, p1F: 600, p1G: -2 } },
      { type: 'reverb', params: { size: 2.8, predelay: 10, lowcut: 350, mix: 0.35 } },
    ],
  },
  {
    id: 'ht-hoover',
    name: 'Neo Hoover',
    category: 'Hard Techno',
    hint: 'Der Hoover: Säge und Rechteck eine Oktave tiefer, extrem breit, kippt und gleitet in jeden Ton',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: -1, detune: -22, level: 0.85 }, unison: 7, spread: 85, width: 1, grit: 0.25, glide: 0.08, cutoff: 3800, resonance: 2, env2: { attack: 0.002, decay: 0.28, sustain: 0, release: 0.2 }, mods: [{ source: 'env2', target: 'pitch', amount: 0.2 }], attack: 0.006, decay: 0.3, sustain: 0.9, release: 0.25 }),
    devices: [
      { type: 'chorus', params: { rate: 0.8, depth: 0.5, delay: 12, mix: 0.4 } },
      { type: 'sat', params: { mode: 3, drive: 14, tone: 12000, out: -9 } },
      { type: 'eq', params: { hp: 90 } },
      { type: 'reverb', params: { size: 2.5, lowcut: 300, mix: 0.2 } },
    ],
  },
  {
    id: 'ht-lead-square',
    name: 'Hard Square Lead',
    category: 'Hard Techno',
    hint: 'Verstimmte Rechtecke, resonant und geclippt, mit Grit und Slide: der kantige Hard-Techno-Lead',
    note: MID,
    synth: synth({ wave: 'square', oscB: { wave: 'sawtooth', octave: 0, detune: 11, level: 0.6 }, unison: 5, spread: 28, width: 0.9, grit: 0.3, glide: 0.04, cutoff: 4200, resonance: 6, filter24: true, filterEnv: 1.2, filterDecay: 0.15, attack: 0.002, decay: 0.25, sustain: 0.8, release: 0.15 }),
    fx: { delay: 0.12 },
    devices: [
      { type: 'sat', params: { mode: 1, drive: 16, tone: 11000, out: -11.5 } },
      { type: 'eq', params: { hp: 200, p2F: 2000, p2G: 2 } },
      { type: 'reverb', params: { size: 1.8, lowcut: 400, mix: 0.18 } },
    ],
  },
  {
    id: 'ht-pluck',
    name: 'Rave Pluck',
    category: 'Hard Techno',
    hint: 'Kurzer, heller Supersaw-Pluck für 16tel-Arps',
    note: 72,
    synth: synth({ wave: 'sawtooth', unison: 5, spread: 30, width: 1, grit: 0.15, cutoff: 1200, resonance: 3, filterEnv: 3.5, filterDecay: 0.1, attack: 0.001, decay: 0.15, sustain: 0, release: 0.1 }),
    fx: { delay: 0.2 },
    devices: [
      { type: 'sat', params: { mode: 1, drive: 9, tone: 13000, out: -5 } },
      { type: 'eq', params: { hp: 250 } },
      { type: 'reverb', params: { size: 2, lowcut: 400, mix: 0.25 } },
    ],
  },
  // ---------------- Bass ----------------
  {
    id: 'reese',
    name: 'Reese Bass',
    category: 'Bass',
    hint: 'Zwei verstimmte Saws, die gegeneinander schweben, mit langsamem Filter',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.2, oscB: { wave: 'sawtooth', octave: 0, detune: 14, level: 1 }, unison: 2, spread: 8, sub: 0.5, cutoff: 700, resonance: 2.5, lfoRate: 0.5, lfoDepth: 0.35, attack: 0.01, decay: 0.2, sustain: 0.9, release: 0.25 }),
    fx: { drive: 0.18 },
  },
  {
    id: 'reese-hard',
    name: 'Hard Reese',
    category: 'Bass',
    hint: 'Breiter, aggressiver Reese mit Wobble und Verzerrung',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.25, oscB: { wave: 'sawtooth', octave: -1, detune: -9, level: 0.9 }, unison: 3, spread: 24, sub: 0.4, cutoff: 520, resonance: 5, filterEnv: 1.5, filterDecay: 0.18, lfoRate: 2, lfoDepth: 0.5, attack: 0.005, decay: 0.2, sustain: 0.85, release: 0.15 }),
    fx: { drive: 0.45 },
  },
  {
    id: 'rumble-saw',
    name: 'Rumble Saw',
    category: 'Bass',
    hint: 'Kurzer, dunkler Rumble-Bass; mit Pump auf die Kick',
    note: BASS,
    synth: synth({ wave: 'sawtooth', unison: 3, spread: 12, sub: 0.6, cutoff: 380, resonance: 1.5, filterEnv: 0.5, filterDecay: 0.12, attack: 0.003, decay: 0.12, sustain: 0.5, release: 0.06 }),
    fx: { drive: 0.15, pump: 0.7 },
  },
  {
    id: 'sub',
    name: 'Sub Bass',
    category: 'Bass',
    hint: 'Reines, tiefes Sinus-Fundament',
    note: BASS,
    synth: synth({ wave: 'sine', oscB: { wave: 'triangle', octave: 0, detune: 0, level: 0.2 }, cutoff: 400, resonance: 0.7, attack: 0.005, decay: 0.1, sustain: 1, release: 0.15 }),
  },
  {
    id: 'acid',
    name: 'Acid 303',
    category: 'Bass',
    hint: 'Quietschender Resonanz-Filter mit schneller Hüllkurve',
    note: 48,
    synth: synth({ wave: 'sawtooth', grit: 0.15, glide: 0.07, cutoff: 500, resonance: 12, filterEnv: 3, filterDecay: 0.22, attack: 0.002, decay: 0.18, sustain: 0.6, release: 0.06 }),
    fx: { drive: 0.3 },
  },
  {
    id: 'pluck-bass',
    name: 'Techno Pluck Bass',
    category: 'Bass',
    hint: 'Knackiger Zupf-Bass für Offbeat-Linien',
    note: BASS,
    synth: synth({ wave: 'square', oscB: { wave: 'sawtooth', octave: 0, detune: 6, level: 0.6 }, sub: 0.4, cutoff: 600, resonance: 3, filterEnv: 3, filterDecay: 0.12, attack: 0.002, decay: 0.15, sustain: 0.25, release: 0.08 }),
    fx: { drive: 0.2 },
  },

  // ---------------- Lead ----------------
  {
    id: 'supersaw',
    name: 'Supersaw Lead',
    category: 'Lead',
    hint: 'Der Trance-Klassiker: sieben verstimmte Saws, breit und hell',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.15, unison: 7, spread: 38, cutoff: 7000, resonance: 1.2, attack: 0.005, decay: 0.3, sustain: 0.8, release: 0.35 }),
    fx: { reverb: 0.25, delay: 0.2 },
  },
  {
    id: 'trance-pluck',
    name: 'Trance Pluck',
    category: 'Lead',
    hint: 'Kurze, helle Melodie-Töne mit Echo',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: 1, detune: 4, level: 0.35 }, unison: 5, spread: 22, cutoff: 1800, resonance: 2.5, filterEnv: 3, filterDecay: 0.22, attack: 0.002, decay: 0.22, sustain: 0.15, release: 0.25 }),
    fx: { delay: 0.35, reverb: 0.2 },
  },
  {
    id: 'screech',
    name: 'Screech Lead',
    category: 'Lead',
    hint: 'Schneidender Hard-Techno-Lead mit Resonanz und Drive',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.5, glide: 0.05, oscB: { wave: 'sawtooth', octave: 1, detune: 7, level: 0.6 }, unison: 3, spread: 18, cutoff: 3200, resonance: 9, filterEnv: 1.2, filterDecay: 0.3, lfoRate: 8, lfoDepth: 0.25, attack: 0.003, decay: 0.2, sustain: 0.8, release: 0.15 }),
    fx: { drive: 0.5, delay: 0.2 },
  },
  {
    id: 'hoover',
    name: 'Rave Hoover',
    category: 'Lead',
    hint: 'Breiter, schwebender Rave-Sound',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.2, glide: 0.06, oscB: { wave: 'square', octave: -1, detune: -20, level: 0.8 }, unison: 7, spread: 80, cutoff: 2400, resonance: 3, filterEnv: 1.5, filterDecay: 0.5, lfoRate: 1, lfoDepth: 0.3, attack: 0.02, decay: 0.3, sustain: 0.85, release: 0.3 }),
    fx: { reverb: 0.2, drive: 0.25 },
  },
  {
    id: 'square-lead',
    name: 'Square Lead',
    category: 'Lead',
    hint: 'Klarer Rechteck-Lead mit Oktav-Sinus',
    note: MID,
    synth: synth({ wave: 'square', oscB: { wave: 'sine', octave: 1, detune: 0, level: 0.25 }, cutoff: 3500, resonance: 2, attack: 0.003, decay: 0.15, sustain: 0.9, release: 0.2 }),
    fx: { delay: 0.15 },
  },

  // ---------------- Pad ----------------
  {
    id: 'warm-pad',
    name: 'Warm Pad',
    category: 'Pad',
    hint: 'Weiche Fläche, langsam einblendend',
    note: MID,
    synth: synth({ wave: 'triangle', oscB: { wave: 'sawtooth', octave: 0, detune: 6, level: 0.4 }, unison: 3, spread: 16, cutoff: 1800, resonance: 0.8, attack: 0.6, decay: 0.5, sustain: 0.85, release: 1.2 }),
    fx: { reverb: 0.45 },
  },
  {
    id: 'dark-pad',
    name: 'Dark Pad',
    category: 'Pad',
    hint: 'Düstere Fläche, die langsam atmet',
    note: 48,
    synth: synth({ wave: 'sawtooth', unison: 5, spread: 30, sub: 0.3, cutoff: 700, resonance: 1.5, lfoRate: 0.25, lfoDepth: 0.5, attack: 1, decay: 0.5, sustain: 1, release: 1.8 }),
    fx: { reverb: 0.5 },
  },
  {
    id: 'trance-pad',
    name: 'Trance Pad',
    category: 'Pad',
    hint: 'Weiche Supersaw-Fläche, pumpt mit der Kick',
    note: MID,
    synth: synth({ wave: 'sawtooth', unison: 7, spread: 30, cutoff: 2800, resonance: 1, attack: 0.35, decay: 0.4, sustain: 0.9, release: 1 }),
    fx: { reverb: 0.4, pump: 0.5 },
  },

  // ---------------- Pluck & Stab ----------------
  {
    id: 'arp-pluck',
    name: 'Arp Pluck',
    category: 'Pluck & Stab',
    hint: 'Kurzer Zupf-Ton für Arpeggios',
    note: MID,
    synth: synth({ wave: 'sawtooth', unison: 2, spread: 10, cutoff: 1200, resonance: 3, filterEnv: 3, filterDecay: 0.14, attack: 0.002, decay: 0.14, sustain: 0, release: 0.1 }),
    fx: { delay: 0.35 },
  },
  {
    id: 'rave-stab',
    name: 'Rave Stab',
    category: 'Pluck & Stab',
    hint: 'Kurzer, breiter Akkord-Schlag',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: 0, detune: 12, level: 0.6 }, unison: 5, spread: 30, cutoff: 2600, resonance: 2, filterEnv: 1.5, filterDecay: 0.15, attack: 0.002, decay: 0.18, sustain: 0.15, release: 0.12 }),
    fx: { reverb: 0.2, delay: 0.15, drive: 0.2 },
  },
  {
    id: 'chord-stab',
    name: 'Trance Chord Stab',
    category: 'Pluck & Stab',
    hint: 'Weicher Akkord-Stab mit kurzem Filter-Öffnen',
    note: MID,
    synth: synth({ wave: 'sawtooth', unison: 3, spread: 14, cutoff: 1500, resonance: 1.5, filterEnv: 2, filterDecay: 0.25, attack: 0.003, decay: 0.3, sustain: 0.3, release: 0.25 }),
    fx: { reverb: 0.3 },
  },
  {
    id: 'bell',
    name: 'Glocke',
    category: 'Pluck & Stab',
    hint: 'Heller, ausklingender Ton',
    note: MID,
    synth: synth({ wave: 'sine', oscB: { wave: 'triangle', octave: 2, detune: 0, level: 0.35 }, cutoff: 9000, resonance: 0.7, attack: 0.002, decay: 0.6, sustain: 0, release: 0.6 }),
    fx: { reverb: 0.35 },
  },

  // ---------------- Drums (synthesized, on C3) ----------------
  { id: 'kick-hard', name: 'Kick Hart', category: 'Drums', hint: 'Kurze, harte Kick', note: MID, synth: synth({ ...KICK_PRESET, decay: 0.32 }), fx: { drive: 0.45 } },
  { id: 'kick-rumble', name: 'Kick Rumble', category: 'Drums', hint: 'Lange Kick mit tiefem Ausklang', note: MID, synth: synth({ ...KICK_PRESET, decay: 0.7 }), fx: { drive: 0.3 } },
  { id: 'hat-closed', name: 'Hat zu', category: 'Drums', hint: 'Geschlossene Hi-Hat', note: MID, synth: synth({ ...NOISE_PRESET, cutoff: 8000, decay: 0.05 }) },
  { id: 'hat-open', name: 'Hat offen', category: 'Drums', hint: 'Offene Hi-Hat', note: MID, synth: synth({ ...NOISE_PRESET, cutoff: 6500, decay: 0.28, release: 0.1 }) },
  { id: 'kit-909', name: '909 Drum Machine', category: 'Drums', hint: 'Ganzes Kit auf Drum-Rack-Noten ab C1: Kick, Snare, Clap, Hats, Toms', note: 36, synth: synth({ ...KIT909_PRESET }), fx: { drive: 0.15 } },
  { id: 'clap', name: 'Clap / Snare', category: 'Drums', hint: 'Rauschiger Clap', note: MID, synth: synth({ ...NOISE_PRESET, cutoff: 1800, resonance: 1.2, decay: 0.17 }), fx: { reverb: 0.2 } },
  // ---------------- Wavetable sounds (Serum / Vital style: a table, its position and the mod matrix) ----------------
  {
    id: 'wt-screech',
    name: 'Screech Table',
    category: 'Lead',
    hint: 'Gefalteter Sync-Saw, öffnet bei jedem Anschlag: der Hard-Techno-Screech',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.6, glide: 0.05, tableA: 'screech', posA: 0.45, unison: 3, spread: 20, cutoff: 9000, resonance: 1.4, attack: 0.003, decay: 0.25, sustain: 0.7, release: 0.2, env2: { attack: 0.002, decay: 0.35, sustain: 0.2, release: 0.2 }, mods: [{ source: 'env2', target: 'posA', amount: 0.4 }, { source: 'lfo2', target: 'pitch', amount: 0.02 }], lfo2Rate: 8 }),
    fx: { drive: 0.3, delay: 0.15 },
  },
  {
    id: 'wt-vowel',
    name: 'Vowel Voice',
    category: 'Lead',
    hint: 'Ein Synth, der A-E-I-O-U „spricht", langsam wandernd',
    note: MID,
    synth: synth({ wave: 'sawtooth', tableA: 'vowel', posA: 0.15, unison: 2, spread: 10, cutoff: 12000, resonance: 0.8, attack: 0.02, decay: 0.3, sustain: 0.85, release: 0.4, lfoRate: 0.25, mods: [{ source: 'lfo1', target: 'posA', amount: 0.7 }] }),
    fx: { reverb: 0.25 },
  },
  {
    id: 'wt-morph-pad',
    name: 'Morph Pad',
    category: 'Pad',
    hint: 'Breites Pad, dessen Obertöne langsam auf- und zugehen, mit leichtem Panorama-Schweben',
    note: MID,
    synth: synth({ wave: 'sawtooth', tableA: 'harm', posA: 0.15, unison: 5, spread: 30, sub: 0.2, cutoff: 7000, resonance: 0.9, attack: 0.7, decay: 0.5, sustain: 0.9, release: 1.4, lfo2Rate: 0.25, lfoRate: 0.5, mods: [{ source: 'lfo2', target: 'posA', amount: 0.6 }, { source: 'lfo1', target: 'pan', amount: 0.3 }] }),
    fx: { reverb: 0.4 },
  },
  {
    id: 'wt-fold-bass',
    name: 'Fold Bass',
    category: 'Bass',
    hint: 'Sinus, der beim Anschlag gefaltet wird und sich beruhigt: knurrender Bass',
    note: BASS,
    synth: synth({ wave: 'sine', tableA: 'fold', posA: 0.1, sub: 0.3, cutoff: 2600, resonance: 1.2, attack: 0.003, decay: 0.2, sustain: 0.85, release: 0.15, env2: { attack: 0.002, decay: 0.18, sustain: 0.1, release: 0.15 }, mods: [{ source: 'env2', target: 'posA', amount: 0.5 }] }),
    fx: { drive: 0.2 },
  },
  {
    id: 'wt-acid',
    name: 'Acid Table',
    category: 'Bass',
    hint: 'Wavetable mit wanderndem Resonanz-Peak und Filter-Hüllkurve: 303-Verwandter',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.15, glide: 0.07, tableA: 'acid', posA: 0.35, cutoff: 1400, resonance: 7, filter24: true, filterEnv: 2.5, filterDecay: 0.16, attack: 0.002, decay: 0.2, sustain: 0.6, release: 0.08, env2: { attack: 0.002, decay: 0.25, sustain: 0.3, release: 0.1 }, mods: [{ source: 'env2', target: 'posA', amount: 0.4 }] }),
    fx: { drive: 0.35 },
  },
  {
    id: 'wt-fm-bell',
    name: 'FM Bell',
    category: 'Pluck & Stab',
    hint: 'Glockiger FM-Anschlag, der zu einem weichen Ton ausklingt',
    note: MID,
    synth: synth({ wave: 'sine', tableA: 'fm', posA: 0.6, cutoff: 12000, resonance: 0.7, attack: 0.002, decay: 0.7, sustain: 0, release: 0.5, env2: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.3 }, mods: [{ source: 'env2', target: 'posA', amount: -0.55 }] }),
    fx: { reverb: 0.3, delay: 0.2 },
  },

  // ---------------- 40 more: Reese, Hoover, Screech, Trance Leads, Stabs, Plucks, Bass and Pads ----------------
  {
    id: 'reese-dark',
    name: 'Dark Reese',
    category: 'Bass',
    hint: 'Tiefer, düsterer Reese, der langsam atmet',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.15, oscB: { wave: 'sawtooth', octave: 0, detune: 10, level: 1 }, unison: 2, spread: 6, sub: 0.5, cutoff: 420, resonance: 3, lfoRate: 0.25, lfoDepth: 0.4, attack: 0.01, decay: 0.2, sustain: 0.95, release: 0.3 }),
    fx: { drive: 0.2 },
  },
  {
    id: 'reese-wide',
    name: 'Wide Reese',
    category: 'Bass',
    hint: 'Breiter Reese mit fünf Stimmen und tiefer zweiter Säge',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.2, oscB: { wave: 'sawtooth', octave: -1, detune: -12, level: 0.9 }, unison: 5, spread: 30, sub: 0.3, cutoff: 900, resonance: 2, lfoRate: 0.5, lfoDepth: 0.3, attack: 0.01, decay: 0.2, sustain: 0.9, release: 0.25 }),
    fx: { drive: 0.25, reverb: 0.1 },
  },
  {
    id: 'reese-growl',
    name: 'Growl Reese',
    category: 'Bass',
    hint: 'Gefaltete Wavetable, die im Takt knurrt',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.3, tableA: 'fold', posA: 0.25, oscB: { wave: 'sawtooth', octave: 0, detune: 14, level: 0.8 }, unison: 2, spread: 8, sub: 0.4, cutoff: 1400, resonance: 2.5, lfoRate: 2, mods: [{ source: 'lfo1', target: 'posA', amount: 0.45 }], attack: 0.005, decay: 0.2, sustain: 0.9, release: 0.2 }),
    fx: { drive: 0.4 },
  },
  {
    id: 'reese-neuro',
    name: 'Neuro Reese',
    category: 'Bass',
    hint: 'Aggressiver Neuro-Bass: 24-dB-Filter, Resonanz und schneller Wobble',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.3, oscB: { wave: 'square', octave: 0, detune: 18, level: 0.8 }, unison: 3, spread: 14, sub: 0.3, cutoff: 700, resonance: 6, filter24: true, lfo2Rate: 4, mods: [{ source: 'lfo2', target: 'cutoff', amount: 0.35 }], attack: 0.004, decay: 0.2, sustain: 0.9, release: 0.15 }),
    fx: { drive: 0.55 },
  },
  {
    id: 'reese-sub',
    name: 'Sub Reese',
    category: 'Bass',
    hint: 'Reese mit viel Sub: tief genug für den Club',
    note: BASS,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'sawtooth', octave: 0, detune: 8, level: 0.7 }, unison: 2, spread: 4, sub: 0.85, cutoff: 300, resonance: 1.5, attack: 0.008, decay: 0.2, sustain: 1, release: 0.2 }),
    fx: { drive: 0.12 },
  },
  {
    id: 'reese-rave',
    name: 'Rave Reese',
    category: 'Bass',
    hint: 'Sieben Stimmen, schwebend, mit Hall: der Rave-Reese',
    note: BASS,
    synth: synth({ wave: 'sawtooth', grit: 0.25, oscB: { wave: 'square', octave: -1, detune: 6, level: 0.8 }, unison: 7, spread: 40, sub: 0.3, cutoff: 1000, resonance: 2, lfoRate: 1, lfoDepth: 0.35, attack: 0.02, decay: 0.3, sustain: 0.9, release: 0.35 }),
    fx: { drive: 0.2, reverb: 0.2 },
  },

  {
    id: 'hoover-classic',
    name: 'Classic Hoover',
    category: 'Lead',
    hint: 'Der Rave-Hoover: breit, mit Tonhöhen-Kippen am Anfang jeder Note',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.2, glide: 0.06, oscB: { wave: 'square', octave: -1, detune: -25, level: 0.8 }, unison: 7, spread: 90, cutoff: 3000, resonance: 2.5, attack: 0.01, decay: 0.3, sustain: 0.85, release: 0.25, env2: { attack: 0.002, decay: 0.25, sustain: 0, release: 0.2 }, mods: [{ source: 'env2', target: 'pitch', amount: 0.3 }] }),
    fx: { drive: 0.3, reverb: 0.15 },
  },
  {
    id: 'hoover-mentasm',
    name: 'Mentasm',
    category: 'Lead',
    hint: 'Hard-Sync-Hoover à la Mentasm, öffnet bei jedem Anschlag',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.25, tableA: 'sync', posA: 0.35, unison: 5, spread: 50, cutoff: 6000, resonance: 2, attack: 0.004, decay: 0.3, sustain: 0.8, release: 0.2, env2: { attack: 0.002, decay: 0.3, sustain: 0.2, release: 0.2 }, mods: [{ source: 'env2', target: 'posA', amount: 0.45 }, { source: 'env2', target: 'pitch', amount: 0.15 }] }),
    fx: { drive: 0.35, delay: 0.15 },
  },
  {
    id: 'hoover-gabber',
    name: 'Gabber Hoover',
    category: 'Lead',
    hint: 'Extrem breit und verzerrt, mit Oktave darüber',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.3, oscB: { wave: 'sawtooth', octave: 1, detune: 20, level: 0.6 }, unison: 7, spread: 120, cutoff: 4500, resonance: 3, lfoRate: 4, mods: [{ source: 'lfo1', target: 'pan', amount: 0.5 }], attack: 0.005, decay: 0.2, sustain: 0.9, release: 0.15 }),
    fx: { drive: 0.6 },
  },
  {
    id: 'hoover-soft',
    name: 'Soft Hoover',
    category: 'Lead',
    hint: 'Weicher, hallender Hoover für Breaks',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.1, glide: 0.06, oscB: { wave: 'triangle', octave: -1, detune: -15, level: 0.9 }, unison: 5, spread: 60, cutoff: 1800, resonance: 1.5, attack: 0.05, decay: 0.4, sustain: 0.85, release: 0.6, env2: { attack: 0.002, decay: 0.4, sustain: 0, release: 0.3 }, mods: [{ source: 'env2', target: 'pitch', amount: 0.2 }] }),
    fx: { reverb: 0.4 },
  },

  {
    id: 'screech-sync',
    name: 'Sync Screech',
    category: 'Lead',
    hint: 'Hard-Sync-Screech: schneidend, öffnet bei jedem Anschlag',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.55, glide: 0.05, tableA: 'sync', posA: 0.55, unison: 2, spread: 12, cutoff: 8000, resonance: 5, attack: 0.003, decay: 0.2, sustain: 0.8, release: 0.15, env2: { attack: 0.002, decay: 0.2, sustain: 0.3, release: 0.15 }, mods: [{ source: 'env2', target: 'posA', amount: 0.35 }] }),
    fx: { drive: 0.5, delay: 0.2 },
  },
  {
    id: 'screech-fold',
    name: 'Fold Screech',
    category: 'Lead',
    hint: 'Gefalteter Screech, der im Achtel-Raster wandert',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.5, tableA: 'screech', posA: 0.4, unison: 3, spread: 16, cutoff: 10000, resonance: 2, lfo2Rate: 8, mods: [{ source: 'lfo2', target: 'posA', amount: 0.3 }], attack: 0.003, decay: 0.2, sustain: 0.85, release: 0.15 }),
    fx: { drive: 0.45, delay: 0.2 },
  },
  {
    id: 'screech-acid',
    name: 'Acid Screech',
    category: 'Lead',
    hint: 'Resonanter 24-dB-Filter mit Hüllkurve: kreischt wie eine 303 im Lead-Register',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.2, glide: 0.07, cutoff: 2500, resonance: 14, filter24: true, filterEnv: 2.5, filterDecay: 0.2, attack: 0.002, decay: 0.2, sustain: 0.7, release: 0.1 }),
    fx: { drive: 0.6, delay: 0.15 },
  },
  {
    id: 'screech-dirty',
    name: 'Dirty Screech',
    category: 'Lead',
    hint: 'Verzerrter Lead mit Filter-LFO im Achtel-Raster',
    note: MID,
    synth: synth({ wave: 'square', grit: 0.6, oscB: { wave: 'sawtooth', octave: 0, detune: 9, level: 0.8 }, unison: 3, spread: 20, cutoff: 5000, resonance: 8, lfoRate: 8, lfoDepth: 0.35, attack: 0.003, decay: 0.2, sustain: 0.85, release: 0.12 }),
    fx: { drive: 0.8 },
  },
  {
    id: 'screech-high',
    name: 'High Screech',
    category: 'Lead',
    hint: 'Hoher, spitzer Screech mit Oktave und Echo',
    note: 72,
    synth: synth({ wave: 'sawtooth', grit: 0.5, tableA: 'screech', posA: 0.85, oscB: { wave: 'sawtooth', octave: 1, detune: 6, level: 0.5 }, unison: 2, spread: 10, cutoff: 12000, resonance: 3, attack: 0.003, decay: 0.2, sustain: 0.8, release: 0.15 }),
    fx: { drive: 0.4, delay: 0.3 },
  },

  {
    id: 'tl-classic',
    name: 'Classic Trance Lead',
    category: 'Lead',
    hint: 'Sieben Säge, offener Filter, Echo und Hall: der Standard',
    note: MID,
    synth: synth({ wave: 'sawtooth', unison: 7, spread: 28, cutoff: 5500, resonance: 1.2, filterEnv: 0.5, filterDecay: 0.3, attack: 0.005, decay: 0.3, sustain: 0.85, release: 0.3 }),
    fx: { delay: 0.3, reverb: 0.25 },
  },
  {
    id: 'tl-uplift',
    name: 'Uplifting Lead',
    category: 'Lead',
    hint: 'Strahlend, mit einer Oktave darüber für den Break-Höhepunkt',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: 1, detune: 5, level: 0.3 }, unison: 7, spread: 34, cutoff: 7000, resonance: 1, attack: 0.01, decay: 0.3, sustain: 0.9, release: 0.4 }),
    fx: { reverb: 0.35, delay: 0.25 },
  },
  {
    id: 'tl-pluck-lead',
    name: 'Pluck Lead',
    category: 'Lead',
    hint: 'Kurzer Lead mit schnellem Filter-Zupfen',
    note: MID,
    synth: synth({ wave: 'sawtooth', unison: 5, spread: 20, cutoff: 1500, resonance: 2, filterEnv: 3.5, filterDecay: 0.18, attack: 0.002, decay: 0.25, sustain: 0.3, release: 0.25 }),
    fx: { delay: 0.3, reverb: 0.2 },
  },
  {
    id: 'tl-hard',
    name: 'Hard Trance Lead',
    category: 'Lead',
    hint: 'Härter Lead mit Drive, fünf Stimmen',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.2, oscB: { wave: 'square', octave: 0, detune: 7, level: 0.5 }, unison: 5, spread: 22, cutoff: 3500, resonance: 3, attack: 0.003, decay: 0.2, sustain: 0.85, release: 0.15 }),
    fx: { drive: 0.4, delay: 0.2 },
  },
  {
    id: 'tl-soft',
    name: 'Soft Trance Lead',
    category: 'Lead',
    hint: 'Sanfter Lead mit langsamem Einsatz',
    note: MID,
    synth: synth({ wave: 'triangle', oscB: { wave: 'sawtooth', octave: 0, detune: 6, level: 0.5 }, unison: 3, spread: 14, cutoff: 3000, resonance: 1, attack: 0.05, decay: 0.4, sustain: 0.85, release: 0.5 }),
    fx: { reverb: 0.4, delay: 0.2 },
  },
  {
    id: 'tl-vowel',
    name: 'Voice Lead',
    category: 'Lead',
    hint: 'Lead mit Vokal-Wavetable: singt A bis U',
    note: MID,
    synth: synth({ wave: 'sawtooth', tableA: 'vowel', posA: 0.4, unison: 3, spread: 14, cutoff: 9000, resonance: 0.8, lfoRate: 0.5, mods: [{ source: 'lfo1', target: 'posA', amount: 0.4 }], attack: 0.02, decay: 0.3, sustain: 0.9, release: 0.3 }),
    fx: { reverb: 0.3, delay: 0.2 },
  },

  {
    id: 'stab-hoover',
    name: 'Hoover Stab',
    category: 'Pluck & Stab',
    hint: 'Kurzer, breiter Hoover-Schlag',
    note: MID,
    synth: synth({ wave: 'sawtooth', grit: 0.2, oscB: { wave: 'square', octave: -1, detune: -20, level: 0.7 }, unison: 5, spread: 70, cutoff: 3000, resonance: 2, filterEnv: 1, filterDecay: 0.15, attack: 0.002, decay: 0.2, sustain: 0.05, release: 0.12, env2: { attack: 0.002, decay: 0.12, sustain: 0, release: 0.1 }, mods: [{ source: 'env2', target: 'pitch', amount: 0.2 }] }),
    fx: { drive: 0.3, reverb: 0.15 },
  },
  {
    id: 'stab-minor',
    name: 'Minor Stab',
    category: 'Pluck & Stab',
    hint: 'Weicher Moll-Akkord mit kurzem Filter-Öffnen',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: 0, detune: 8, level: 0.5 }, unison: 3, spread: 12, cutoff: 1300, resonance: 2, filterEnv: 2, filterDecay: 0.2, attack: 0.003, decay: 0.25, sustain: 0.2, release: 0.2 }),
    fx: { reverb: 0.3 },
  },
  {
    id: 'stab-hard',
    name: 'Hard Stab',
    category: 'Pluck & Stab',
    hint: 'Kurz, hart, verzerrt: für Offbeat-Schläge',
    note: MID,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'sawtooth', octave: 0, detune: 12, level: 0.6 }, unison: 3, spread: 16, cutoff: 3500, resonance: 3, filterEnv: 1.5, filterDecay: 0.1, attack: 0.001, decay: 0.12, sustain: 0, release: 0.06 }),
    fx: { drive: 0.5, reverb: 0.1 },
  },
  {
    id: 'stab-fm',
    name: 'FM Stab',
    category: 'Pluck & Stab',
    hint: 'Metallischer FM-Schlag, der sich schnell beruhigt',
    note: MID,
    synth: synth({ wave: 'sine', tableA: 'fm', posA: 0.6, cutoff: 10000, resonance: 0.8, attack: 0.002, decay: 0.2, sustain: 0.1, release: 0.15, env2: { attack: 0.002, decay: 0.18, sustain: 0, release: 0.1 }, mods: [{ source: 'env2', target: 'posA', amount: -0.45 }] }),
    fx: { reverb: 0.2, delay: 0.15 },
  },
  {
    id: 'stab-organ',
    name: 'Organ Stab',
    category: 'Pluck & Stab',
    hint: 'Orgel-Schlag wie im House',
    note: MID,
    synth: synth({ wave: 'square', oscB: { wave: 'sine', octave: 1, detune: 0, level: 0.6 }, unison: 2, spread: 6, cutoff: 2800, resonance: 1, attack: 0.003, decay: 0.15, sustain: 0.35, release: 0.12 }),
    fx: { reverb: 0.2 },
  },
  {
    id: 'stab-detune',
    name: 'Detuned Stab',
    category: 'Pluck & Stab',
    hint: 'Sieben verstimmte Säge: ein breiter, trancig-wuchtiger Akkord',
    note: MID,
    synth: synth({ wave: 'sawtooth', unison: 7, spread: 60, cutoff: 3200, resonance: 1.5, filterEnv: 1, filterDecay: 0.2, attack: 0.002, decay: 0.22, sustain: 0.1, release: 0.18 }),
    fx: { reverb: 0.25, delay: 0.15 },
  },

  {
    id: 'pluck-sine',
    name: 'Sine Pluck',
    category: 'Pluck & Stab',
    hint: 'Runder Sinus-Zupfton mit Oktave',
    note: MID,
    synth: synth({ wave: 'sine', oscB: { wave: 'triangle', octave: 1, detune: 0, level: 0.3 }, cutoff: 6000, resonance: 0.7, attack: 0.002, decay: 0.3, sustain: 0, release: 0.2 }),
    fx: { reverb: 0.2, delay: 0.25 },
  },
  {
    id: 'pluck-saw',
    name: 'Saw Pluck',
    category: 'Pluck & Stab',
    hint: 'Knackiger Säge-Zupfton mit schnellem Filter',
    note: MID,
    synth: synth({ wave: 'sawtooth', unison: 3, spread: 12, cutoff: 900, resonance: 3, filterEnv: 4, filterDecay: 0.12, attack: 0.001, decay: 0.16, sustain: 0, release: 0.1 }),
    fx: { delay: 0.3 },
  },
  {
    id: 'pluck-square',
    name: 'Square Pluck',
    category: 'Pluck & Stab',
    hint: 'Hohler Chiptune-Zupfton',
    note: MID,
    synth: synth({ wave: 'square', cutoff: 2500, resonance: 1.5, filterEnv: 2, filterDecay: 0.12, attack: 0.001, decay: 0.14, sustain: 0, release: 0.08 }),
    fx: { delay: 0.2 },
  },
  {
    id: 'pluck-pizz',
    name: 'Pizzicato',
    category: 'Pluck & Stab',
    hint: 'Kurzer, trockener Streicher-Zupfton',
    note: MID,
    synth: synth({ wave: 'triangle', oscB: { wave: 'sawtooth', octave: 0, detune: 4, level: 0.3 }, cutoff: 3500, resonance: 1, filterEnv: 1.5, filterDecay: 0.08, attack: 0.001, decay: 0.1, sustain: 0, release: 0.06 }),
    fx: { reverb: 0.15 },
  },
  {
    id: 'pluck-kalimba',
    name: 'Kalimba',
    category: 'Pluck & Stab',
    hint: 'Weicher Daumenklavier-Ton aus FM',
    note: MID,
    synth: synth({ wave: 'sine', tableA: 'fm', posA: 0.25, cutoff: 9000, resonance: 0.7, attack: 0.001, decay: 0.5, sustain: 0, release: 0.4, env2: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.2 }, mods: [{ source: 'env2', target: 'posA', amount: 0.3 }] }),
    fx: { reverb: 0.3, delay: 0.2 },
  },
  {
    id: 'pluck-glass',
    name: 'Glass Pluck',
    category: 'Pluck & Stab',
    hint: 'Klarer, gläserner Zupfton mit zwei Oktaven darüber',
    note: MID,
    synth: synth({ wave: 'sine', oscB: { wave: 'sine', octave: 2, detune: 0, level: 0.4 }, cutoff: 12000, resonance: 0.7, attack: 0.001, decay: 0.45, sustain: 0, release: 0.5 }),
    fx: { reverb: 0.4, delay: 0.2 },
  },

  {
    id: 'bass-rumble-long',
    name: 'Long Rumble',
    category: 'Bass',
    hint: 'Lange, dunkle Rumble-Note, die in der Kick-Lücke atmet',
    note: BASS,
    synth: synth({ wave: 'sawtooth', unison: 3, spread: 14, sub: 0.7, cutoff: 260, resonance: 2, attack: 0.005, decay: 0.4, sustain: 0.7, release: 0.2 }),
    fx: { drive: 0.25, pump: 0.8, reverb: 0.1 },
  },
  {
    id: 'bass-wobble',
    name: 'Wobble Bass',
    category: 'Bass',
    hint: 'Filter-Wobble im Viertel-Raster',
    note: BASS,
    synth: synth({ wave: 'sawtooth', oscB: { wave: 'square', octave: 0, detune: 6, level: 0.6 }, sub: 0.4, cutoff: 900, resonance: 6, lfoRate: 2, lfoDepth: 0.7, attack: 0.005, decay: 0.2, sustain: 0.9, release: 0.15 }),
    fx: { drive: 0.35 },
  },
  {
    id: 'bass-fm',
    name: 'FM Bass',
    category: 'Bass',
    hint: 'Metallisch knurrender FM-Bass',
    note: BASS,
    synth: synth({ wave: 'sine', tableA: 'fm', posA: 0.35, sub: 0.3, cutoff: 3000, resonance: 1, attack: 0.003, decay: 0.2, sustain: 0.85, release: 0.12, env2: { attack: 0.002, decay: 0.25, sustain: 0.3, release: 0.1 }, mods: [{ source: 'env2', target: 'posA', amount: 0.35 }] }),
    fx: { drive: 0.25 },
  },
  {
    id: 'bass-808',
    name: 'Sub Boom',
    category: 'Bass',
    hint: 'Sinus-Boom mit kurzem Klick und langem Ausklang',
    note: 33,
    synth: synth({ wave: 'sine', oscB: { wave: 'triangle', octave: 1, detune: 0, level: 0.15 }, cutoff: 900, resonance: 0.7, filterEnv: 2, filterDecay: 0.05, attack: 0.002, decay: 0.8, sustain: 0.2, release: 0.4 }),
    fx: { drive: 0.2 },
  },

  {
    id: 'pad-glass',
    name: 'Glass Pad',
    category: 'Pad',
    hint: 'Kühle, helle Fläche aus Obertönen',
    note: MID,
    synth: synth({ wave: 'sine', tableA: 'harm', posA: 0.45, unison: 4, spread: 18, cutoff: 9000, resonance: 0.8, attack: 0.8, decay: 0.5, sustain: 0.9, release: 1.6, lfo2Rate: 0.25, mods: [{ source: 'lfo2', target: 'posA', amount: 0.3 }] }),
    fx: { reverb: 0.5 },
  },
  {
    id: 'pad-ocean',
    name: 'Ocean Pad',
    category: 'Pad',
    hint: 'Rauschende Fläche, die wie Wellen kommt und geht',
    note: 48,
    synth: synth({ wave: 'sawtooth', unison: 6, spread: 36, noise: 0.15, cutoff: 1500, resonance: 1.2, lfoRate: 0.25, lfoDepth: 0.5, attack: 1.2, decay: 0.5, sustain: 1, release: 2 }),
    fx: { reverb: 0.55 },
  },
  {
    id: 'pad-choir',
    name: 'Choir Pad',
    category: 'Pad',
    hint: 'Chor-Fläche aus der Vokal-Wavetable',
    note: MID,
    synth: synth({ wave: 'sawtooth', tableA: 'vowel', posA: 0.55, unison: 5, spread: 22, cutoff: 8000, resonance: 0.8, attack: 0.9, decay: 0.5, sustain: 0.9, release: 1.5, lfo2Rate: 0.25, mods: [{ source: 'lfo2', target: 'posA', amount: 0.25 }] }),
    fx: { reverb: 0.5 },
  },

];

/**
 * Level trims in dB for the presets older than the Hard Techno set: they came out 6..9 dB quieter (peaks 0.11..0.35 against ~0.45..0.55) and sounded
 * weak next to them. Measured by offline renders through the real engine (a held note plus a short phrase, 150 BPM): the trim is the smaller of
 * "peak to 0.45" and "RMS to -21 dBFS" (so sustained subs are not pushed), 0..9 dB. Applied to the Level (`synth.gainDb`), so it is visible on the knob.
 */
const LEVEL_TRIM: Record<string, number> = { 'reese': 5, 'reese-hard': 5.5, 'rumble-saw': 9, 'sub': 1, 'acid': 8, 'pluck-bass': 6.5, 'supersaw': 4, 'trance-pluck': 7.5, 'screech': 5.5, 'hoover': 4, 'square-lead': 1.5, 'warm-pad': 5.5, 'dark-pad': 3, 'trance-pad': 3.5, 'arp-pluck': 6.5, 'rave-stab': 2.5, 'chord-stab': 5.5, 'bell': 9, 'wt-screech': 8, 'wt-vowel': 7, 'wt-morph-pad': 2, 'wt-fold-bass': 6.5, 'wt-acid': 6.5, 'wt-fm-bell': 9, 'reese-dark': 5, 'reese-wide': 5, 'reese-growl': 5.5, 'reese-neuro': 2.5, 'reese-sub': 3.5, 'reese-rave': 2, 'hoover-classic': 4.5, 'hoover-mentasm': 8.5, 'hoover-gabber': 2.5, 'hoover-soft': 3, 'screech-sync': 7, 'screech-fold': 5.5, 'screech-acid': 2.5, 'screech-high': 3.5, 'tl-classic': 3.5, 'tl-uplift': 1, 'tl-pluck-lead': 4.5, 'tl-hard': 3.5, 'tl-soft': 5, 'tl-vowel': 6.5, 'stab-hoover': 6, 'stab-minor': 3, 'stab-hard': 8, 'stab-fm': 9, 'stab-organ': 5.5, 'stab-detune': 3, 'pluck-sine': 9, 'pluck-saw': 5.5, 'pluck-square': 9, 'pluck-pizz': 9, 'pluck-kalimba': 9, 'pluck-glass': 9, 'bass-rumble-long': 9, 'bass-wobble': 6.5, 'bass-fm': 7.5, 'bass-808': 9, 'pad-glass': 4.5, 'pad-ocean': 3, 'pad-choir': 5 };

/**
 * Stereo unison for the older leads, pads and stabs (they were mono: correlation 1.0, the Hard Techno set 0.2..0.8). Only sounds with
 * unison copies get it, and never the bass category: a club low end stays mono.
 */
const STEREO_WIDTH: Partial<Record<PresetCategory, number>> = { Lead: 0.5, Pad: 0.8, 'Pluck & Stab': 0.45 };

/**
 * Density and space like a Serum patch through OTT and a clipper (Karl: "boring, cheap presets, nothing exciting like Serum 2").
 * Measured on a held note through the real engine: the Hard Techno leads, screeches and reeses had a crest factor (peak over RMS) of
 * 13-15 dB, peaky and thin; finished leads sit near 6-9 dB. The app's compressor does not get there (it lets the attack through and
 * raised the crest to 17-20 dB), a soft clip at the very end of the chain does: drive 18 dB brought the leads to 8.5-9.3 dB and the
 * reese to 6.4 dB. So every one of these sounds ends in that clipper (its output set for about 2 dB more level than before), and the
 * leads and screeches get a slow chorus and a ping-pong echo on the dotted 8th in front of their reverb. Reeses stay narrow (no
 * chorus or echo: the low end stays mono).
 */
const EXCITE: Record<string, 'lead' | 'reese'> = {
  'ht-screech': 'lead', 'ht-screech-siren': 'lead', 'ht-screech-metal': 'lead', 'ht-screech-vox': 'lead',
  'ht-rave-lead': 'lead', 'ht-hoover': 'lead', 'ht-lead-square': 'lead',
  'ht-reese': 'reese', 'ht-reese-dark': 'reese', 'ht-reese-hard': 'reese', 'ht-reese-wobble': 'reese',
};
export const DENSE_CLIP = { type: 'sat' as const, params: { mode: 0, drive: 18, tone: 18000, out: -11 } };
const WIDE: NonNullable<SoundPreset['devices']> = [
  { type: 'chorus', params: { rate: 0.35, depth: 0.35, delay: 12, feedback: 0, mix: 0.25 } },
  { type: 'echo', params: { sync: 1, division: 2, feedback: 0.3, hp: 350, lp: 6500, pingpong: 1, mix: 0.14 } },
];
/** A sound brings at most this many devices, so the user's own still fit the chain. */
export const MAX_PRESET_DEVICES = 7;

export function excited(p: SoundPreset): SoundPreset {
  const kind = EXCITE[p.id];
  if (!kind) return p;
  const devices = [...(p.devices ?? [])];
  if (kind === 'lead') {
    const rev = devices.findIndex((d) => d.type === 'reverb');
    // A chain that is already long keeps only the echo (the user's own devices must still fit).
    const wide = devices.length + WIDE.length + 1 <= MAX_PRESET_DEVICES ? WIDE : WIDE.filter((d) => d.type === 'echo');
    devices.splice(rev < 0 ? devices.length : rev, 0, ...wide);
  }
  devices.push(DENSE_CLIP);
  return devices.length <= MAX_PRESET_DEVICES ? { ...p, devices } : p;
}

function polished(p: SoundPreset): SoundPreset {
  p = excited(p);
  let synth = p.synth;
  if (LEVEL_TRIM[p.id]) synth = { ...synth, gainDb: Math.round(((synth.gainDb ?? 0) + LEVEL_TRIM[p.id]) * 2) / 2 };
  const width = STEREO_WIDTH[p.category];
  if (width && synth.width === undefined && (synth.unison ?? 1) > 1) synth = { ...synth, width };
  return synth === p.synth ? p : { ...p, synth };
}

export const PRESETS: SoundPreset[] = RAW_PRESETS.map(polished);

export const presetById = (id: string | undefined): SoundPreset | undefined => PRESETS.find((p) => p.id === id);

/**
 * The track with a new instrument and its sound effects (drive, reverb, delay, pump), so nothing of the
 * previous sound lingers; the DJ filter and pan are kept.
 */
export function applyInstrument(track: Track, synth: SynthSettings, fx: SoundPreset['fx'] = {}, devices: PresetDevice[] = []): Track {
  const next: TrackFx = { ...track.fx, drive: fx.drive ?? 0, reverb: fx.reverb ?? 0, delay: fx.delay ?? 0, pump: fx.pump ?? 0 };
  const clean = Object.values(next).every((v) => !v);
  return { ...track, synth, fx: clean ? undefined : next, devices: withPresetDevices(track.devices, devices) };
}

/**
 * The device chain after a new sound: the previous sound's effects go, the new ones come in front of the user's own devices (as many as
 * fit next to them: the user's devices are never pushed out). The Techno-Vocal-FX chain stays; it belongs to that toggle, not to the sound.
 */
export function withPresetDevices(current: Device[] | undefined, devices: PresetDevice[]): Device[] | undefined {
  const kept = devicesKeptOnSoundChange(current);
  const added: Device[] = devices.slice(0, Math.max(0, MAX_DEVICES - kept.length)).map((d) => ({ id: uid(), type: d.type, on: true, params: { ...d.params }, preset: true }));
  const out = [...added, ...kept];
  return out.length || current ? out : undefined;
}

/**
 * A sample dropped on a track's instrument (Ableton: a sample dropped on Simpler): a sampler keeps its settings and only takes
 * the new sample; any other instrument is replaced by a fresh sampler playing it.
 */
export function withSamplerSample(track: Track, sampleId: string): Track {
  // A slicer's slices belong to its sample: a new sample makes it a plain sampler again.
  if (track.synth?.wave === 'sample') return { ...track, synth: { ...track.synth, sampleId, slices: undefined, sliceBpm: undefined } };
  return applyInstrument(track, { ...DEFAULT_SYNTH, ...SAMPLER_PRESET, sampleId } as SynthSettings);
}

/** The instruments a MIDI track can load: the synth, the sampler (its own panel), and three drum instruments. */
export type InstrumentKind = 'synth' | 'sample' | 'kick' | 'noise' | 'kit' | 'kickbuilder';
export const INSTRUMENT_KINDS: { kind: InstrumentKind; title: string; sub: string }[] = [
  { kind: 'synth', title: 'Synth', sub: 'Oszillatoren' },
  { kind: 'sample', title: 'Sampler', sub: 'Dein Sample' },
  { kind: 'kick', title: 'Kick', sub: 'Synthetisch' },
  { kind: 'noise', title: 'Noise', sub: 'Hat · Snare' },
  { kind: 'kit', title: '909', sub: 'Drum-Kit' },
  { kind: 'kickbuilder', title: 'Kick Builder', sub: 'Attack · Body · Rumble' },
];
export const instrumentKind = (wave: SynthSettings['wave']): InstrumentKind => (wave === 'sample' ? 'sample' : wave === 'kick' ? 'kick' : wave === 'noise' ? 'noise' : wave === 'kit909' ? 'kit' : wave === 'kickbuilder' ? 'kickbuilder' : 'synth');

/**
 * "Load an instrument": replaces the whole instrument and the track's sound effects, like dropping a device on a track
 * (the DJ filter and pan stay). The sampler takes the track's earlier sample, else `firstSampleId`. Unchanged for the kind it already is.
 */
export function withInstrumentKind(track: Track, kind: InstrumentKind, firstSampleId?: string): Track {
  if (instrumentKind(track.synth?.wave ?? DEFAULT_SYNTH.wave) === kind && track.synth) return track;
  const sampleId = track.synth?.sampleId;
  const next: SynthSettings =
    kind === 'synth' ? { ...DEFAULT_SYNTH, sampleId }
    : kind === 'sample' ? ({ ...DEFAULT_SYNTH, ...SAMPLER_PRESET, sampleId: sampleId ?? firstSampleId } as SynthSettings)
    : kind === 'kick' ? ({ ...DEFAULT_SYNTH, ...KICK_PRESET, sampleId } as SynthSettings)
    : kind === 'kickbuilder' ? ({ ...DEFAULT_SYNTH, ...KICKBUILDER_PRESET, sampleId } as SynthSettings)
    : kind === 'kit' ? ({ ...DEFAULT_SYNTH, ...KIT909_PRESET, sampleId } as SynthSettings)
    : ({ ...DEFAULT_SYNTH, ...NOISE_PRESET, sampleId } as SynthSettings);
  return applyInstrument(track, next);
}

export const applyPreset = (track: Track, preset: SoundPreset): Track => applyInstrument(track, { ...preset.synth, preset: preset.id }, preset.fx, preset.devices);

/** Which preset suits a generator style best (so the UI can offer to load it). */
export const SUGGESTED_PRESET: Record<string, string> = {
  rumble: 'rumble-saw',
  offbeat: 'pluck-bass',
  reese: 'reese',
  acid: 'acid',
  arp: 'arp-pluck',
  prog: 'trance-pluck',
  trance: 'supersaw',
  hypnotic: 'screech',
  pad: 'warm-pad',
  stabs: 'rave-stab',
  rave: 'rave-stab',
  hook: 'ht-rave-lead',
  rollarp: 'arp-pluck',
  screech: 'ht-screech',
  schranz: 'ht-rave-stab',
  rework: 'supersaw',
  kick: 'kick-hard',
  hat: 'hat-open',
  clap: 'clap',
  hats16: 'hat-closed',
  'kit-techno': 'kit-909',
  'kit-rolling': 'kit-909',
  'kit-minimal': 'kit-909',
  'kit-schranz': 'kit-909',
  'kit-baile': 'kit-909',
};
