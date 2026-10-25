import type { Note, Project, Sample, Track } from '../types';
import type { PlanSection, PlanSectionType } from './arrangePlan';
import type { Role } from './arranger';
import { CATEGORY_COLORS, createTrack, uid } from './project';

// Reference tunes for "Track bauen" (Karl's way of working: "find 2-3 ref tunes, take them as inspiration how to structure the tune
// and what sounds go where, then start my tune"). A finished tune (the whole mix, no stems needed) is read bar by bar: does the kick
// play, do hats play, is it at full energy; from that its sections (intro, build, drop, break, outro) and which parts are left out.
// The structures go to Gemini (or one is taken as it is), and the tunes sit muted on top of the project to compare, like in Ableton.
// Pure, so it is tested; the audio side is refRun.ts.

export interface MixBars {
  /** Per bar: the kick plays (at least two kicks), hats play, the tune is at full energy. */
  kick: boolean[];
  hats: boolean[];
  full: boolean[];
}

const percentile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
};

/**
 * Kick and bass fill per bar from the low band (< 150 Hz) of the mix. A transcript's kick onsets fail on hard techno: with a rumble
 * between the kicks the kick rises too little against the loudest kicks of the tune. So each beat is judged on its own: a kick is a jump
 * at the beat line, the peak up to 60 ms after it at least 30 % above the level right before it (a rumble that rings through the beat
 * does not jump; ~1.4x peak over median was all a rumble left, measured on a synthetic drop). The fill is the bar's median level: a kick alone decays and leaves it low, a
 * rumble or bass between the kicks keeps it up.
 */
export function lowBand(low: Float32Array, sampleRate: number, bpm: number, offsetSec: number): { kick: boolean[]; fill: number[] } {
  // envelope: rectified and smoothed (~4 ms), read every 2 ms
  const a = 1 - Math.exp(-1 / (0.004 * sampleRate));
  const hop = Math.max(1, Math.round(sampleRate * 0.002));
  const env: number[] = [];
  let e = 0;
  for (let i = 0; i < low.length; i++) {
    e += a * (Math.abs(low[i]) - e);
    if (i % hop === 0) env.push(e);
  }
  const perSec = sampleRate / hop;
  const beatLen = (60 / bpm) * perSec;
  const first = offsetSec * perSec;
  const bars = Math.max(0, Math.ceil((env.length - first) / (beatLen * 4)));
  const loud = percentile(env, 0.99);
  const median = (v: number[]) => percentile(v, 0.5);
  const kick: boolean[] = [];
  const fill: number[] = [];
  for (let b = 0; b < bars; b++) {
    let kicks = 0;
    const barVals: number[] = [];
    for (let beat = 0; beat < 4; beat++) {
      const from = Math.round(first + (b * 4 + beat) * beatLen);
      const to = Math.min(env.length, Math.round(from + beatLen));
      if (to - from < 4) continue;
      barVals.push(...env.slice(from, to));
      // the jump at the beat: the peak from just before the beat line to 60 ms after it, against the level right before it
      const ms = (v: number) => Math.round((v / 1000) * perSec);
      const pre = env.slice(Math.max(0, from - ms(25)), Math.max(1, from - ms(8)));
      const before = pre.length ? pre.reduce((n, v) => n + v, 0) / pre.length : 0;
      const peak = Math.max(...env.slice(Math.max(0, from - ms(8)), Math.min(env.length, from + ms(60))));
      if (peak > loud * 0.1 && peak - before >= 0.3 * peak) kicks++;
    }
    kick.push(kicks >= 2);
    fill.push(barVals.length ? median(barVals) : 0);
  }
  return { kick, fill };
}

/** The flags of every bar: kick and bass fill from `lowBand`, hats from a drum transcript of the mix (hat 42; `start` in bars from bar 1), level per bar. */
export function mixBars(notes: Note[], levels: number[], low: { kick: boolean[]; fill: number[] }): MixBars {
  const bars = levels.length;
  const hats = new Array<number>(bars).fill(0);
  for (const x of notes) if (x.pitch === 42 && Math.floor(x.start) < bars) hats[Math.floor(x.start)]++;
  const loud = percentile(levels, 0.9);
  const filled = percentile(low.fill, 0.9);
  return {
    kick: levels.map((_, i) => !!low.kick[i]),
    hats: hats.map((h) => h >= 2),
    // full energy: the low end is filled between the kicks (a rumble, a bass), or the bar is nearly as loud as the loudest part
    full: levels.map((v, i) => (filled > 0 && (low.fill[i] ?? 0) >= filled * 0.4) || (loud > 0 && v >= loud * 0.85)),
  };
}

const PHRASE = 8;
const MAX_SECTION = 64;

interface Block {
  bars: number;
  kick: boolean;
  hats: boolean;
  full: boolean;
}

/**
 * The tune's structure: phrases of 8 bars (a flag counts when it holds in at least half the phrase), equal neighbours merged, then typed:
 * kick at full energy = drop; no kick = break (intro / outro at the ends); kick without full energy = build-up right before a drop, else
 * intro / outro / break by position. Parts a section leaves out become its `mute` roles (no kick: kick, drums, bass; no hats: top loop;
 * a kick without the low end filled: bass; an intro / outro with kick: lead and vocal too). Sections over 64 bars are split.
 */
export function structureFromMix(m: MixBars): PlanSection[] {
  const total = m.kick.length;
  if (total < PHRASE) return [];
  const blocks: Block[] = [];
  const holds = (flags: boolean[], at: number, bars: number) => flags.slice(at, at + bars).filter(Boolean).length * 2 >= bars;
  for (let at = 0; at < total; at += PHRASE) {
    const bars = Math.min(PHRASE, total - at);
    if (bars < 4 && blocks.length) {
      blocks[blocks.length - 1].bars += bars; // a short tail joins the last phrase
      break;
    }
    const b = { bars, kick: holds(m.kick, at, bars), hats: holds(m.hats, at, bars), full: holds(m.full, at, bars) };
    const last = blocks[blocks.length - 1];
    if (last && last.kick === b.kick && last.hats === b.hats && last.full === b.full) last.bars += bars;
    else blocks.push(b);
  }
  const isDrop = (b?: Block) => !!b && b.kick && b.full;
  const firstDrop = blocks.findIndex(isDrop);
  const lastDrop = blocks.length - 1 - [...blocks].reverse().findIndex(isDrop);
  const sections = blocks.map((b, i): PlanSection => {
    let type: PlanSectionType;
    if (isDrop(b)) type = 'drop';
    else if (firstDrop < 0) type = i === 0 ? 'intro' : i === blocks.length - 1 ? 'outro' : 'break';
    else if (i < firstDrop) type = i > 0 && isDrop(blocks[i + 1]) ? 'build' : 'intro';
    else if (i > lastDrop) type = 'outro';
    else type = isDrop(blocks[i + 1]) && (b.kick || b.bars <= 8) ? 'build' : 'break';
    const mute: Role[] = [];
    if (!b.kick) mute.push('kickLoop', 'drums', 'bass');
    if (!b.hats) mute.push('topLoop');
    if (b.kick && !b.full) mute.push('bass'); // kick without the low end filled: no rumble / bass yet
    if ((type === 'intro' || type === 'outro') && b.kick) mute.push('lead', 'vocal');
    return { type, bars: Math.max(4, Math.round(b.bars / 4) * 4), ...(mute.length ? { mute: [...new Set(mute)] } : {}) };
  });
  return sections.flatMap((s) => {
    const out: PlanSection[] = [];
    for (let left = s.bars; left > 0; left -= MAX_SECTION) out.push({ ...s, bars: Math.min(MAX_SECTION, left) });
    return out;
  });
}

const NAME: Record<PlanSectionType, string> = { intro: 'Intro', build: 'Build', drop: 'Drop', break: 'Break', outro: 'Outro' };

/** What plays in a section, from its mutes: "kick, bass, hats" or "no kick". */
function parts(s: PlanSection, lang: 'de' | 'en', withVocal: boolean): string {
  const off = new Set(s.mute ?? []);
  const on = [!off.has('kickLoop') && 'kick', !off.has('bass') && 'bass', !off.has('topLoop') && 'hats', !off.has('lead') && 'synth', withVocal && !off.has('vocal') && 'vocal'].filter(Boolean) as string[];
  if (lang === 'de') return on.length ? on.map((x) => ({ kick: 'Kick', bass: 'Bass', hats: 'Hats', synth: 'Synth', vocal: 'Vocal' })[x]).join(' + ') : 'nur Flächen';
  return on.length ? on.join(', ') : 'no drums, no bass';
}

/** "Intro 16 (kick, hats) · Drop 32 (kick, bass, hats, synth) · …" for the model, or in German for the panel. */
export function refStructureText(sections: PlanSection[], lang: 'de' | 'en' = 'en', withVocal = false): string {
  return sections.map((s) => `${NAME[s.type]} ${s.bars} (${parts(s, lang, withVocal)})`).join(' · ');
}

/** The audio track that plays a reference tune from its bar 1: muted (switch it on to compare), marked so the builder and the mix leave it alone. */
export function referenceTrack(sample: Pick<Sample, 'id' | 'name'>, ref: { bpm: number; offsetSec: number; bars: number }, sceneCount: number): Track {
  const name = `Ref: ${sample.name.replace(/\.[a-z0-9]{2,5}$/i, '')}`.slice(0, 40);
  return {
    ...createTrack('other', sceneCount, name, 'audio'),
    color: CATEGORY_COLORS.other,
    reference: true,
    muted: true,
    volume: 0.45,
    clips: [{ id: uid(), sampleId: sample.id, start: 0, length: Math.max(1, ref.bars), offset: (ref.offsetSec * ref.bpm) / 240 }],
  };
}

/** The project with exactly these reference tracks on top (a reference already there keeps its fader and mute); others are removed. */
export function withReferenceTracks(project: Project, refs: Track[]): Project {
  const old = project.tracks.filter((t) => t.reference);
  const kept = refs.map((r) => {
    const was = old.find((t) => t.clips[0]?.sampleId === r.clips[0]?.sampleId);
    return was ? { ...r, id: was.id, volume: was.volume, muted: was.muted, solo: was.solo } : r;
  });
  return { ...project, tracks: [...kept, ...project.tracks.filter((t) => !t.reference)] };
}

/** The project without its reference tracks (for exports and the mix). */
export const withoutReferences = (project: Project): Project => (project.tracks.some((t) => t.reference) ? { ...project, tracks: project.tracks.filter((t) => !t.reference) } : project);
