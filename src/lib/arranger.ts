import { SUGGESTED_PRESET, applyPreset, presetById } from '../audio/presets';
import { sampleLengthBars } from '../audio/timing';
import type { Clip, Note, Project, Sample, Track } from '../types';
import { TEMPO_WINDOW, isMaterial, type Kit } from './kit';
import { addOctave, breakdown } from './noteTools';
import { clipPitchFor, pitchText, pitchToKey } from './keyFit';
import { isFinishedKick, isLowEnd } from './kickKind';
import { isRecording, keyPitch, keysFit } from './libraryFilter';
import { withMarkers } from './markers';
import { drumHitOf, hitClips, isOneShot, sampleBars } from './oneShots';
import { sampleTypeOf } from './sampleType';
import { generatePattern, seededRandom, type PatternStyle } from './patterns';
import { createMidiClip, createTrack, projectHarmony, trackKind, trackSynth, uid } from './project';
import { SNARE_TRACK, rollClips, type SnareRoll } from './snareRoll';
import { vocalPlacements } from './vocalArrange';

// The arranger: from the tracks and the library it lays out a whole hard techno track (intro, build, drop, break,
// second build and drop, outro) with clips, MIDI grooves and automation. Rule based and seeded: the same seed gives
// the same arrangement, "Neu würfeln" a different one. Pure, so it is tested; the panel only calls `arrange`.

export type SectionId = 'intro' | 'build' | 'drop' | 'break' | 'build2' | 'drop2' | 'outro';

export interface Section {
  id: SectionId;
  label: string;
  /** Bar where it starts (0-based) and its length in bars. */
  start: number;
  bars: number;
  /** Roles that stay silent in this section (from an AI plan: "no bass in the break"). */
  mute?: Role[];
}

export type ArrangeLength = 64 | 128;

const LABELS: Record<SectionId, string> = { intro: 'Intro', build: 'Build-up', drop: 'Drop', break: 'Break', build2: 'Build-up 2', drop2: 'Drop 2', outro: 'Outro' };
const SHAPE: Record<ArrangeLength, [SectionId, number][]> = {
  128: [['intro', 16], ['build', 16], ['drop', 32], ['break', 16], ['drop2', 32], ['outro', 16]],
  64: [['intro', 8], ['build', 8], ['drop', 16], ['break', 8], ['drop2', 16], ['outro', 8]],
};
// The second build is the last quarter of the break: the section list above keeps break whole, build2 is derived.

/** The sections of the arrangement, in order, with their positions. */
export function sectionsFor(length: ArrangeLength): Section[] {
  const out: Section[] = [];
  let at = 0;
  for (const [id, bars] of SHAPE[length]) {
    if (id === 'break') {
      const tail = Math.max(4, bars / 4);
      out.push({ id: 'break', label: LABELS.break, start: at, bars: bars - tail }, { id: 'build2', label: LABELS.build2, start: at + bars - tail, bars: tail });
    } else {
      out.push({ id, label: LABELS[id], start: at, bars });
    }
    at += bars;
  }
  return out;
}

export type Role = 'drums' | 'bass' | 'lead' | 'pad' | 'kickLoop' | 'topLoop' | 'synthLoop' | 'vocal' | 'layer';

/** What a track does in the arrangement, judged from its kind, instrument and category; undefined for a track the arranger leaves alone. */
export function roleOf(track: Track): Role | undefined {
  if (track.reference || track.built === 'fx') return undefined;
  // Percussion and rides are extra layers that only play in the drops (Karl: "percussion and rides as extra layers in the drops").
  if (track.built === 'perc' || track.built === 'ride' || track.sampleType === 'perc' || track.sampleType === 'ride') return ownMaterial(track) ? 'layer' : undefined;
  if (trackKind(track) === 'audio') {
    if (track.category === 'kick') return 'kickLoop';
    if (track.category === 'top') return 'topLoop';
    if (track.category === 'synth') return 'synthLoop';
    if (track.category === 'vocal') return 'vocal';
    // Tracks of no category (an upload, a stem, a new "Audio" track) are read from their name; an unnamed one with a loop on it plays like a synth loop.
    if (/vocal|vox|voice|stimme|acapella/i.test(track.name)) return 'vocal';
    if (/kick|bass|rumble/i.test(track.name)) return 'kickLoop';
    if (/top|hat|perc|groove|drum|shaker|clap/i.test(track.name)) return 'topLoop';
    if (/fx|impact|riser|crash|sweep|snare build/i.test(track.name)) return undefined; // effect tracks keep their single hits
    return ownMaterial(track) ? 'synthLoop' : undefined;
  }
  const synth = trackSynth(track);
  // A 909 groove named as a top loop (the track builder's "Top Loop 909", no kick in it) plays like a top loop.
  if (synth.wave === 'kit909') return ownMaterial(track) && /top|perc|groove/i.test(track.name) ? 'topLoop' : 'drums';
  // A Kick Builder is a kick: its own pattern plays like the kick loop, and an empty one gets no generated melody.
  if (synth.wave === 'kickbuilder') return ownMaterial(track) ? 'kickLoop' : undefined;
  if (synth.wave === 'kick' || synth.wave === 'noise' || synth.wave === 'sample') {
    // A single drum sound (synth kick, noise hat, a sampler with a kick or hat): arranged only with the notes the user wrote for it.
    // An empty sampler named as a melody instrument (the track builder's "Synth Sampler") gets a generated lead.
    if (!ownMaterial(track)) return synth.wave === 'sample' && /synth|lead|stab|melod|rave/i.test(track.name) ? 'lead' : undefined;
    if (synth.wave === 'kick' || /kick|bd|bass ?drum/i.test(track.name)) return 'kickLoop';
    return /pad|chord|lead|synth|stab|vox|vocal/i.test(track.name) ? 'lead' : 'topLoop';
  }
  const category = presetById(synth.preset)?.category;
  if (category === 'Bass' || /bass|rumble|reese/i.test(track.name)) return 'bass';
  if (category === 'Pad' || /pad|chord/i.test(track.name)) return 'pad';
  return 'lead';
}

/** Which spans (bar offsets inside the section) a role plays in, as fractions [from, to] of the section; missing = silent. */
const SPANS: Record<Role, Partial<Record<SectionId, [number, number]>>> = {
  // The kick runs to the end of the outro: a DJ mixes the next tune in over it (it used to stop with a quarter of the outro left: silence).
  drums: { intro: [0, 1], build: [0, 1], drop: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 1] },
  kickLoop: { intro: [0, 1], build: [0, 1], drop: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 1] },
  bass: { build: [0.5, 1], drop: [0, 1], build2: [0.5, 1], drop2: [0, 1], outro: [0, 0.5] },
  topLoop: { intro: [0.5, 1], build: [0, 1], drop: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 0.5] },
  synthLoop: { build: [0.5, 1], drop: [0, 1], break: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 0.5] },
  lead: { build: [0.5, 1], drop: [0, 1], break: [0, 1], build2: [0, 1], drop2: [0, 1] },
  pad: { build: [0.5, 1], break: [0, 1], build2: [0, 1], outro: [0, 0.5] },
  vocal: { break: [0.25, 1], drop: [0.25, 0.75], drop2: [0, 0.5] },
  layer: { drop: [0, 1], drop2: [0, 1] },
};

/** The generator style for a MIDI role in a section (kit grooves for the drums). */
function styleFor(role: Role, section: SectionId, track: Track, styles: ArrangeStyles = {}): PatternStyle | undefined {
  const drop = section === 'drop' || section === 'drop2';
  if (role === 'drums' && drop && styles.drums) return styles.drums;
  if (role === 'bass' && styles.bass) return styles.bass;
  // Schranz: the riff hammers in builds and drops, the break gets the big rework melody (Karl's playlist is full of Schranz reworks).
  if (role === 'lead' && styles.lead === 'schranz' && section === 'break') return 'rework';
  if (role === 'lead' && styles.lead && section !== 'break') return styles.lead;
  if (role === 'drums') return section === 'intro' || section === 'outro' ? 'kit-minimal' : section === 'build' || section === 'build2' ? 'kit-rolling' : 'kit-techno';
  const wanted = (Object.entries(SUGGESTED_PRESET).find(([, id]) => id === trackSynth(track).preset)?.[0] ?? undefined) as PatternStyle | undefined;
  if (role === 'bass') return section === 'drop2' ? 'reese' : wanted && ['rumble', 'offbeat', 'reese', 'acid'].includes(wanted) ? wanted : 'rumble';
  if (role === 'pad') return 'pad';
  if (role === 'lead') {
    // One hook that comes back in every drop (a hook is what people remember), a rolling arp in the builds, a calmer hook in the break.
    return section === 'build' || section === 'build2' ? 'rollarp' : 'hook';
  }
  return undefined;
}

/** A snare roll for the last bar before a drop: 16ths getting louder. */
function snareRoll(): Note[] {
  return Array.from({ length: 16 }, (_, i) => ({ pitch: 38, start: i / 16, length: 1 / 16, velocity: Math.round((0.3 + (i / 15) * 0.7) * 100) / 100 }));
}

/**
 * Library samples that fit a role: right category, tempo within `TEMPO_WINDOW` BPM of the project (or unknown), key that mixes. The kick
 * is only a **finished kick loop or shot** (a kick punch, a rumble or a bass is no kick), and a bass or rumble is no synth loop.
 */
export function candidates(samples: Sample[], category: Sample['category'], project: Pick<Project, 'bpm' | 'key'>): Sample[] {
  // Recordings are never picked: a take recorded onto the kick track carries its category and the project tempo, but it is no kick loop.
  const fits = samples.filter((s) => (category === 'kick' ? isFinishedKick(s) : s.category === category) && (category !== 'synth' || !isLowEnd(s)) && !isRecording(s) && isMaterial(s) && (!s.bpm || Math.abs(s.bpm - project.bpm) <= TEMPO_WINDOW) && (category === 'kick' || category === 'top' || keysFit(s.key, project.key)));
  return fits.sort((a, b) => Math.abs((a.bpm ?? project.bpm) - project.bpm) - Math.abs((b.bpm ?? project.bpm) - project.bpm) || a.name.localeCompare(b.name));
}

/** Pattern styles a plan may pick: bass and lead everywhere they play, drums for the drops. */
export interface ArrangeStyles {
  bass?: 'rumble' | 'offbeat' | 'reese' | 'acid';
  lead?: 'hook' | 'rollarp' | 'screech' | 'trance' | 'hypnotic' | 'arp' | 'prog' | 'stabs' | 'rave' | 'schranz' | 'rework';
  drums?: 'kit-techno' | 'kit-rolling' | 'kit-minimal' | 'kit-schranz' | 'kit-baile';
}

/** A one-off sound (impact, riser ...) from the library on its own audio track, placed at one bar. */
export type FxKind = 'impact' | 'riser' | 'downlifter' | 'crash' | 'other';
export interface FxHit {
  kind: FxKind;
  /** 0-based bar where the sound starts. */
  bar: number;
  /** Clip length in bars; default: the sample's own length. */
  length?: number;
  /** Name of the audio track it goes on (an existing track of that name is reused); default by kind. */
  track?: string;
  /** Words to look for in the library sample names, best first. */
  search?: string[];
  /** A library sample the user (or the AI) named; matched loosely against the sample names. */
  sample?: string;
  /** A key the sound must be in ("F minor"): samples known to be in another key are never picked. */
  key?: string;
}

export const FX_KINDS: FxKind[] = ['impact', 'riser', 'downlifter', 'crash', 'other'];
export const FX_TRACK: Record<FxKind, string> = { impact: 'Impact FX', riser: 'Riser FX', downlifter: 'Downlifter FX', crash: 'Crash FX', other: 'FX' };
const FX_WORDS: Record<FxKind, string[]> = {
  impact: ['impact', 'hit', 'boom', 'slam', 'downhit', 'drop'],
  riser: ['riser', 'rise', 'uplifter', 'uplift', 'sweep', 'build', 'swell', 'tension'],
  downlifter: ['downlifter', 'downlift', 'fall', 'down', 'reverse'],
  crash: ['crash', 'cymbal'],
  other: ['fx', 'effect', 'noise', 'texture', 'atmos'],
};

/**
 * Names that mean the same sound in packs (an "Uplifter" is a riser, a "Boom" an impact): searched after the user's own words, so
 * "riser" finds "SMPL_HBVC_160_FX_Uplifter". Narrow on purpose ("hit" or "drop" would find kicks and vocal phrases).
 */
const FX_SYNONYMS: Record<FxKind, string[]> = {
  impact: ['impact', 'boom', 'downhit', 'slam'],
  riser: ['riser', 'uplifter', 'uplift', 'upsweep'],
  downlifter: ['downlifter', 'downlift', 'downsweep'],
  crash: ['crash', 'cymbal'],
  other: [],
};

/** "fmin", "f", "c#min", "bbmoll": the name of a key, not of a sound. */
export const isKeyWord = (w: string) => /^[a-g][#b]?(m|min|minor|maj|major|moll|dur)?$/.test(w) && w.length <= 7;

const plain = (v: string) => v.toLowerCase().replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^a-z0-9äöüß]+/g, ' ').trim();

/**
 * The library sample for an effect: a sample named by the plan (loosely matched), else the best match for the plan's search
 * words and the kind's own words in the name and folder. Short one-shots win for hits; vocals never. Any of the best ones is
 * picked, so rolling again changes the sound.
 */
export function findFxSample(samples: Sample[], hit: Pick<FxHit, 'kind' | 'search' | 'sample' | 'key'>, rand: () => number = () => 0): Sample | undefined {
  // The category is only a guess made at import (Karl's "Impact Shots" came in as vocals): when the user's words or a name are given
  // every sample counts; vocals are left out only for the fallback by the kind's typical words.
  const wantedWords = (hit.search ?? []).map(plain).filter((w) => w && !isKeyWord(w));
  const wantedKey = keyPitch(hit.key);
  // Never a stem, a render, a take or a generated vocal (Karl's riser and impact were two AI vocals whose names held a word of his text).
  const material = samples.filter(isMaterial);
  const usable = wantedWords.length || hit.sample ? material : material.filter((x) => x.category !== 'vocal');
  const named = hit.sample ? plain(hit.sample) : '';
  if (named.length >= 3) {
    const exact = usable.find((x) => plain(x.name) === named);
    if (exact) return exact;
    const loose = usable.filter((x) => plain(x.name).includes(named) || named.includes(plain(x.name))).sort((a, b) => a.name.length - b.name.length);
    if (loose.length) return loose[0];
  }
  // The user's own words decide (the first one most); the kind's typical words are only a fallback when there are none, so a sound
  // that does not match what was asked for is never picked: no match means "not found".
  const words = wantedWords.length ? [...new Set([...wantedWords, ...FX_SYNONYMS[hit.kind]])] : FX_WORDS[hit.kind];
  const oneShot = hit.kind === 'impact' || hit.kind === 'crash';
  const scored = usable
    .map((x) => {
      // Whole words (a word may continue: "impact" finds "Impacts"), so "hit" does not match "white" and "fx" not "fxx".
      const tokens = plain(`${x.name} ${x.folder ?? ''} ${x.category ?? ''}`).split(' ');
      const has = (w: string) => tokens.some((t) => t === w || (w.length >= 4 && t.startsWith(w)));
      const score = words.reduce((n, w, i) => n + (has(w) ? (i === 0 ? 3 : 1) : 0), 0);
      // A wanted key: a sample known to be in another key is out, one in the key wins.
      const have = wantedKey ? keyPitch(x.key) : null;
      if (wantedKey && have && (have.root !== wantedKey.root || (have.mode && wantedKey.mode && have.mode !== wantedKey.mode))) return { x, score: 0 };
      const keyBonus = wantedKey && have ? 2 : 0;
      return { x, score: score ? score + keyBonus + (oneShot && !x.bpm ? 0.5 : 0) - (x.duration && x.duration > 12 ? 1 : 0) : 0 };
    })
    .filter((e) => e.score >= 1)
    .sort((a, b) => b.score - a.score || (a.x.duration ?? 99) - (b.x.duration ?? 99));
  if (!scored.length) return undefined;
  // Every sound that scores as well (not the first three by name): the whole library gets its turn.
  const top = scored.filter((e) => e.score >= scored[0].score - 0.25);
  return top[Math.floor(rand() * top.length)].x;
}

export interface ArrangeOptions {
  /** The fixed shape to use when no `sections` are given (default 128 bars). */
  length?: ArrangeLength;
  /** A custom structure (an AI plan) instead of the fixed shape of `length`. */
  sections?: Section[];
  styles?: ArrangeStyles;
  /** Which missing roles to add (default: all of drums, bass, lead and pad). */
  addRoles?: Role[];
  seed: number;
  /** Add 909 drums, bass and lead tracks where the project has none. */
  addMissingTracks: boolean;
  /** One-off effect sounds from the library, each on an audio track of its own. */
  fx?: FxHit[];
  /** Place only `fx` and leave everything else of the project untouched (a request like "an impact at bar 65"). */
  fxOnly?: boolean;
  /** The sound kit (kit.ts): empty audio tracks of a category get exactly its sample instead of the best library candidate. */
  kit?: Kit;
  /** Snare builds into the drops, made from a snare sample (the library had no ready-made snare build): on the "Snare Build" track. */
  rolls?: SnareRoll[];
  /** Lyric parts (line counts). When set, the vocal plays those parts instead of its fixed spans. */
  lyricParts?: { lines: number }[];
}

export interface ArrangeResult {
  project: Project;
  sections: Section[];
  /** Tracks that were added, and audio roles that had no sample in the library. */
  added: string[];
  missingSamples: string[];
  /** The effects that were placed (bar is 1-based, as shown) and those without a matching library sample. */
  fx: { track: string; bar: number; sample: string; bars: number }[];
  fxMissing: string[];
  /** The user's own melodic loops whose key (from the name) does not mix with the project key: "Vocals (D# minor)". */
  offKey: string[];
  /** Tracks whose samples were pitched into the project key: "Vocals (D minor +3)". */
  pitched: string[];
  /** The snare builds that were made from a snare sample (bar is 1-based, as shown). */
  rolls: { track: string; bar: number; bars: number; sample: string }[];
}

/** The tracks the arranger adds where a role is missing, with fader levels that sit together (no bass: Karl's kick samples carry the low end). */
const MISSING: { role: Role; name: string; preset: string; category: Track['category']; volume: number }[] = [
  { role: 'drums', name: 'Drums 909', preset: 'kit-909', category: 'kick', volume: 0.9 },
  { role: 'lead', name: 'Lead', preset: 'supersaw', category: 'synth', volume: 0.75 },
  { role: 'pad', name: 'Pad', preset: 'warm-pad', category: 'synth', volume: 0.6 },
];

/**
 * The material the user put on a track: its first clip that plays (a loop, a vocal phrase, a MIDI pattern). The arranger repeats it over the
 * sections instead of replacing it with a library sample or a generated pattern: Karl brings his own loops, the arrangement is about where they play.
 */
export function ownMaterial(track: Track): Clip | undefined {
  // A microphone take on a drum track (Karl's "Aufnahme" on "Kick + Bass" was repeated as the kick) is not a groove to repeat.
  const drums = trackKind(track) === 'audio' && (track.category === 'kick' || track.category === 'top');
  const playing = track.clips.filter((c) => !c.muted && (c.notes ? c.notes.length > 0 : !!c.sampleId && !(drums && c.sampleId.startsWith('rec:'))) && c.length > 0);
  return playing.sort((a, b) => a.start - b.start)[0];
}

/**
 * The key of the user's own melodic material (a synth loop, else any other own non-drum loop) when its name gave one: generated MIDI
 * parts must play in it, or they clash with the loop ("the MIDI melody is not in key"). Undefined when no such loop has a known key.
 */
export function materialKey(project: Project, samples: Sample[]): string | undefined {
  const rank = (t: Track) => (roleOf(t) === 'synthLoop' ? 0 : roleOf(t) === 'vocal' ? 1 : 2);
  const melodic = project.tracks.filter((t) => trackKind(t) === 'audio' && ['synthLoop', 'vocal'].includes(roleOf(t) ?? '')).sort((a, b) => rank(a) - rank(b));
  for (const t of melodic) {
    const own = ownMaterial(t);
    const key = own && samples.find((s) => s.id === own.sampleId)?.key;
    if (key) return key;
  }
  return undefined;
}

/** The sample of the user's own synth loop (the first melodic audio track with material), for measuring its key. */
export function materialSampleId(project: Project): string | undefined {
  for (const t of project.tracks) {
    if (trackKind(t) !== 'audio' || roleOf(t) !== 'synthLoop') continue;
    const own = ownMaterial(t);
    if (own?.sampleId) return own.sampleId;
  }
  return undefined;
}

/** Copies of `source` laid end to end from `start` over `length` bars; the last one is cut to fit. */
export function tile(source: Clip, start: number, length: number): Clip[] {
  const unit = Math.max(0.25, source.length);
  const out: Clip[] = [];
  for (let at = 0; at < length - 1e-6; at += unit) out.push({ ...source, id: uid(), start: start + at, length: Math.min(unit, length - at) });
  return out;
}

/** The kick and the bass always stop this many bars before a drop. One bar, every time: it does not depend on the seed. */
export const KICK_GAP = 1;

/** Where a drop of 32 bars or more changes: the second half starts here. */
export const DROP_TURN = 16;

/** The other drum kit for the second half of a long drop. Fixed pairs, so the same style always flips the same way. */
export function altDrums(style: ArrangeStyles['drums'] | undefined): NonNullable<ArrangeStyles['drums']> {
  switch (style) {
    case 'kit-rolling':
      return 'kit-techno';
    case 'kit-schranz':
      return 'kit-rolling';
    case 'kit-minimal':
      return 'kit-techno';
    case 'kit-baile':
      return 'kit-techno';
    default:
      return 'kit-rolling';
  }
}

export interface EnergyPiece {
  start: number;
  length: number;
  /** The second half of a long drop: drums play the other kit. */
  alt: boolean;
}

/**
 * A drop of 32 bars or more changes at bar 16, without automation. The drums switch kit for the second half, and the top
 * loop drops out there (the kick and the bass stay, so the second half hits harder). Shorter drops play straight through.
 */
export function energyPieces(role: Role, sec: Section, ranges: { start: number; length: number }[]): EnergyPiece[] {
  const turn = (sec.id === 'drop' || sec.id === 'drop2') && sec.bars >= 32 ? sec.start + DROP_TURN : null;
  if (turn === null) return ranges.map((r) => ({ ...r, alt: false }));
  const out: EnergyPiece[] = [];
  for (const r of ranges) {
    const end = r.start + r.length;
    if (end <= turn + 1e-9 || r.start >= turn - 1e-9) {
      out.push({ ...r, alt: r.start >= turn - 1e-9 });
      continue;
    }
    if (role === 'topLoop') {
      if (turn - r.start >= 1) out.push({ start: r.start, length: turn - r.start, alt: false });
      continue;
    }
    if (role === 'drums') {
      if (turn - r.start >= 1) out.push({ start: r.start, length: turn - r.start, alt: false });
      if (end - turn >= 1) out.push({ start: turn, length: end - turn, alt: true });
      continue;
    }
    out.push({ ...r, alt: false });
  }
  return out.filter((p) => p.length >= 1);
}

/**
 * Where a role's span in a section really plays, like in Karl's sets: kick and bass stop one bar before a drop (the classic pre-drop
 * gap, the drop hits harder), and a vocal in a drop comes as 4-bar chops at the start of every 8-bar phrase (call and response) instead
 * of one loop running through. A vocal placed from lyric parts (`lyric`) keeps its phrase instead of being chopped. Everything else
 * plays its whole span.
 */
export function playRanges(role: Role, sections: Section[], index: number, start: number, length: number, lyric = false): { start: number; length: number }[] {
  const sec = sections[index];
  const next = sections[index + 1];
  const intoDrop = !!next && (next.id === 'drop' || next.id === 'drop2') && start + length >= next.start;
  if ((role === 'kickLoop' || role === 'bass') && intoDrop && length >= 4) return [{ start, length: Math.max(1, length - KICK_GAP) }];
  if (!lyric && role === 'vocal' && (sec.id === 'drop' || sec.id === 'drop2') && length > 4) {
    const out: { start: number; length: number }[] = [];
    for (let at = 0; at < length; at += 8) out.push({ start: start + at, length: Math.min(4, length - at) });
    return out;
  }
  return [{ start, length }];
}

/** The vocal span from lyric parts, as fractions of the section; null when the vocal keeps its fixed spans. */
function lyricSpan(role: Role, index: number, map: Map<number, [number, number]> | null): [number, number] | undefined | null {
  if (role !== 'vocal' || !map) return null;
  return map.get(index);
}

/** The clips of one track: a span per section it plays in. */
function clipsFor(role: Role, track: Track, sections: Section[], project: Project, samples: Sample[], rand: () => number, seed: number, kickLoop: boolean, styles?: ArrangeStyles, kit?: Kit, lyricMap: Map<number, [number, number]> | null = null): { clips: Clip[]; missing: boolean } {
  const clips: Clip[] = [];
  const { root, scale, progression } = projectHarmony(project);
  // A drum one-shot (a single kick, clap or hat) is played on the beat grid, one clip per hit: looped over a long clip it would repeat
  // at its own short length, a roll instead of a groove.
  const drumRole = role === 'kickLoop' || role === 'topLoop';
  const hitOf = (s: Sample | undefined) => (drumRole && s && isOneShot(s, project.bpm) ? drumHitOf(s.name, role === 'kickLoop' ? 'kick' : 'hat') : undefined);
  const own = ownMaterial(track);
  if (own) {
    const ownSample = own.notes ? undefined : samples.find((s) => s.id === own.sampleId);
    const hit = hitOf(ownSample);
    sections.forEach((sec, i) => {
      const fromLyrics = lyricSpan(role, i, lyricMap);
      const span = fromLyrics === null ? SPANS[role][sec.id] : fromLyrics;
      if (!span || sec.mute?.includes(role)) return;
      const from = sec.start + Math.round(span[0] * sec.bars);
      const bars = Math.round((span[1] - span[0]) * sec.bars);
      if (bars < 1) return;
      const ranges = energyPieces(role, sec, playRanges(role, sections, i, from, bars, fromLyrics !== null));
      for (const { start, length } of ranges) clips.push(...(hit && ownSample ? hitClips(own, hit, start, length, sampleBars(ownSample, project.bpm)) : tile(own, start, length)));
    });
    return { clips, missing: false };
  }
  let sample: Sample | undefined;
  const fromKit = trackKind(track) === 'audio' && track.category !== 'other' ? kit?.[track.category] : undefined;
  if (fromKit) sample = fromKit;
  // With a kit the kit alone decides: a part it has none for stays empty (its candidates were checked and found wanting).
  else if (kit && trackKind(track) === 'audio' && track.category !== 'other') return { clips, missing: true };
  else if (trackKind(track) === 'audio') {
    const pool = candidates(samples, track.category, project);
    // Loops first; drum tracks take a one-shot only when there is no loop (a top track then prefers a hat to a clap).
    const loops = pool.filter((s) => !isOneShot(s, project.bpm));
    const shots = drumRole ? pool.filter((s) => isOneShot(s, project.bpm)).sort((a, b) => Number(drumHitOf(b.name, 'kick') === 'hat') - Number(drumHitOf(a.name, 'kick') === 'hat')) : [];
    const usable = loops.length ? loops : shots;
    // Any loop about as near in tempo as the nearest one (within 3 BPM of it), over the whole library: "Neu würfeln" changes the pick
    // without leaving the tempo, and no pack wins because its file names start first in the alphabet.
    const away = (s: Sample) => Math.abs((s.bpm ?? project.bpm) - project.bpm);
    const near = usable.filter((s) => away(s) <= away(usable[0]) + 3);
    // A top loop is a tops or groove loop when there is one (a hats-only, percussion or ride loop is a layer), and favourites go first.
    const tops = track.category === 'top' ? near.filter((s) => ['top', 'groove'].includes(sampleTypeOf(s) ?? 'top')) : near;
    const fitting = tops.length ? tops : near;
    const favs = fitting.filter((s) => s.favorite);
    const from = favs.length ? favs : fitting;
    sample = from.length ? from[Math.floor(rand() * from.length)] : undefined;
    if (!sample) return { clips, missing: true };
  }
  const sampleHit = hitOf(sample);
  for (const [i, sec] of sections.entries()) {
    const fromLyrics = lyricSpan(role, i, lyricMap);
    const span = fromLyrics === null ? SPANS[role][sec.id] : fromLyrics;
    if (!span || sec.mute?.includes(role)) continue;
    const from = sec.start + Math.round(span[0] * sec.bars);
    const pieces = energyPieces(role, sec, playRanges(role, sections, i, from, Math.round((span[1] - span[0]) * sec.bars), fromLyrics !== null));
    if (!pieces.length) continue;
    if (sample) {
      for (const r of pieces) {
        if (sampleHit) clips.push(...hitClips({ sampleId: sample.id }, sampleHit, r.start, r.length, sampleBars(sample, project.bpm)));
        else clips.push({ id: uid(), sampleId: sample.id, start: r.start, length: r.length, offset: 0 }); // the sample loops over the clip's whole length
      }
      continue;
    }
    for (const piece of pieces) {
      let style = styleFor(role, sec.id, track, styles);
      if (piece.alt && role === 'drums') style = altDrums(styles?.drums ?? (style as ArrangeStyles['drums']));
      if (!style) continue;
      const { start, length } = piece;
      // Before a drop the drums get a snare roll in the last bar; the drop opens with a crash.
      const rollBar = role === 'drums' && (sec.id === 'build' || sec.id === 'build2') && length >= 2;
      const mainLength = rollBar ? length - 1 : length;
      // A melody is the same hook in every section (it is what the tune is remembered by); the other parts vary per section.
      const hookSeed = role === 'lead' && (style === 'hook' || style === 'rollarp' || style === 'screech' || style === 'schranz' || style === 'rework') ? seed + (style === 'hook' ? 11 : style === 'rollarp' ? 13 : style === 'schranz' ? 19 : style === 'rework' ? 23 : 17) : seed + sec.start * 31 + clips.length + (piece.alt ? 101 : 0);
      let notes = generatePattern(style, { root, bars: mainLength, seed: hookSeed, scale, progression });
      // The break plays the hook's breakdown version (half as fast, held notes): the same melody, but the tension drops before the build.
      if (role === 'lead' && sec.id === 'break' && !['rework', 'pad', 'screech', 'hypnotic'].includes(style)) notes = breakdown(notes, mainLength);
      // The second drop is bigger: the same hook doubled an octave up (down when it already sits high), so drop 2 is not a copy of drop 1.
      if (role === 'lead' && sec.id === 'drop2' && notes.length && !['pad', 'screech', 'hypnotic'].includes(style)) {
        const mid = notes.reduce((a, n) => a + n.pitch, 0) / notes.length;
        notes = addOctave(notes, mid > 74 ? -12 : 12, mainLength);
      }
      if (role === 'drums' && kickLoop) notes = notes.filter((n) => n.pitch !== 36); // a kick loop already carries the kick
      if (role === 'drums' && (sec.id === 'drop' || sec.id === 'drop2') && span[0] === 0 && !piece.alt) notes.push({ pitch: 49, start: 0, length: 1 / 16, velocity: 0.85 });
      clips.push({ ...createMidiClip(start, mainLength), notes });
      if (rollBar) clips.push({ ...createMidiClip(start + mainLength, 1), notes: snareRoll() });
    }
  }
  return { clips, missing: false };
}

/** Puts each effect on an audio track of its own (new, or an existing one of the same name) and says which ones found no sample. */
function placeFx(tracksIn: Track[], project: Project, samples: Sample[], hits: FxHit[], rand: () => number): { tracks: Track[]; added: string[]; fx: ArrangeResult['fx']; fxMissing: string[] } {
  const tracks = [...tracksIn];
  const added: string[] = [];
  const fx: ArrangeResult['fx'] = [];
  const fxMissing: string[] = [];
  for (const hit of hits) {
    const name = hit.track?.trim() || FX_TRACK[hit.kind];
    const found = findFxSample(samples, hit, rand);
    if (!found) {
      fxMissing.push(`${name} (Takt ${hit.bar + 1}, gesucht: ${(hit.search?.length ? hit.search : FX_WORDS[hit.kind]).slice(0, 4).join(', ')})`);
      continue;
    }
    const bars = hit.length ?? (found.duration ? sampleLengthBars(found.duration, project.bpm, found.bpm) : 2);
    const length = Math.max(0.25, Math.min(128, Math.round(bars * 16) / 16));
    // A pitched effect (a riser or impact with a key in its name) sits in the project key like everything else.
    const fitted = clipPitchFor(found, project.bpm, project.key);
    const clip: Clip = { id: uid(), sampleId: found.id, start: hit.bar, length, offset: 0, ...(fitted !== undefined ? { pitch: fitted } : {}) };
    let at = tracks.findIndex((t) => trackKind(t) === 'audio' && t.name.toLowerCase() === name.toLowerCase());
    if (at < 0) {
      tracks.push(createTrack('other', project.sceneCount, name, 'audio'));
      added.push(name);
      at = tracks.length - 1;
    }
    // Rolling again replaces the effect at the same bar and leaves every other clip of the track alone.
    tracks[at] = { ...tracks[at], clips: [...tracks[at].clips.filter((c) => Math.abs(c.start - hit.bar) > 1e-6), clip] };
    fx.push({ track: name, bar: hit.bar + 1, sample: found.name.replace(/\.[a-z0-9]{2,5}$/i, ''), bars: length });
  }
  return { tracks, added, fx, fxMissing };
}

/** Runs of identical consecutive loop clips (same sample, pitch and gain, each a whole number of loops long) as one long clip: it loops itself. */
function mergeRuns(clips: Clip[], loopBars: (c: Clip) => number | undefined): Clip[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const out: Clip[] = [];
  for (const c of sorted) {
    const prev = out[out.length - 1];
    const loop = loopBars(c);
    const loops = prev && loop ? prev.length / loop : 0;
    const same = prev && !prev.notes && !c.notes && prev.sampleId === c.sampleId && prev.pitch === c.pitch && prev.pitch !== undefined && prev.offset === 0 && c.offset === 0 && prev.gainDb === c.gainDb;
    const plain = prev && !prev.fadeIn && !prev.fadeOut && !c.fadeIn && !c.fadeOut && !prev.muted && !c.muted;
    if (prev && same && plain && Math.abs(prev.start + prev.length - c.start) < 1e-6 && loops >= 0.99 && Math.abs(loops - Math.round(loops)) < 0.01 && c.length <= loop! + 1e-6) {
      out[out.length - 1] = { ...prev, length: prev.length + c.length };
    } else out.push(c);
  }
  return out;
}

/**
 * Puts the audio clips of the tracks the arranger lays out in the project's key (keyFit.ts): a sample with a known key gets the `pitch` that
 * brings it there (which also time-stretches it, so a tempo change keeps the key); drum one-shots are left alone. Returns the tracks and
 * the names of the ones that were transposed.
 */
export function fitToKey(tracks: Track[], samples: Sample[], project: Pick<Project, 'bpm' | 'key'>): { tracks: Track[]; pitched: string[] } {
  const byId = new Map(samples.map((x) => [x.id, x]));
  const pitched: string[] = [];
  const out = tracks.map((t) => {
    if (trackKind(t) !== 'audio' || !roleOf(t) || t.frozen) return t;
    let shift: string | undefined;
    const clips = t.clips.map((c) => {
      const sample = c.notes ? undefined : byId.get(c.sampleId);
      if (!sample || !keyPitch(sample.key) || isOneShot(sample, project.bpm)) return c;
      const p = clipPitchFor(sample, project.bpm, project.key);
      if (p === undefined) {
        if (c.pitch === undefined) return c;
        const { pitch: _old, ...rest } = c; // a pitch from an earlier run that is not needed any more
        return rest;
      }
      if (p !== 0) shift ??= `${t.name} (${sample.key} ${pitchText(p)})`;
      return { ...c, pitch: p };
    });
    if (shift) pitched.push(shift);
    const loop = (c: Clip) => {
      const s = byId.get(c.sampleId);
      return s?.duration ? sampleLengthBars(s.duration, project.bpm, s.bpm) : undefined;
    };
    return { ...t, clips: mergeRuns(clips, loop) };
  });
  return { tracks: out, pitched };
}

/** Puts the snare builds (made from a snare sample) on the "Snare Build" track: one short clip per hit, replacing a build already there. */
function placeRolls(tracksIn: Track[], project: Project, samples: Sample[], rolls: SnareRoll[]): { tracks: Track[]; added: string[]; placed: ArrangeResult['rolls'] } {
  const tracks = [...tracksIn];
  const added: string[] = [];
  const placed: ArrangeResult['rolls'] = [];
  for (const roll of rolls) {
    let at = tracks.findIndex((t) => trackKind(t) === 'audio' && t.name.toLowerCase() === SNARE_TRACK.toLowerCase());
    if (at < 0) {
      tracks.push(createTrack('other', project.sceneCount, SNARE_TRACK, 'audio'));
      added.push(SNARE_TRACK);
      at = tracks.length - 1;
    }
    const end = roll.bar + roll.bars;
    tracks[at] = { ...tracks[at], clips: [...tracks[at].clips.filter((c) => c.start < roll.bar - 1e-6 || c.start >= end - 1e-6), ...rollClips(roll)] };
    placed.push({ track: SNARE_TRACK, bar: roll.bar + 1, bars: roll.bars, sample: samples.find((x) => x.id === roll.sampleId)?.name.replace(/\.[a-z0-9]{2,5}$/i, '') ?? 'Snare' });
  }
  return { tracks, added, placed };
}

/**
 * Lays out the arrangement on `project`. A track's own material (its first playing clip) is repeated over the sections its role plays in;
 * empty tracks get a library sample (audio) or a generated pattern (MIDI). The old clips are replaced; tracks keep their instruments and effects (a
 * pump is added to bass, lead and pad when they have none). Missing roles can be added as new MIDI tracks.
 */
export function arrange(project: Project, samples: Sample[], opts: ArrangeOptions): ArrangeResult {
  const rand = seededRandom(opts.seed);
  // Only effects: the arrangement stays exactly as it is (no clips replaced, no tracks added, no markers or loop changed).
  if (opts.fxOnly) {
    const only = placeFx(project.tracks, project, samples, opts.fx ?? [], rand);
    return { project: { ...project, tracks: only.tracks }, sections: [], added: only.added, missingSamples: [], fx: only.fx, fxMissing: only.fxMissing, offKey: [], pitched: [], rolls: [] };
  }
  const sections = opts.sections?.length ? opts.sections : sectionsFor(opts.length ?? 128);
  const end = sections.reduce((e, sec) => Math.max(e, sec.start + sec.bars), 0);
  // Lyric parts replace the fixed vocal spans: each part plays from the start of its section, and the rest of the vocal stays silent.
  const vocalPlaces = opts.lyricParts?.length ? vocalPlacements(sections, opts.lyricParts) : [];
  const lyricMap = vocalPlaces.length ? new Map(vocalPlaces.map((p) => [p.index, [0, p.bars / sections[p.index].bars] as [number, number]])) : null;
  const added: string[] = [];
  const missingSamples: string[] = [];
  let tracks = project.tracks.map((t) => ({ ...t }));

  if (opts.addMissingTracks) {
    const have = new Set(tracks.map(roleOf));
    for (const m of MISSING) {
      if (have.has(m.role) || (opts.addRoles && !opts.addRoles.includes(m.role))) continue;
      const preset = presetById(m.preset);
      if (!preset) continue;
      tracks.push({ ...applyPreset(createTrack(m.category, project.sceneCount, m.name, 'midi'), preset), volume: m.volume });
      added.push(m.name);
    }
  }

  // A kick loop from the library carries the kick: the 909 then leaves its kick pad out.
  const kickLoop = tracks.some((t) => roleOf(t) === 'kickLoop' && (!!ownMaterial(t) || candidates(samples, 'kick', project).length > 0));
  tracks = tracks.map((t) => {
    const role = roleOf(t);
    if (!role) return t;
    const { clips, missing } = clipsFor(role, t, sections, project, samples, rand, opts.seed, kickLoop, opts.styles, opts.kit, lyricMap);
    if (missing) {
      missingSamples.push(t.name);
      return t; // no sample for this track: its clips stay as they were
    }
    let next: Track = { ...t, clips };
    if (['bass', 'lead', 'pad'].includes(role) && !(next.fx?.pump)) next = { ...next, fx: { ...next.fx, pump: role === 'bass' ? 0.6 : 0.45 } };
    return next;
  });

  // Everything in the project key: a sample with a known key that does not play in it is pitched (and merged into long clips, one voice
  // per run instead of one per loop).
  const fitted = fitToKey(tracks, samples, project);
  tracks = fitted.tracks;

  const placed = placeFx(tracks, project, samples, opts.fx ?? [], rand);
  tracks = placed.tracks;
  added.push(...placed.added);
  const { fx, fxMissing } = placed;
  const rolled = placeRolls(tracks, project, samples, opts.rolls ?? []);
  tracks = rolled.tracks;
  added.push(...rolled.added);

  // With the 909 playing the kick, bass, lead and pad pump on its real kick hits (a sidechain) instead of on every beat.
  const drums = !kickLoop ? tracks.find((t) => roleOf(t) === 'drums') : undefined;
  if (drums) tracks = tracks.map((t) => (['bass', 'lead', 'pad'].includes(roleOf(t) ?? '') && t.fx?.pump && !t.fx.pumpFrom ? { ...t, fx: { ...t.fx, pumpFrom: drums.id } } : t));
  // The sections become markers in the ruler, so the structure stays visible.
  const marked = withMarkers({ ...project, tracks, loop: { enabled: false, start: 0, end } }, sections.map((s) => ({ bar: s.start, name: s.label })));
  return { project: marked, sections, added, missingSamples, fx, fxMissing, offKey: offKeyLoops(marked, samples), pitched: fitted.pitched, rolls: rolled.placed };
}

/** Everything `arrange` needs to lay the same sounds out again (a section edit), without rolling a new kit or calling the model. */
export interface ArrangeReplay {
  source: Project;
  samples: Sample[];
  seed: number;
  styles?: ArrangeStyles;
  kit?: Kit;
  fx?: FxHit[];
  rolls?: SnareRoll[];
  addMissingTracks: boolean;
  addRoles?: Role[];
  lyricParts?: { lines: number }[];
  /** A built tune keeps the faders and the master the mix already set. */
  keepMix: boolean;
  /** Transition sounds (impact, riser, snare build) by their sample length, placed again for the sections of the moment. */
  transitions?: Partial<Record<'impact' | 'riser' | 'snare', { name: string; bars: number }>>;
  /** The snare shot a roll was built from, when the library had no ready-made snare build. */
  snareShot?: { id: string; bars: number };
  /** Sections the clips in `mixed` were laid out on, so a later edit can move the vocal with them. */
  laid?: Section[];
  /** The vocal track of a built tune. Its paid clips are kept across a section edit. */
  vocalTrackId?: string;
}

/** Copies the mix (faders, mute, devices, master) onto a freshly laid-out project, and keeps reference tracks the new layout does not rebuild. */
export function withMix(next: Project, mixed: Project): Project {
  const byId = new Map(mixed.tracks.map((t) => [t.id, t]));
  const tracks = next.tracks.map((t) => {
    const old = byId.get(t.id);
    if (!old) return t;
    return { ...t, volume: old.volume, muted: old.muted, solo: old.solo, devices: old.devices, fx: old.fx, groupId: old.groupId };
  });
  const extra = mixed.tracks.filter((t) => t.reference && !tracks.some((x) => x.id === t.id));
  return { ...next, master: mixed.master, tracks: [...tracks, ...extra] };
}

/** Lays the same sounds out on new sections. One call, so the editor's apply is one undo step. */
export function replayArrange(replay: ArrangeReplay, sections: Section[], mixed?: Project): ArrangeResult {
  const result = arrange(replay.source, replay.samples, {
    seed: replay.seed,
    sections,
    styles: replay.styles,
    kit: replay.kit,
    fx: replay.fx,
    rolls: replay.rolls,
    addMissingTracks: replay.addMissingTracks,
    addRoles: replay.addRoles,
    lyricParts: replay.lyricParts,
  });
  return replay.keepMix && mixed ? { ...result, project: withMix(result.project, mixed) } : result;
}

/** Own melodic loops (synth, vocal) whose known key does not mix with the project key: they stay (the user's choice), but are named. */
export function offKeyLoops(project: Project, samples: Sample[]): string[] {
  const out: string[] = [];
  for (const t of project.tracks) {
    if (trackKind(t) !== 'audio' || !['synthLoop', 'vocal'].includes(roleOf(t) ?? '')) continue;
    const own = ownMaterial(t);
    const key = own?.sampleId ? samples.find((x) => x.id === own.sampleId)?.key : undefined;
    // A loop the arranger pitched into the key is in key; one that still needs a shift (pitched by hand, or not touched) is named.
    if (key && pitchToKey(key, project.key) !== (own?.pitch ?? 0) && !keysFit(key, project.key)) out.push(`${t.name} (${key})`);
  }
  return out;
}

