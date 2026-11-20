import type { Project, Sample, SampleType } from '../types';
import { isFinishedKick, isLowEnd } from './kickKind';
import { keyPitch, keysFit } from './libraryFilter';
import { isOneShot, sampleBars } from './oneShots';
import { seededRandom } from './patterns';
import { sampleTypeOf } from './sampleType';

// The sound kit of an arrangement: ONE kick, top loop, synth loop and vocal that belong together, chosen before anything is laid out.
// Karl's "Projekt 13" showed what picking each part on its own does: a tutorial's drum stem as the kick loop (a whole tune with long
// empty parts), two AI vocals as riser and impact, a synth loop in C major in an F minor project, a synth loop with empty bars.
// So: only real pack material counts, every loop is checked for empty bars (on the audio, kitRun.ts), the key comes from the synth
// loop and the vocal must fit it, and parts from the same pack win (a pack is made to work together). Pure, so it is tested.

export type KitRole = 'kick' | 'top' | 'synth' | 'vocal';
export const KIT_ROLES: KitRole[] = ['kick', 'top', 'synth', 'vocal'];
export const KIT_LABEL: Record<KitRole, string> = { kick: 'Kick', top: 'Top Loop', synth: 'Synth', vocal: 'Vocal' };

export type Kit = Partial<Record<KitRole, Sample>> & { key?: string };

// Things in the library that are not material to build with: stems and splits of whole tunes, the app's own renders, takes,
// generated vocals and spoken voices, shared copies.
const NOT_FOLDER = /^(stems export|ai vocals|aufnahmen|eingefroren|konsolidiert|geteilt)(\/|$)/i;
// Finished tunes (a Soundeo or Tunes folder): to listen to and to use as references, not material.
const TUNE_FOLDER = /(^|\/)([^/]*soundeo[^/]*|tunes?)(\/|$)/i;
const NOT_ID = /^(rec|vocal|freeze|cons|split\d?|kickedit|community):/;
const NOT_NAME = /\b(tutorial|full ?mix|original mix|extended mix|radio edit|mixdown|stimme|ai vocal|preview)\b/i;
const STEM_NAME = / - (drums|bass|synth \+ fx|keys|gitarre|vocal|kick|top loop|clap \+ snare|hihats|other)\.[a-z0-9]{2,5}$/i;

/** A sample made to build tracks with (a pack loop or one-shot, an upload), not a stem, a render, a take or a generated voice. */
export function isMaterial(s: Pick<Sample, 'id' | 'name' | 'folder'> & { duration?: number }): boolean {
  // Over a minute is a whole tune or a long recording, never a loop or a hit to build with.
  if (s.duration && s.duration > 60) return false;
  return !NOT_ID.test(s.id) && !NOT_FOLDER.test(s.folder ?? '') && !TUNE_FOLDER.test(s.folder ?? '') && !NOT_NAME.test(s.name) && !STEM_NAME.test(s.name);
}

/** Longest loop the arranger repeats; anything longer is a song part with its own arrangement (and its own empty bars). */
export const MAX_LOOP_BARS = 16;

/** The pack a sample comes from: its top folder. */
export const packOf = (s: Pick<Sample, 'folder'>) => (s.folder ?? '').split('/')[0].trim().toLowerCase();

/** Genres a hard techno kit avoids (a "Hardtekk" drum loop is not techno). */
const OTHER_GENRE = /\b(hardtekk|tekk|hardstyle|psy|psytrance|dnb|drum ?and ?bass|jungle|trap|dubstep|house|lofi|hip ?hop)\b/i;

/**
 * Empty bars in a loop, from the level of every bar (RMS): a bar under 15 % of the loop's loud level counts as empty. A loop with
 * a quarter or more of its bars empty is not a seamless loop (a synth loop with a break inside, a fill with silence after it).
 */
export function hasEmptyBars(barLevels: number[]): boolean {
  if (barLevels.length < 2) return false;
  const loud = [...barLevels].sort((a, b) => a - b)[Math.floor(barLevels.length * 0.9)] ?? 0;
  if (loud <= 0) return true;
  const empty = barLevels.filter((v) => v < loud * 0.15).length;
  return empty * 4 >= barLevels.length;
}

/**
 * How far (BPM) a loop's tempo may be from the tune's. "Track bauen" works between 150 and 160 BPM, so with 10 every pack in that range
 * can be used at every tempo of it (a pack at 150 at a tune of 160); the nearest tempo still scores best.
 */
export const TEMPO_WINDOW = 10;

/** Candidates for one role: material of the right category, near the tempo, a real loop length (kicks may be one-shots). */
export function kitCandidates(samples: Sample[], role: KitRole, bpm: number, skip: Set<string> = new Set()): Sample[] {
  return samples.filter((s) => {
    if ((role === 'kick' ? !isFinishedKick(s) : s.category !== role) || skip.has(s.id) || !isMaterial(s)) return false;
    if (role === 'kick' && !isFinishedKick(s)) return false; // only a finished kick loop or shot: no kick punch, no rumble, no bass
    if (role === 'synth' && isLowEnd(s)) return false; // a bass or a rumble is no melody
    if (s.bpm && Math.abs(s.bpm - bpm) > TEMPO_WINDOW) return false;
    if (role === 'vocal') return true; // vocal phrases may be long and have rests between them
    const bars = sampleBars(s, bpm);
    if (bars !== undefined && bars > MAX_LOOP_BARS + 0.01) return false;
    if (role === 'kick') return true;
    return !isOneShot(s, bpm);
  });
}

export interface KitOptions {
  bpm: number;
  /** A key the kit must fit (the user asked for it, or own melodic loops have it); else the synth loop's key becomes the project key. */
  key?: string;
  seed: number;
  /** Samples not to use (empty bars found, or swapped out by the user). */
  skip?: Set<string>;
  /** Parts already fixed (the user's own material, or the parts he kept when swapping one). */
  keep?: Partial<Record<KitRole, Sample>>;
  /** Words of the style (from the text and genre), matched against names and folders. */
  style?: string[];
  /** Avoid other genres (true for hard techno, the default). */
  techno?: boolean;
}

const TOP_TYPES = new Set<SampleType>(['top', 'groove']);

const words = (s: Sample) => `${s.name} ${s.folder ?? ''}`.toLowerCase().replace(/[^a-z0-9äöüß#]+/g, ' ');

/**
 * Chooses the kit: every synth loop near the tempo is tried as the centre (its key the kit's key, or the fixed key it must fit), the
 * vocal must fit that key, and each other part scores by tempo, same pack as the synth, style words and genre; the best few kits are
 * kept and one is picked by the seed (so "another result" gives another kit). Parts in `keep` stay.
 */
export function chooseKit(samples: Sample[], opts: KitOptions): Kit {
  // Every tie is broken by the seed over the WHOLE library, never by the name: sorted by name the packs whose files start with a number
  // (001_PSP_PYREZ_...) always came first and won every kit.
  const rand = seededRandom(opts.seed);
  const shuffle = <T,>(list: T[]): T[] => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const skip = opts.skip ?? new Set<string>();
  const keep = opts.keep ?? {};
  const style = (opts.style ?? []).map((w) => w.toLowerCase()).filter((w) => w.length >= 3);
  const techno = opts.techno ?? true;
  const base = (s: Sample) => {
    const w = words(s);
    let score = s.bpm ? -Math.abs(s.bpm - opts.bpm) * 0.3 : -0.5;
    score += Math.min(1, style.filter((x) => w.includes(x)).length); // a style word helps a little, it never decides alone
    if (techno && OTHER_GENRE.test(w)) score -= 4;
    if (s.favorite) score += 1.5; // Karl's favourites first, among parts that fit as well
    return score;
  };
  const pick = (role: KitRole, key: string | undefined, pack: string): Sample | undefined => {
    if (keep[role]) return keep[role];
    const pool = shuffle(kitCandidates(samples, role, opts.bpm, skip).filter((s) => role === 'kick' || role === 'top' || !key || !s.key || keysFit(s.key, key)));
    let best: { s: Sample; score: number } | undefined;
    for (const s of pool) {
      let score = base(s) + (pack && packOf(s) === pack ? 2 : 0);
      if (role === 'vocal' && key && s.key) score += 1.5; // a known fitting key beats an unknown one
      if (role === 'kick' && !isOneShot(s, opts.bpm)) score += 3; // Karl's finished kick samples (kick + rumble + bass in one loop) beat a single hit
      // The top loop is a tops or groove loop; a loop of only hats, percussion or rides is a layer, not the top loop.
      if (role === 'top') score += TOP_TYPES.has(sampleTypeOf(s) ?? 'top') ? 2.5 : 0; // more than the same pack (+2)
      if (!best || score > best.score) best = { s, score };
    }
    return best?.s;
  };
  const synths = keep.synth ? [keep.synth] : shuffle(kitCandidates(samples, 'synth', opts.bpm, skip).filter((s) => !opts.key || !s.key || keysFit(s.key, opts.key)));
  const kits: { kit: Kit; score: number }[] = [];
  for (const synth of synths.length ? synths : [undefined]) {
    const key = opts.key ?? synth?.key;
    const pack = synth ? packOf(synth) : '';
    const kit: Kit = { synth, key, kick: pick('kick', key, pack), top: pick('top', key, pack), vocal: pick('vocal', key, pack) };
    let score = synth ? base(synth) + (synth.key ? 1 : 0) : 0;
    for (const role of ['kick', 'top', 'vocal'] as const) {
      const s = kit[role];
      if (!s) continue;
      score += 1 + (pack && packOf(s) === pack ? 1 : 0);
      if (role === 'vocal' && key && s.key && keyPitch(s.key)) score += 1;
    }
    kits.push({ kit, score });
  }
  kits.sort((a, b) => b.score - a.score); // stable: equal kits stay in the shuffled order
  const top = kits.filter((k) => k.score >= kits[0].score - 1).slice(0, 8);
  const chosen = top[Math.floor(rand() * top.length)]?.kit ?? {};
  return Object.fromEntries(Object.entries(chosen).filter(([, v]) => v !== undefined)) as Kit;
}

/** "Kick: X · Top Loop: Y · Synth: Z (C minor) · Vocal: W (C minor)" for the panel. */
export function kitText(kit: Kit): string {
  return KIT_ROLES.filter((r) => kit[r])
    .map((r) => `${KIT_LABEL[r]}: ${kit[r]!.name.replace(/\.[a-z0-9]{2,5}$/i, '')}${kit[r]!.key && (r === 'synth' || r === 'vocal') ? ` (${kit[r]!.key})` : ''}`)
    .join(' · ');
}

/** The key the project should play in with this kit (the synth loop's), when it is a full key and not the project's already. */
export function kitKey(kit: Kit, project: Pick<Project, 'key'>): string | undefined {
  return kit.key && keyPitch(kit.key)?.mode && kit.key !== project.key ? kit.key : undefined;
}

/** The kit with one part swapped for another (the rest and the key kept), for "Kick tauschen" and the like. */
export function swapOptions(kit: Kit, role: KitRole, opts: KitOptions): KitOptions {
  const keep = Object.fromEntries(KIT_ROLES.filter((r) => r !== role && kit[r]).map((r) => [r, kit[r]])) as Partial<Record<KitRole, Sample>>;
  const skip = new Set(opts.skip ?? []);
  if (kit[role]) skip.add(kit[role]!.id);
  // The key stays: a swapped synth must fit the kept vocal (and the generated parts), a swapped vocal the kept synth.
  return { ...opts, keep, skip, key: opts.key ?? kit.key };
}
