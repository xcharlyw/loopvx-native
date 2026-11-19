import type { ArrangeStyles } from './arranger';

// The genre choice of "Track bauen": which sounds the library is searched for, which synth sound and melody style the tune gets, and
// and the tempo range the builder works in (150..160 BPM, nothing else). Pure, so it is tested.

export type BuildGenre = 'hard-techno' | 'schranz' | 'techno' | 'melodic-techno' | 'trance' | 'tech-house';

export interface GenreProfile {
  label: string;
  /** Words matched against sample names and folders when the kit is chosen (names like "Raveyard" or "Melodic" count for the genre). */
  words: string[];
  /** Keep other genres out of the kit (a hardtekk or house loop in a techno tune). */
  techno: boolean;
  /** Synth preset (one of BUILD_SOUNDS) and the melody generator it plays when the plan names none. */
  sound: string;
  lead: NonNullable<ArrangeStyles['lead']>;
  drums: NonNullable<ArrangeStyles['drums']>;
  /** For Gemini: what the genre sounds like. */
  prompt: string;
}

export const GENRES: Record<BuildGenre, GenreProfile> = {
  'hard-techno': {
    label: 'Hard Techno',
    words: ['rave', 'raveyard', 'industrial', 'gabber'],
    techno: true,
    sound: 'ht-rave-lead',
    lead: 'hook',
    drums: 'kit-techno',
    prompt: 'hard techno: distorted rolling kick, rave stabs and screeches, dark and aggressive',
  },
  schranz: {
    label: 'Schranz',
    words: ['schranz', 'raw', 'hardgroove', 'industrial', 'tok'],
    techno: true,
    sound: 'ht-rave-stab',
    lead: 'schranz',
    drums: 'kit-schranz',
    prompt:
      'schranz (2025/26 neo-schranz like the Best Schranz playlist): fast, saturated and relentless, a distorted kick with a tuned rumble on every beat, rolling "tok" percussion on the 16ths, a hammering one-bar riff, short dark vocal chops; the break plays a big rework-style anthem melody, then hits hard again',
  },
  techno: {
    label: 'Techno',
    words: ['peak', 'warehouse', 'driving', 'minimal'],
    techno: true,
    sound: 'ht-pluck',
    lead: 'hypnotic',
    drums: 'kit-techno',
    prompt: 'peak-time techno: driving kick, hypnotic repeating synth lines, long builds',
  },
  'melodic-techno': {
    label: 'Melodic Techno',
    words: ['melodic', 'progressive', 'emotional', 'deep'],
    techno: true,
    sound: 'supersaw',
    lead: 'prog',
    drums: 'kit-minimal',
    prompt: 'melodic techno: emotional chord progressions and arps, wide pads, a long atmospheric break',
  },
  trance: {
    label: 'Trance',
    words: ['trance', 'uplifting', 'euphoric'],
    techno: false,
    sound: 'tl-hard',
    lead: 'trance',
    drums: 'kit-rolling',
    prompt: 'trance: euphoric lead melodies, rolling offbeat bass, big breakdown and build-up',
  },
  'tech-house': {
    label: 'Tech House',
    words: ['tech house', 'house', 'groove', 'tribal'],
    techno: false,
    sound: 'ht-rave-stab',
    lead: 'stabs',
    drums: 'kit-minimal',
    prompt: 'tech house: groovy percussion, chord stabs, bouncy offbeat bass',
  },
};

export const BUILD_GENRES = Object.keys(GENRES) as BuildGenre[];
export const DEFAULT_GENRE: BuildGenre = 'hard-techno';

export const isGenre = (v: unknown): v is BuildGenre => typeof v === 'string' && v in GENRES;
export const genreOf = (v: unknown): GenreProfile => GENRES[isGenre(v) ? v : DEFAULT_GENRE];

/** The tempo range of "Track bauen": a tune is built at a tempo from 150 to 160 BPM, never at another one. */
export const TEMPO = { min: 150, max: 160 };
export const DEFAULT_TEMPO = TEMPO.min;

/** A tempo inside 150..160 (whole BPM); undefined for anything that is not a number. */
export function clampTempo(bpm: unknown): number | undefined {
  const n = Number(bpm);
  return Number.isFinite(n) && n > 0 ? Math.min(TEMPO.max, Math.max(TEMPO.min, Math.round(n))) : undefined;
}

/** The tempo for a tune to build: the first of the given tempos that is a number, brought into 150..160 (150 when none is). */
export const buildTempo = (...bpms: unknown[]): number => clampTempo(bpms.find((b) => Number.isFinite(Number(b)) && Number(b) > 0)) ?? DEFAULT_TEMPO;
