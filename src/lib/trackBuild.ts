import { createDevice, MAX_DEVICES } from '../audio/devices';
import { softLimit } from '../audio/fx';
import { lufsOf } from '../audio/lufs';
import { applyPreset, presetById, withSamplerSample } from '../audio/presets';
import { shotInstrument } from './shotInstruments';
import type { Clip, Device, Project, Sample, SampleType, Track } from '../types';
import { candidates, ownMaterial, replayArrange, roleOf, type ArrangeReplay, type ArrangeResult, type ArrangeStyles, type FxHit, type FxKind, type Role, type Section } from './arranger';
import { laneOf, laneValue } from './automation';
import type { PlanSection } from './arrangePlan';
import { FEATURES } from './features';
import { genreOf, isGenre, type BuildGenre } from './genre';
import { isFinishedKick, isLowEnd } from './kickKind';
import { isMaterial, kitCandidates, MAX_LOOP_BARS, TEMPO_WINDOW } from './kit';
import { sampleFormOf, sampleTypeOf, shotNotes } from './sampleType';
import { isOneShot, sampleBars } from './oneShots';
import { generatePattern, seededRandom } from './patterns';
import { createMidiClip, createTrack, trackKind, trackSynth, uid } from './project';
import { SNARE_TRACK, snareRolls } from './snareRoll';
import { moveVocalClips } from './vocalArrange';

// "Track bauen": a whole club tune from nothing (Karl: "kick + rumble or kick and bass 4/4, offbeat hihat, top loop, synth with a
// MIDI rave melody (synth or sampler), vocal AI or library, 3-4 minutes, mix and master"). This module is the pure part:
// - the recipe (what the AI or the chips chose) and its checks,
// - the skeleton: one track per slot (Kick, Rumble/Bass, Offbeat Hat, Top Loop, Synth, Vocals), reusing what the project already has,
//   with the drum one-shots from the library (else synthesized) as the material the arranger repeats,
// - the length in minutes as whole phrases, the mix rules (low cuts, sends, sidechain), the fader levels from measured loudness,
//   and the master chain with its loudness target.
// The audio side (renders, measuring, AI vocal) is in trackBuildRun.ts.

export type LowEnd = 'rumble' | 'bass';
/** The melody: a MIDI synth preset, a synth loop from the library (audio, pitched into the key when needed) or a sampler with a library one-shot. */
export type SynthSource = 'synth' | 'loop' | 'sampler';
export type VocalSource = 'ai' | 'library' | 'none';
export type LoudnessTarget = 'club' | 'hard';

export interface BuildRecipe {
  /** Length of the tune in minutes (turned into whole 8-bar phrases at the project tempo). */
  minutes: number;
  /** Kick + rumble (rolling sub between the kicks) or kick + bass (offbeat, reese, acid). */
  low: LowEnd;
  /** The melody plays on a synth preset, a library synth loop or a sampler with a library one-shot. */
  synth: SynthSource;
  /** Synth preset id (one of BUILD_SOUNDS) for synth = 'synth'. */
  sound?: string;
  vocal: VocalSource;
  /** Style prompt and hook lines for an AI vocal. */
  vocalPrompt?: string;
  lyrics?: string;
  /** Master loudness: club (-8 LUFS in the drop) or hard (-6.5, like loud hard techno releases). */
  loudness: LoudnessTarget;
  /** The genre the user chose: steers the kit, the synth sound and the melody style (genre.ts); hard techno when missing. */
  genre?: BuildGenre;
  /** The tempo the user chose (150..160 BPM); the project takes it when the tune is built. */
  bpm?: number;
}

export const DEFAULT_RECIPE: BuildRecipe = { minutes: 3.5, low: 'rumble', synth: 'loop', vocal: 'library', loudness: 'hard' };

/** Synth presets the AI may choose for the melody (rave leads, screeches, hoovers, stabs). */
export const BUILD_SOUNDS = ['ht-rave-lead', 'ht-screech', 'ht-screech-siren', 'ht-hoover', 'ht-rave-stab', 'ht-lead-square', 'ht-pluck', 'hoover-classic', 'tl-hard', 'supersaw'];
export const DEFAULT_SOUND = 'ht-rave-lead';

/** The melody's style when the plan names none: chord stabs for a stab sound, one long note for a screech (Karl's screech loops), else the rave hook. */
export function leadStyleFor(sound: string | undefined): NonNullable<ArrangeStyles['lead']> {
  if (/screech/.test(sound ?? '')) return 'screech';
  return /stab/.test(sound ?? '') ? 'rave' : 'hook';
}

/** The bass preset per bass style. */
export const LOW_PRESET: Record<NonNullable<ArrangeStyles['bass']>, string> = { rumble: 'bass-rumble-long', offbeat: 'pluck-bass', reese: 'ht-reese', acid: 'acid' };

/** Loudness of the master in its busiest 8 bars (LUFS) per target. */
export const LOUDNESS_LUFS: Record<LoudnessTarget, number> = { club: -8, hard: -6.5 };
/** The master limiter's ceiling: under the safety limiter's knee (0.8 FS), so nothing else squashes the peaks. */
export const MASTER_CEILING = -1;

export const MINUTES = { min: 2, max: 6 };

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined);
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** Melodies a built tune may use. The oscillator synth is left out while that feature is hidden. */
function melodyChoices(synths = FEATURES.synths): readonly SynthSource[] {
  return synths ? ['synth', 'loop', 'sampler'] : ['loop', 'sampler'];
}

/** A recipe from a model's answer: unknown values fall back to the defaults, nothing else gets through. A hidden synth melody falls back to a sample loop or a sampler. */
export function parseBuild(raw: unknown): BuildRecipe {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const m = Number(r.minutes);
  const minutes = Number.isFinite(m) && m > 0 ? Math.min(MINUTES.max, Math.max(MINUTES.min, Math.round(m * 4) / 4)) : DEFAULT_RECIPE.minutes;
  const sound = pick(BUILD_SOUNDS, r.sound);
  const vocalPrompt = text(r.vocalPrompt, 400);
  const lyrics = Array.isArray(r.lyrics) ? text(r.lyrics.filter((x): x is string => typeof x === 'string').join('\n'), 600) : text(r.lyrics, 600);
  const melodies = melodyChoices();
  const synth = pick(melodies, r.synth) ?? (melodies.includes(DEFAULT_RECIPE.synth) ? DEFAULT_RECIPE.synth : 'loop');
  return {
    minutes,
    low: pick(['rumble', 'bass'] as const, r.low) ?? DEFAULT_RECIPE.low,
    synth,
    vocal: pick(['ai', 'library', 'none'] as const, r.vocal) ?? DEFAULT_RECIPE.vocal,
    loudness: pick(['club', 'hard'] as const, r.loudness) ?? DEFAULT_RECIPE.loudness,
    ...(isGenre(r.genre) ? { genre: r.genre } : {}),
    ...(sound ? { sound } : {}),
    ...(vocalPrompt ? { vocalPrompt } : {}),
    ...(lyrics ? { lyrics } : {}),
  };
}

/** Bars of a tune of `minutes` at `bpm`, in whole 8-bar phrases (64..256). */
export function barsForMinutes(minutes: number, bpm: number): number {
  return Math.max(64, Math.min(256, Math.round((minutes * bpm) / 4 / 8) * 8));
}

/** Length of `bars` at `bpm` as "3:28". */
export function durationText(bars: number, bpm: number): string {
  const s = Math.round((bars * 240) / bpm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Hard techno, the club default: a 16-bar drums-only intro to mix in, the first drop at bar 32, and a 16-bar drums-only
 * outro to mix out (lead and vocal stay muted). Every section is a multiple of 8.
 */
export const DEFAULT_BUILD_SECTIONS: PlanSection[] = [
  { type: 'intro', bars: 16, name: 'Intro', mute: ['lead', 'vocal'] },
  { type: 'build', bars: 16, name: 'Build 1' },
  { type: 'drop', bars: 32, name: 'Drop 1' },
  { type: 'break', bars: 16, name: 'Break', mute: ['kickLoop', 'bass'] },
  { type: 'build', bars: 8, name: 'Build 2' },
  { type: 'drop', bars: 32, name: 'Drop 2' },
  { type: 'outro', bars: 16, name: 'Outro', mute: ['lead', 'vocal'] },
];

/**
 * Schranz: a short intro, the first drop already at bar 16, and a hard 8-bar outro that keeps the riff (the lead is not
 * muted — this is not the long drums-only mix-out of hard techno). Every section is a multiple of 8. Total 112 bars.
 */
export const SCHRANZ_BUILD_SECTIONS: PlanSection[] = [
  { type: 'intro', bars: 8, name: 'Intro', mute: ['lead', 'vocal', 'pad'] },
  { type: 'build', bars: 8, name: 'Build' },
  { type: 'drop', bars: 32, name: 'Drop 1' },
  { type: 'break', bars: 16, name: 'Break', mute: ['kickLoop'] },
  { type: 'build', bars: 8, name: 'Build 2' },
  { type: 'drop', bars: 32, name: 'Drop 2' },
  { type: 'outro', bars: 8, name: 'Outro', mute: ['vocal', 'pad'] },
];

/** The structure a tune falls back to: Schranz has its own, everything else uses the hard-techno club template. Copies, so a caller can edit them. */
export function sectionsForGenre(genre?: string): PlanSection[] {
  const src = genre === 'schranz' ? SCHRANZ_BUILD_SECTIONS : DEFAULT_BUILD_SECTIONS;
  return src.map((s) => ({ ...s, ...(s.mute ? { mute: [...s.mute] } : {}) }));
}

const total = (sections: PlanSection[]) => sections.reduce((n, s) => n + s.bars, 0);
const MIN_BARS: Record<PlanSection['type'], number> = { intro: 8, build: 8, drop: 16, break: 8, outro: 8 };
const GROW: PlanSection['type'][] = ['drop', 'break', 'intro', 'outro', 'build'];
const SHRINK: PlanSection['type'][] = ['build', 'intro', 'outro', 'break', 'drop'];

/**
 * The sections stretched or squeezed to `target` bars in steps of 8: drops and breaks grow first (that is where the music is),
 * builds, intro and outro give way first. Sections stay between their minimum and 64 bars, and on a multiple of 8.
 */
export function fitSections(sections: PlanSection[], target: number): PlanSection[] {
  const out = sections.map((s) => ({ ...s }));
  for (let guard = 0; guard < 200 && total(out) !== target; guard++) {
    const diff = target - total(out);
    const step = 8;
    if (diff > 0) {
      // the shortest section of the first type that can still grow
      const type = GROW.find((t) => out.some((s) => s.type === t && s.bars + step <= 64));
      if (!type) break;
      const s = out.filter((x) => x.type === type && x.bars + step <= 64).sort((a, b) => a.bars - b.bars)[0];
      s.bars += step;
    } else {
      const type = SHRINK.find((t) => out.some((s) => s.type === t && s.bars - step >= MIN_BARS[t]));
      if (!type) break;
      const s = out.filter((x) => x.type === type && x.bars - step >= MIN_BARS[type]).sort((a, b) => b.bars - a.bars)[0];
      s.bars -= step;
    }
  }
  return out;
}

/**
 * A reference's sections brought to `target` bars keeping their proportions (each scaled and rounded to whole 8-bar steps), the
 * remainder evened out by `fitSections`. Order, types and mutes stay.
 */
export function scaleSections(sections: PlanSection[], target: number): PlanSection[] {
  const sum = total(sections);
  if (!sum) return sections;
  const scaled = sections.map((s) => ({ ...s, bars: Math.min(64, Math.max(8, Math.round((s.bars * target) / sum / 8) * 8)) }));
  return fitSections(scaled, target);
}

// ------------------------------------------------------------------ transitions (impact, uplifter, snare build)

export type TransitionKind = 'impact' | 'riser' | 'snare';
/** How Karl's transition sounds are named (RY_HADES_FX_IMPACT, SMPL_..._FX_Uplifter, a snare build), and the track each goes on. */
export const TRANSITIONS: Record<TransitionKind, { re: RegExp; track: string; kind: FxKind }> = {
  impact: { re: /\b(impact|impacts|boom|downhit|slam)\b/, track: 'Impact FX', kind: 'impact' },
  riser: { re: /\b(uplift|uplifter|uplifters|riser|risers|upsweep|sweep up|white noise up)\b/, track: 'Uplifter FX', kind: 'riser' },
  snare: { re: /\b(snare ?(build|roll|fill|rush)s?|build ?up ?snare|snarebuild|snareroll|drum ?roll)\b/, track: SNARE_TRACK, kind: 'other' },
};

/** A library sample for a transition, by its name or folder (not by category: Karl's impact shots were imported as vocals). */
export function pickTransition(samples: Sample[], kind: TransitionKind, rand: () => number = () => 0): Sample | undefined {
  const re = TRANSITIONS[kind].re;
  const hits = samples.filter((s) => !s.id.startsWith('rec:') && re.test(plain(`${s.name} ${s.folder ?? ''}`).replace(/[^a-z0-9]+/g, ' '))).sort((a, b) => a.name.localeCompare(b.name));
  const named = hits.filter((s) => re.test(plain(s.name).replace(/[^a-z0-9]+/g, ' ')));
  const pool = named.length ? named : hits; // all of them: the first five by name were always the same pack
  return pool.length ? pool[Math.floor(rand() * pool.length)] : undefined;
}

const SNARE = /\b(snare|snares|snr)\b/;

/**
 * A single snare hit for the snare build when the library has no ready-made one: named as a snare, a one-shot (never a loop, never a
 * vocal), a real one-shot preferred. Any of the best ones, by the seed.
 */
export function pickSnareShot(samples: Sample[], bpm: number, rand: () => number = () => 0): Sample | undefined {
  const scored = samples
    .filter((s) => s.category !== 'vocal' && !s.id.startsWith('rec:') && has(s.name, SNARE) && !has(s.name, TRANSITIONS.snare.re) && hitLike(s, bpm))
    .map((s) => ({ s, score: (isOneShot(s, bpm) ? 2 : 0) + (has(s.name, /\b(shot|one shot|oneshot|hit)\b/) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return undefined;
  const top = scored.filter((e) => e.score === scored[0].score);
  return top[Math.floor(rand() * top.length)].s;
}

/**
 * Where the transitions go, like in Karl's sets: an impact on the first bar of every drop that follows something, an uplifter and a
 * snare build that end exactly where the drop starts (as long as the sample, at most 8 bars and never before the section before it).
 */
export function transitionHits(sections: Section[], picks: Partial<Record<TransitionKind, { name: string; bars: number }>>): FxHit[] {
  const out: FxHit[] = [];
  sections.forEach((sec, i) => {
    if ((sec.id !== 'drop' && sec.id !== 'drop2') || i === 0) return;
    const before = sections[i - 1];
    const lead = (bars: number) => Math.max(0.25, Math.min(8, before.bars, Math.round(bars * 4) / 4));
    if (picks.impact) out.push({ kind: 'impact', bar: sec.start, length: Math.max(0.25, Math.min(4, Math.round(picks.impact.bars * 4) / 4)), track: TRANSITIONS.impact.track, sample: picks.impact.name });
    for (const kind of ['riser', 'snare'] as const) {
      const p = picks[kind];
      if (!p) continue;
      const length = lead(p.bars);
      out.push({ kind: TRANSITIONS[kind].kind, bar: sec.start - length, length, track: TRANSITIONS[kind].track, sample: p.name });
    }
  });
  return out;
}

/** The paid vocal (`vocal:` samples) moved onto the new sections. The new layout's own clips on that track stay. */
function withKeptVocal(project: Project, mixed: Project, oldSections: Section[], sections: Section[], vocalTrackId: string): Project {
  const old = mixed.tracks.find((t) => t.id === vocalTrackId);
  const paid = old?.clips.filter((c) => c.sampleId.startsWith('vocal:')) ?? [];
  if (!paid.length) return project;
  const moved = moveVocalClips(oldSections, sections, paid);
  return { ...project, tracks: project.tracks.map((t) => (t.id === vocalTrackId ? { ...t, clips: [...t.clips.filter((c) => !c.sampleId.startsWith('vocal:')), ...moved] } : t)) };
}

/**
 * The same sounds on new sections. Transitions and snare rolls are placed for these sections, not the old bar numbers.
 * A built tune keeps its paid vocal (moved or trimmed, never generated again) and its mix. Pure, so a section edit is one undo step.
 */
export function relayout(replay: ArrangeReplay, sections: Section[], mixed?: Project): ArrangeResult {
  const hits = replay.transitions ? transitionHits(sections, replay.transitions) : [];
  const rolls = replay.snareShot && !replay.transitions?.snare ? snareRolls(sections, { id: replay.snareShot.id, bars: replay.snareShot.bars }) : replay.transitions ? [] : (replay.rolls ?? []);
  const fx = hits.length || replay.transitions ? [...(replay.fx ?? []), ...hits] : replay.fx;
  const result = replayArrange({ ...replay, fx, rolls }, sections, mixed);
  if (!replay.keepMix) return result;
  const fxNames = new Set(Object.values(TRANSITIONS).map((t) => t.track));
  let project = { ...result.project, tracks: result.project.tracks.map((t) => (fxNames.has(t.name) && trackKind(t) === 'audio' && !t.built ? { ...t, built: 'fx' as const } : t)) };
  if (mixed && replay.vocalTrackId && replay.laid) project = withKeptVocal(project, mixed, replay.laid, sections, replay.vocalTrackId);
  return { ...result, project };
}

// ------------------------------------------------------------------ samples for the slots

const plain = (name: string) => name.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '');
const has = (name: string, re: RegExp) => re.test(plain(name).replace(/[^a-z0-9]+/g, ' '));
const LOOP = /\bloops?\b/;
const KICK = /\b(kick|kicks|bd|bassdrum)\b/;
const HAT = /\b(hat|hats|hihat|hihats|hh|oh|openhat|closedhat)\b/;
const SYNTH = /\b(stab|stabs|chord|chords|lead|synth|pluck|hoover|screech|rave|saw|reese|vox)\b/;
const DRUM = /\b(kick|bd|snare|clap|hat|hats|hihat|perc|tom|ride|crash|cymbal|shaker|rim)\b/;

/** A sample as a single hit: named as one, short, or at least without a loop tempo. */
const hitLike = (s: Sample, bpm: number) => !has(s.name, LOOP) && (isOneShot(s, bpm) || !s.bpm);

/**
 * The library one-shot for a drum slot: a kick or an (open) hat by name, never a loop, the right category preferred. One of the
 * best ones by the seed, so another run can pick another sound.
 */
export function pickDrumShot(samples: Sample[], hit: 'kick' | 'hat', bpm: number, rand: () => number = () => 0): Sample | undefined {
  const word = hit === 'kick' ? KICK : HAT;
  const scored = samples
    .filter((s) => s.category !== 'vocal' && has(s.name, word) && hitLike(s, bpm) && !(hit === 'hat' && has(s.name, KICK)) && (hit !== 'kick' || isFinishedKick(s)))
    // The offbeat hat is an open hihat (Karl); a favourite wins among equally good ones.
    .map((s) => ({ s, score: (isOneShot(s, bpm) ? 2 : 0) + (s.category === (hit === 'kick' ? 'kick' : 'top') ? 1 : 0) + (hit === 'hat' && (sampleTypeOf(s) === 'openhat' || has(s.name, /\b(open|oh|openhat)\b/)) ? 3 : 0) + (s.favorite ? 0.5 : 0) }))
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return undefined;
  const top = scored.filter((e) => e.score === scored[0].score);
  return top[Math.floor(rand() * top.length)].s;
}

/**
 * A sample of one type for an extra drum layer: a closed hihat shot for the 16th layer under the open hat, a percussion or ride shot or
 * loop for the drops. Material only, loops near the tempo and at most 16 bars; favourites first, then one of the rest by the seed.
 */
export function pickLayerSample(samples: Sample[], type: SampleType, bpm: number, opts: { shotOnly?: boolean; rand?: () => number } = {}): Sample | undefined {
  const pool = samples.filter((s) => {
    if (!isMaterial(s) || sampleTypeOf(s) !== type) return false;
    if (sampleFormOf(s, bpm) === 'shot') return true;
    if (opts.shotOnly) return false;
    const bars = sampleBars(s, bpm);
    return (!s.bpm || Math.abs(s.bpm - bpm) <= TEMPO_WINDOW) && (bars === undefined || bars <= MAX_LOOP_BARS + 0.01);
  });
  const favs = pool.filter((s) => s.favorite);
  const from = favs.length ? favs : pool;
  return from.length ? from[Math.floor((opts.rand ?? (() => 0))() * from.length)] : undefined;
}

/** A synth one-shot (stab, chord, lead, pluck ...) for the sampler: no loops, no drums. */
export function pickSynthShot(samples: Sample[], bpm: number, rand: () => number = () => 0): Sample | undefined {
  const pool = samples.filter((s) => s.category !== 'vocal' && has(s.name, SYNTH) && !has(s.name, DRUM) && !isLowEnd(s) && hitLike(s, bpm));
  // Screeches and rave leads first (what Karl wants on top), a favourite before the rest.
  const lead = (s: Sample) => ['screech', 'lead', 'acid'].includes(sampleTypeOf(s) ?? '');
  const rank = (s: Sample) => Number(s.category === 'synth') * 2 + Number(isOneShot(s, bpm)) + Number(lead(s)) * 1.5 + (s.favorite ? 0.5 : 0);
  const best = Math.max(-1, ...pool.map(rank));
  const top = pool.filter((s) => rank(s) === best); // every best one, not the first three by name
  return top.length ? top[Math.floor(rand() * top.length)] : undefined;
}

/** Library loops for the top loop slot (not hat one-shots). */
export const topLoops = (samples: Sample[], project: Pick<Project, 'bpm' | 'key'>) => candidates(samples, 'top', project).filter((s) => !hitLike(s, project.bpm) || has(s.name, LOOP));

// ------------------------------------------------------------------ the skeleton

export type Slot = Exclude<NonNullable<Track['built']>, 'fx'> | 'vocal';
export const SLOT_LABEL: Record<Slot, string> = { kick: 'Kick', low: 'Rumble / Bass', hat: 'Offbeat Hat', hat16: 'Hihat 16tel', perc: 'Percussions', ride: 'Rides', top: 'Top Loop', synth: 'Synth', vocal: 'Vocals' };

/** Faders of new tracks before the auto mix measures them. */
const START_VOLUME: Record<Slot, number> = { kick: 0.9, low: 0.8, hat: 0.5, hat16: 0.4, perc: 0.45, ride: 0.4, top: 0.6, synth: 0.7, vocal: 0.8 };

export interface Skeleton {
  project: Project;
  /** Track id per slot. */
  slots: Partial<Record<Slot, string>>;
  /** Names of the tracks that were made. */
  added: string[];
  /** What could not be done as asked (German, shown in the panel). */
  notes: string[];
}

const empty = (t: Track) => t.clips.length === 0;
const materialClip = (sampleId: string): Clip => ({ id: uid(), sampleId, start: 0, length: 1, offset: 0 });
const midiMaterial = (notes: Clip['notes'], bars: number): Clip => ({ ...createMidiClip(0, bars), notes });

/**
 * The tracks of the tune, one per slot. A track the user already filled for a slot is kept as it is (the arranger repeats its
 * material); an empty track of the slot's kind is replaced in place (the default project's "Kick + Bass", "Top Loop", "Synth / Lead"
 * tracks); everything else is added. Drums get their material here (a library one-shot, else a synthesized pattern), so the
 * arranger places them on the grid; rumble/bass and synth stay empty and get a generated part per section.
 */
export function buildSkeleton(project: Project, samples: Sample[], recipe: BuildRecipe, opts: { seed: number; bass?: ArrangeStyles['bass'] }): Skeleton {
  const rand = seededRandom(opts.seed);
  const sc = project.sceneCount;
  const tracks = project.tracks.map((t) => ({ ...t }));
  const slots: Skeleton['slots'] = {};
  const added: string[] = [];
  const notes: string[] = [];
  const taken = new Set<string>();
  // Tracks an earlier build made are not the user's material: they are rebuilt (in their place).
  const find = (ok: (t: Track) => boolean) => tracks.find((t) => !taken.has(t.id) && !t.built && !t.reference && ok(t));
  /** Puts `made` in place of the track an earlier build made for the slot, or of an empty track `ok` accepts, else after the last slot so far. */
  const place = (slot: Exclude<Slot, 'vocal'>, made: Track, ok: (t: Track) => boolean) => {
    const volume: Track = { ...made, volume: START_VOLUME[slot], built: slot };
    // "Empty" = nothing to repeat: also a drum track that only holds a microphone take.
    const spare = tracks.find((t) => t.built === slot && !taken.has(t.id)) ?? find((t) => (empty(t) || !ownMaterial(t)) && ok(t));
    if (spare) {
      tracks[tracks.indexOf(spare)] = volume;
    } else {
      const after = Math.max(-1, ...Object.values(slots).map((id) => tracks.findIndex((t) => t.id === id)));
      tracks.splice(after + 1, 0, volume);
    }
    added.push(made.name);
    slots[slot] = made.id;
    taken.add(made.id);
  };
  const keep = (slot: Slot, t: Track) => {
    slots[slot] = t.id;
    taken.add(t.id);
  };
  /**
   * An extra drum layer from the library: the user's own track of that type is kept; else a shot becomes a sampler with its pattern (one
   * bar, `shotNotes`: closed hats in 16ths, percussion syncopated, rides in 8ths) and a loop an audio track. Nothing in the library = no layer.
   */
  const layer = (slot: 'hat16' | 'perc' | 'ride', type: SampleType, shotOnly = false) => {
    const own = find((t) => t.sampleType === type && !!ownMaterial(t));
    if (own) return keep(slot, own);
    const sample = pickLayerSample(samples, type, project.bpm, { shotOnly, rand });
    if (!sample) return;
    const name = SLOT_LABEL[slot];
    const made: Track =
      sampleFormOf(sample, project.bpm) === 'shot'
        ? { ...withSamplerSample(createTrack('top', sc, name, 'midi'), sample.id), sampleType: type, clips: [midiMaterial(shotNotes(type, 1), 1)] }
        : { ...createTrack('top', sc, name, 'audio'), sampleType: type, clips: [{ ...materialClip(sample.id), length: Math.max(1, Math.round(sampleBars(sample, project.bpm) ?? 1)) }] };
    place(slot, made, () => false);
  };

  // Kick: the user's own kick, else a finished kick sample from the library (Karl: "only ready-made kick samples, the bass and rumble are
  // already in them"). The track stays empty here and the arranger fills it with the kit's kick loop (or a kick one-shot on the grid when
  // the library has no loop); there is no synthesized kick, and no bass or rumble track on top.
  const ownKick = find((t) => (roleOf(t) === 'kickLoop' || roleOf(t) === 'drums') && !!ownMaterial(t));
  if (ownKick) keep('kick', ownKick);
  else {
    const hasKick = samples.some((s) => isFinishedKick(s) && isMaterial(s));
    if (!hasKick) notes.push('Keine fertige Kick (Loop oder Shot) in der Library: die Kick-Spur bleibt leer (die App baut keine synthetische Kick und nimmt keinen Kick Punch, Rumble oder Bass als Kick).');
    place('kick', createTrack('kick', sc, 'Kick', 'audio'), (t) => roleOf(t) === 'kickLoop' && trackKind(t) === 'audio');
  }

  // A bass is only ever the user's own track: no Rumble / Bass track is made.
  const ownBass = find((t) => roleOf(t) === 'bass');
  if (ownBass) keep('low', ownBass);

  // Offbeat hat: a library hat one-shot on the off-beats, else the noise hat.
  // (a track loaded as a closed hihat is the 16th layer below, not the offbeat hat)
  const ownHat = find((t) => (t.sampleType === 'openhat' || (!t.sampleType && /\bhats?\b|hihat|hi-hat/i.test(t.name))) && !!ownMaterial(t));
  if (ownHat) keep('hat', ownHat);
  else {
    const shot = pickDrumShot(samples, 'hat', project.bpm, rand);
    const made = shot
      ? { ...createTrack('top', sc, 'Offbeat Hat', 'audio'), clips: [materialClip(shot.id)] }
      : { ...applyPreset(createTrack('top', sc, 'Offbeat Hat', 'midi'), presetById('hat-open')!), clips: [midiMaterial(generatePattern('hat', { root: 0, bars: 2, seed: opts.seed }), 2)] };
    place('hat', made, () => false);
  }

  // Under the open hat a closed hihat on every 16th (Karl: "the shaker layer for the open hat"): a closed hihat shot on a sampler.
  layer('hat16', 'closedhat', true);

  // Top loop: the user's, else a library loop (the arranger picks it for the empty audio track), else a 909 groove without kick and open hat.
  const ownTop = find((t) => roleOf(t) === 'topLoop' && !!ownMaterial(t));
  if (ownTop) keep('top', ownTop);
  else if (topLoops(samples, project).length) {
    const spare = find((t) => roleOf(t) === 'topLoop' && trackKind(t) === 'audio' && empty(t));
    if (spare) keep('top', spare);
    else place('top', createTrack('top', sc, 'Top Loop', 'audio'), () => false);
  } else {
    const groove = generatePattern('kit-rolling', { root: 0, bars: 2, seed: opts.seed + 1 }).filter((n) => n.pitch !== 36 && n.pitch !== 46);
    place('top', { ...applyPreset(createTrack('top', sc, 'Top Loop 909', 'midi'), presetById('kit-909')!), clips: [midiMaterial(groove, 2)] }, (t) => roleOf(t) === 'topLoop' && trackKind(t) === 'audio');
    notes.push('Kein Top-Loop in der Library: ein 909-Groove (ohne Kick) spielt ihn.');
  }

  // Percussion and rides: extra layers in the drops, when the library has them.
  layer('perc', 'perc');
  layer('ride', 'ride');

  // Synth: the user's lead, else a library loop or a sampler one-shot. An oscillator preset is only the stand-in while synths are shown.
  const ownLead = find((t) => roleOf(t) === 'lead' && trackKind(t) === 'midi');
  const ownLoop = recipe.synth === 'loop' ? find((t) => roleOf(t) === 'synthLoop' && !!ownMaterial(t)) : undefined;
  const loopFound = recipe.synth === 'loop' && (!!ownLoop || kitCandidates(samples, 'synth', project.bpm).length > 0);
  if (ownLead) keep('synth', ownLead);
  else if (loopFound) {
    // A synth loop carries the melody: the user's own, else the kit's loop from the library (the arranger fills the empty audio track,
    // and puts it in the project key by pitching it when it is not).
    const spare = ownLoop ?? find((t) => roleOf(t) === 'synthLoop' && trackKind(t) === 'audio' && empty(t));
    if (spare) keep('synth', spare);
    else place('synth', createTrack('synth', sc, 'Synth Loop', 'audio'), () => false);
  } else {
    const shot = recipe.synth === 'sampler' ? pickSynthShot(samples, project.bpm, rand) : undefined;
    if (shot) {
      place('synth', shotInstrument(createTrack('synth', sc, 'Synth Sampler', 'midi'), shot), (t) => roleOf(t) === 'synthLoop' && trackKind(t) === 'audio');
    } else if (FEATURES.synths) {
      if (recipe.synth === 'loop') notes.push('Kein Synth-Loop in der Library: die Melodie spielt ein Synth.');
      if (recipe.synth === 'sampler') notes.push('Kein Synth-One-Shot (Stab, Chord, Lead …) in der Library: die Melodie spielt ein Synth.');
      const sound = recipe.sound ?? genreOf(recipe.genre).sound;
      place('synth', applyPreset(createTrack('synth', sc, 'Rave Synth', 'midi'), presetById(sound) ?? presetById(DEFAULT_SOUND)!), (t) => roleOf(t) === 'synthLoop' && trackKind(t) === 'audio');
    } else {
      // Hidden synths: no oscillator stand-in when the library has neither a loop nor a one-shot.
      notes.push(recipe.synth === 'sampler' ? 'Kein Synth-One-Shot (Stab, Chord, Lead …) in der Library: die Melodie bleibt leer.' : 'Kein Synth-Loop in der Library: die Melodie bleibt leer.');
    }
  }

  // Vocals: an audio track; the library fills it through the arranger, an AI vocal is made afterwards.
  if (recipe.vocal !== 'none') {
    const ownVocal = find((t) => roleOf(t) === 'vocal' && trackKind(t) === 'audio');
    if (ownVocal) keep('vocal', ownVocal);
    else {
      tracks.push({ ...createTrack('vocal', sc, 'Vocals', 'audio'), volume: START_VOLUME.vocal });
      slots.vocal = tracks[tracks.length - 1].id;
      added.push('Vocals');
    }
  }
  // What an earlier build made and this one did not reuse goes (a 909 top loop that a library loop replaced).
  return { project: { ...project, tracks: tracks.filter((t) => !t.built || taken.has(t.id)) }, slots, added, notes };
}

// ------------------------------------------------------------------ mix

/** Low cut per slot (Hz): only kick and rumble/bass own the lows. */
const LOW_CUT: Partial<Record<Slot, number>> = { hat: 300, hat16: 300, perc: 200, ride: 300, top: 180, synth: 150, vocal: 160 };
/** Sends where the track has none yet. */
const SENDS: Partial<Record<Slot, { reverb: number; delay: number }>> = { hat: { reverb: 0.05, delay: 0 }, perc: { reverb: 0.08, delay: 0 }, ride: { reverb: 0.06, delay: 0 }, synth: { reverb: 0.18, delay: 0.1 }, vocal: { reverb: 0.22, delay: 0.15 } };

/**
 * The mixing rules every club tune follows: a low cut on everything but kick and bass (one clean low end), reverb/delay sends on
 * synth and vocal, and the bass, synth and vocal ducking on the kick (on its hits when the kick is a MIDI track). Only what the track
 * does not have yet is added.
 */
export function withMixRules(project: Project, slots: Skeleton['slots']): Project {
  const kick = project.tracks.find((t) => t.id === slots.kick);
  const kickMidi = kick && trackKind(kick) === 'midi' && ['kick', 'kit909', 'sample', 'kickbuilder'].includes(trackSynth(kick).wave) ? kick.id : undefined;
  const slotOf = (id: string) => (Object.entries(slots) as [Slot, string][]).find(([, v]) => v === id)?.[0];
  return {
    ...project,
    tracks: project.tracks.map((t) => {
      const slot = slotOf(t.id);
      if (!slot) return t;
      let next = t;
      const cut = LOW_CUT[slot];
      const devices = next.devices ?? [];
      const eq = devices.find((d) => d.type === 'eq');
      // An EQ already there (a sound preset brings one) gets its low cut raised; otherwise one is added.
      if (cut && eq && (eq.params.hp ?? 20) < cut) next = { ...next, devices: devices.map((d) => (d === eq ? { ...d, params: { ...d.params, hp: cut } } : d)) };
      else if (cut && !eq && devices.length < MAX_DEVICES) next = { ...next, devices: [...devices, { ...createDevice('eq', uid()), params: { hp: cut } } as Device] };
      const send = SENDS[slot];
      if (send && next.fx?.reverb === undefined && next.fx?.delay === undefined) next = { ...next, fx: { ...next.fx, reverb: send.reverb, ...(send.delay ? { delay: send.delay } : {}) } };
      const duck = slot === 'low' ? 0.6 : slot === 'synth' ? 0.45 : slot === 'vocal' ? 0.25 : 0;
      if (duck) next = { ...next, fx: { ...next.fx, pump: next.fx?.pump || duck, ...(kickMidi && !next.fx?.pumpFrom ? { pumpFrom: kickMidi } : {}) } };
      return next;
    }),
  };
}

/** Loudness of each kind of track against the kick (LU), measured solo in the busiest part: the balance of a hard techno drop. */
export const MIX_LEVEL: Record<Slot | 'pad' | 'other', number> = { kick: 0, low: -3, hat: -13, hat16: -15, perc: -14, ride: -16, top: -9, synth: -6, vocal: -5, pad: -10, other: -10 };

const ROLE_SLOT: Partial<Record<Role, Slot | 'pad'>> = { kickLoop: 'kick', drums: 'kick', bass: 'low', topLoop: 'top', synthLoop: 'synth', lead: 'synth', pad: 'pad', vocal: 'vocal', layer: 'perc' };

/** Which level a track is mixed to: its slot in a built tune, else what the arranger reads it as. */
export function levelClass(track: Track, slots: Skeleton['slots'] = {}): Slot | 'pad' | 'other' {
  const slot = (Object.entries(slots) as [Slot, string][]).find(([, id]) => id === track.id)?.[0];
  if (slot) return slot;
  if (/\bhats?\b|hihat|hi-hat/i.test(track.name)) return 'hat';
  const role = roleOf(track);
  return (role && ROLE_SLOT[role]) || 'other';
}

export interface Measured {
  id: string;
  volume: number;
  /** Solo loudness at `volume` (LUFS) and solo peak (dBFS). */
  lufs: number;
  peakDb: number;
  level: number;
}

/** Highest fader a mix may need (leaves room above for the user). */
const FADER_TOP = 1.2;
/** Bars rendered per measurement (a heavy synth renders slower than real time on a phone). */
export const MEASURE_BARS = 4;
/** Where the kick's solo peak sits after the mix: headroom for the master chain. */
const KICK_PEAK_DB = -6;

/**
 * Fader values that put every track at its level against the reference (the kick, else the loudest track for its level): each track's
 * gain moves by the difference between where it is and where it should be. Then everything is scaled so the reference peaks at
 * -6 dBFS and no fader passes 1.2. Tracks that measured silent keep their fader.
 */
export function autoFaders(entries: Measured[], refId?: string): Record<string, number> {
  const live = entries.filter((e) => Number.isFinite(e.lufs) && e.volume > 0);
  if (!live.length) return {};
  const ref = live.find((e) => e.id === refId) ?? [...live].sort((a, b) => b.lufs - b.level - (a.lufs - a.level))[0];
  const anchor = ref.lufs - ref.level;
  const raw = Object.fromEntries(live.map((e) => [e.id, e.volume * Math.pow(10, (anchor + e.level - e.lufs) / 20)]));
  const refPeak = ref.peakDb + 20 * Math.log10(raw[ref.id] / ref.volume);
  const max = Math.max(...Object.values(raw));
  const k = Math.min(Number.isFinite(refPeak) ? Math.pow(10, (KICK_PEAK_DB - refPeak) / 20) : 1, FADER_TOP / max);
  return Object.fromEntries(Object.entries(raw).map(([id, v]) => [id, Math.round(Math.min(1.5, Math.max(0.02, v * k)) * 100) / 100]));
}

/** Bars of [from, to) the track covers with clips that play. */
function coverage(track: Track, from: number, to: number): number {
  let n = 0;
  for (const c of track.clips) {
    if (c.muted) continue;
    n += Math.max(0, Math.min(to, c.start + c.length) - Math.max(from, c.start));
  }
  return Math.min(n, to - from);
}

/** The project's end in bars (the last clip's end). */
const endOf = (project: Project) => project.tracks.reduce((e, t) => t.clips.reduce((x, c) => Math.max(x, c.start + c.length), e), 0);

/** How much the automation holds a track back at `bar`: a closed DJ filter (either way) or a volume fade. */
function heldBack(track: Track, bar: number): number {
  const filter = laneValue(laneOf(track, 'filter'), bar) ?? 0;
  const volume = laneValue(laneOf(track, 'volume'), bar) ?? 1;
  return Math.abs(filter) + Math.max(0, 1 - volume);
}

/**
 * The busiest bars of the arrangement, where the mix and the master are measured: most tracks playing, inside a "Drop" marker when
 * there is one, and not where the automation closes a filter or fades out (a build-up has everything playing behind a closed filter).
 */
export function busiestWindow(project: Project, bars = MEASURE_BARS): { from: number; to: number } {
  const end = endOf(project);
  const marks = [...(project.markers ?? [])].sort((a, b) => a.bar - b.bar);
  const inDrop = (at: number) => {
    const m = [...marks].reverse().find((x) => x.bar <= at);
    const next = marks.find((x) => x.bar > at)?.bar ?? Infinity;
    return !!m && /drop/i.test(m.name) && at + bars <= next;
  };
  let best = { from: 0, to: Math.min(bars, Math.max(1, end)), score: -Infinity };
  for (let at = 0; at + bars <= Math.max(bars, end); at += 4) {
    const mid = at + bars / 2;
    const score = project.tracks.reduce((n, t) => {
      const c = coverage(t, at, at + bars) / bars;
      return n + c - (c > 0 ? heldBack(t, mid) : 0);
    }, inDrop(at) ? 1 : 0);
    if (score > best.score + 1e-9) best = { from: at, to: at + bars, score };
  }
  return { from: best.from, to: best.to };
}

/** Where one track is measured: the busiest window when it plays there (at least half), else its own fullest bars; null when it never plays. */
export function trackWindow(track: Track, busiest: { from: number; to: number }, bars = MEASURE_BARS): { from: number; to: number } | null {
  if (coverage(track, busiest.from, busiest.to) >= (busiest.to - busiest.from) / 2) return busiest;
  let best: { from: number; to: number; n: number } | null = null;
  for (const c of track.clips) {
    const from = Math.floor(c.start / 4) * 4;
    const n = coverage(track, from, from + bars);
    if (n > 0 && (!best || n > best.n)) best = { from, to: from + bars, n };
  }
  return best ? { from: best.from, to: best.to } : null;
}

// ------------------------------------------------------------------ master

/** The master chain: a sub-sonic cut, gentle saturation for density, the limiter (gain set by measuring) and the meter on the target. */
export function masterChain(target: LoudnessTarget, limiterGain = 4): Device[] {
  return [
    { ...createDevice('eq', uid()), params: { hp: 25 } },
    { ...createDevice('sat', uid()), params: { mode: 0, drive: 3, out: -2 } },
    { ...createDevice('limiter', uid()), params: { gain: limiterGain, ceiling: MASTER_CEILING } },
    { ...createDevice('meter', uid()), params: { target: target === 'hard' ? 2 : 1 } },
  ];
}

export const withMasterChain = (project: Project, target: LoudnessTarget, limiterGain?: number): Project => ({ ...project, master: { ...project.master, devices: masterChain(target, limiterGain) } });

/** The limiter gain for the next try: moved by the distance to the target (a limiter is not linear, so the caller measures again). */
export function nextLimiterGain(current: number, measured: number, target: number): number {
  if (!Number.isFinite(measured)) return current;
  return Math.round(Math.min(18, Math.max(0, current + (target - measured))) * 2) / 2;
}

/**
 * The master limiter and the safety limiter after it, computed on a render of the mix in front of the limiter: the same curve as the
 * Limiter device (`limitedLevel`) and the master's soft limiter. Loudness and peak of the result.
 */
export function limitAndMeasure(channels: Float32Array[], sampleRate: number, gainDb: number, ceilingDb: number): { lufs: number; peakDb: number } {
  const g = Math.pow(10, gainDb / 20);
  const c = Math.pow(10, ceilingDb / 20);
  let peak = 0;
  const out = channels.map((x) => {
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) {
      y[i] = softLimit(softLimit(x[i] * g) * c);
      peak = Math.max(peak, Math.abs(y[i]));
    }
    return y;
  });
  return { lufs: lufsOf(out, sampleRate), peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
}

/** The limiter gain (0..18 dB in half dB) that brings the mix closest to `goal` LUFS: louder is monotonic, so a bisection finds it. */
export function findLimiterGain(channels: Float32Array[], sampleRate: number, ceilingDb: number, goal: number): { gain: number; lufs: number; peakDb: number } {
  let lo = 0;
  let hi = 36; // half dB steps
  const at = (step: number) => ({ gain: step / 2, ...limitAndMeasure(channels, sampleRate, step / 2, ceilingDb) });
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (at(mid).lufs < goal) lo = mid;
    else hi = mid;
  }
  const a = at(lo);
  const b = at(hi);
  return Math.abs(a.lufs - goal) <= Math.abs(b.lufs - goal) ? a : b;
}

/** The master's last limiter (the one the loudness is set on). */
export const masterLimiter = (project: Project): Device | undefined => [...(project.master?.devices ?? [])].reverse().find((d) => d.type === 'limiter');
