import type { ArrangeStyles } from './arranger';

// The genre choice of "Track bauen": which sounds the library is searched for, which synth sound and melody style the tune gets, and
// the tempo that fits it. Pure, so it is tested. Tempo is limited to 135..160 BPM, the range the builder is made for.

export type BuildGenre = 'hard-techno' | 'techno' | 'melodic-techno' | 'trance' | 'tech-house';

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
  /** Typical tempo in BPM, shown under the tempo chips. */
  tempo: [number, number];
  /** For Gemini: what the genre sounds like. */
  prompt: string;
}

export const GENRES: Record<BuildGenre, GenreProfile> = {
  'hard-techno': {
    label: 'Hard Techno',
    words: ['hard', 'techno', 'rave', 'raveyard', 'industrial'],
    techno: true,
    sound: 'ht-rave-lead',
    lead: 'hook',
    drums: 'kit-techno',
    tempo: [145, 160],
    prompt: 'hard techno: distorted rolling kick, rave stabs and screeches, dark and aggressive',
  },
  techno: {
    label: 'Techno',
    words: ['techno', 'peak', 'warehouse', 'driving'],
    techno: true,
    sound: 'ht-pluck',
    lead: 'hypnotic',
    drums: 'kit-techno',
    tempo: [135, 145],
    prompt: 'peak-time techno: driving kick, hypnotic repeating synth lines, long builds',
  },
  'melodic-techno': {
    label: 'Melodic Techno',
    words: ['melodic', 'progressive', 'emotional', 'deep'],
    techno: true,
    sound: 'supersaw',
    lead: 'prog',
    drums: 'kit-minimal',
    tempo: [135, 140],
    prompt: 'melodic techno: emotional chord progressions and arps, wide pads, a long atmospheric break',
  },
  trance: {
    label: 'Trance',
    words: ['trance', 'uplifting', 'euphoric'],
    techno: false,
    sound: 'tl-hard',
    lead: 'trance',
    drums: 'kit-rolling',
    tempo: [136, 142],
    prompt: 'trance: euphoric lead melodies, rolling offbeat bass, big breakdown and build-up',
  },
  'tech-house': {
    label: 'Tech House',
    words: ['tech house', 'house', 'groove', 'tribal'],
    techno: false,
    sound: 'ht-rave-stab',
    lead: 'stabs',
    drums: 'kit-minimal',
    tempo: [135, 140],
    prompt: 'tech house: groovy percussion, chord stabs, bouncy offbeat bass',
  },
};

export const BUILD_GENRES = Object.keys(GENRES) as BuildGenre[];
export const DEFAULT_GENRE: BuildGenre = 'hard-techno';

export const isGenre = (v: unknown): v is BuildGenre => typeof v === 'string' && v in GENRES;
export const genreOf = (v: unknown): GenreProfile => GENRES[isGenre(v) ? v : DEFAULT_GENRE];

/** The tempo range of the builder and the steps offered as chips. */
export const TEMPO = { min: 135, max: 160, step: 5 };
export const TEMPO_CHOICES = Array.from({ length: (TEMPO.max - TEMPO.min) / TEMPO.step + 1 }, (_, i) => TEMPO.min + i * TEMPO.step);

/** A tempo inside 135..160 (whole BPM); undefined for anything that is not a number. */
export function clampTempo(bpm: unknown): number | undefined {
  const n = Number(bpm);
  return Number.isFinite(n) && n > 0 ? Math.min(TEMPO.max, Math.max(TEMPO.min, Math.round(n))) : undefined;
}

/** "typisch 145–160 BPM" and, when the chosen tempo is outside it, how far. */
export function tempoHint(genre: BuildGenre, bpm: number | undefined): string {
  const [lo, hi] = GENRES[genre].tempo;
  const typical = `${GENRES[genre].label}: typisch ${lo}–${hi} BPM`;
  if (!bpm || (bpm >= lo && bpm <= hi)) return `${typical}.`;
  return `${typical}; ${bpm} BPM liegt ${bpm < lo ? 'darunter' : 'darüber'}.`;
}
