import type { Note } from '../types';
import type { ScaleName } from './melody';
import { degreeOf, degreeToPitch } from './noteTools';

// The melody corpus (pure, tested): every learned melody is stored key-free as a phrase of scale degrees on the 16th grid, so a
// riff learned in F minor can come back in any project key. Sources: the user's synth loops (audio → MIDI), MIDI files from
// Drive, synth stems of tunes, and ideas the user kept in the piano roll.

export type PhraseSource = 'loop' | 'midi' | 'stem' | 'kept';

export interface PhraseNote {
  /** 16th index from the phrase start */
  step: number;
  /** length in 16ths (≥ 1) */
  len: number;
  /** scale degree from the root (7 per octave, negative = below) in the phrase's own mode */
  deg: number;
  /** semitones above the degree (1 = a note outside the scale, e.g. the flat second in minor) */
  alt: number;
  vel: number;
}

export interface Phrase {
  id: string;
  /** what it was learned from (sample, file or idea name) */
  name: string;
  source: PhraseSource;
  /** the item it came from (sample id, Drive file id …), to skip it next time */
  from: string;
  bars: number;
  notes: PhraseNote[];
  /** the source played chords: the phrase is their top voice */
  chordy: boolean;
  /** median MIDI pitch of the original, so ideas come back in the same register */
  register: number;
  addedAt: number;
}

export const MAX_PHRASES = 400;
export const PHRASE_BARS = 4;
const STEPS = 16;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS: Record<string, string> = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };

/** "F minor", "Eb major", "F#" → root pitch class and mode; undefined when unreadable. */
export function keyOf(key: string | undefined): { root: number; mode: 'minor' | 'major' } | undefined {
  if (!key) return undefined;
  const [raw, mode] = key.trim().split(/\s+/);
  const name = FLATS[raw] ?? raw;
  const root = NAMES.indexOf(name);
  if (root < 0) return undefined;
  return { root, mode: mode?.toLowerCase().startsWith('maj') ? 'major' : 'minor' };
}

// Krumhansl–Kessler profiles (as in audio/keyDetect.ts)
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(a: number[], b: number[]) {
  const ma = a.reduce((s, x) => s + x, 0) / 12;
  const mb = b.reduce((s, x) => s + x, 0) / 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** The key of a note list: duration-weighted pitch classes against the major/minor profiles (a tie keeps minor: hard techno). */
export function notesKey(notes: Note[]): { root: number; mode: 'minor' | 'major' } {
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[((n.pitch % 12) + 12) % 12] += Math.max(1 / 16, n.length) * (0.5 + n.velocity);
  // the lowest note of the phrase's first beat often is the root: a small nudge for it
  const first = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)[0];
  if (first) hist[first.pitch % 12] += 0.25 * hist.reduce((s, x) => s + x, 0) / Math.max(1, notes.length);
  let best = { root: 0, mode: 'minor' as 'minor' | 'major', r: -2 };
  for (let root = 0; root < 12; root++) {
    for (const [mode, prof] of [['minor', MINOR], ['major', MAJOR]] as const) {
      const rot = prof.map((_, i) => prof[(i - root + 12) % 12]);
      const r = corr(hist, rot);
      if (r > best.r + 1e-9) best = { root, mode, r };
    }
  }
  return { root: best.root, mode: best.mode };
}

/** The top voice of notes that sound together (the hook of a chord riff). */
export function topVoice(notes: Note[]): { notes: Note[]; chordy: boolean } {
  const byStep = new Map<number, Note[]>();
  for (const n of notes) {
    const k = Math.round(n.start * STEPS);
    byStep.set(k, [...(byStep.get(k) ?? []), n]);
  }
  let stacked = 0;
  const out: Note[] = [];
  for (const [, group] of [...byStep].sort((a, b) => a[0] - b[0])) {
    if (group.length > 1) stacked++;
    out.push(group.reduce((a, b) => (b.pitch > a.pitch ? b : a)));
  }
  return { notes: out, chordy: byStep.size > 0 && stacked / byStep.size >= 0.4 };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 60;
};

/** A cheap stable hash of a phrase's notes (dedupe of the same melody learned twice). */
export const phraseSignature = (notes: PhraseNote[]) => notes.map((n) => `${n.step}:${n.deg}:${n.alt}`).join(',');

export interface PhraseInput {
  name: string;
  source: PhraseSource;
  from: string;
  /** the key the name or file states ("F minor"); else it is measured on the notes */
  key?: string;
  now?: number;
}

/**
 * Turns notes (bars, any key) into key-free phrases: top voice of chords, the key, 16th grid, cut into 4-bar phrases (8 bars when
 * a 4-bar piece holds too few notes). Pieces with fewer than 4 notes or only one pitch teach nothing and are dropped.
 */
export function toPhrases(input: Note[], opts: PhraseInput): Phrase[] {
  if (!input.length) return [];
  const { notes, chordy } = topVoice(input);
  const key = keyOf(opts.key) ?? notesKey(input);
  const scale: ScaleName = key.mode === 'major' ? 'major' : 'minor';
  const ref = 60 + (key.root > 6 ? key.root - 12 : key.root);
  const end = Math.max(...notes.map((n) => n.start + n.length));
  const total = Math.max(1, Math.ceil(end - 1e-6));
  const out: Phrase[] = [];
  let at = 0;
  while (at < total) {
    let len = Math.min(PHRASE_BARS, total - at);
    let piece = notes.filter((n) => n.start >= at - 1e-6 && n.start < at + len - 1e-6);
    if (piece.length < 6 && at + 2 * PHRASE_BARS <= total) {
      len = 2 * PHRASE_BARS;
      piece = notes.filter((n) => n.start >= at - 1e-6 && n.start < at + len - 1e-6);
    }
    const pitches = new Set(piece.map((n) => n.pitch));
    if (piece.length >= 4 && pitches.size >= 2) {
      const pn: PhraseNote[] = piece.map((n) => {
        const deg = degreeOf(n.pitch, ref, scale);
        const step = Math.round((n.start - at) * STEPS);
        return { step, len: Math.max(1, Math.round(n.length * STEPS)), deg, alt: n.pitch - degreeToPitch(deg, ref, scale), vel: Math.round(n.velocity * 100) / 100 };
      });
      // never longer than the gap to the next note of the voice
      pn.sort((a, b) => a.step - b.step);
      for (let i = 0; i < pn.length - 1; i++) pn[i].len = Math.max(1, Math.min(pn[i].len, pn[i + 1].step - pn[i].step));
      const last = pn[pn.length - 1];
      last.len = Math.max(1, Math.min(last.len, len * STEPS - last.step));
      out.push({
        id: `${opts.source}:${opts.from}:${at}`,
        name: opts.name,
        source: opts.source,
        from: opts.from,
        bars: len,
        notes: pn,
        chordy,
        register: median(piece.map((n) => n.pitch)),
        addedAt: opts.now ?? Date.now(),
      });
    }
    at += len;
  }
  return out;
}

/** Adds phrases (newest first), drops the same melody learned again and keeps at most MAX_PHRASES (kept ideas are kept longest). */
export function withPhrases(corpus: Phrase[], add: Phrase[]): Phrase[] {
  const seen = new Set<string>();
  const out: Phrase[] = [];
  for (const p of [...add, ...corpus]) {
    const sig = phraseSignature(p.notes);
    if (seen.has(p.id) || seen.has(sig)) continue;
    seen.add(p.id);
    seen.add(sig);
    out.push(p);
  }
  if (out.length <= MAX_PHRASES) return out;
  const kept = out.filter((p) => p.source === 'kept');
  const rest = out.filter((p) => p.source !== 'kept');
  return [...kept.slice(0, MAX_PHRASES), ...rest].slice(0, MAX_PHRASES).sort((a, b) => b.addedAt - a.addedAt);
}

/** Removes everything learned from one item (a sample, a file). */
export const withoutSource = (corpus: Phrase[], from: string) => corpus.filter((p) => p.from !== from);

/** Stored data back to phrases: anything malformed is dropped. */
export function cleanCorpus(v: unknown): Phrase[] {
  if (!Array.isArray(v)) return [];
  const out: Phrase[] = [];
  for (const p of v as Partial<Phrase>[]) {
    if (!p || typeof p.id !== 'string' || !Array.isArray(p.notes)) continue;
    const notes = p.notes
      .filter((n) => n && [n.step, n.len, n.deg].every((x) => typeof x === 'number' && Number.isFinite(x)))
      .map((n) => ({ step: Math.max(0, Math.round(n.step)), len: Math.max(1, Math.round(n.len)), deg: Math.max(-21, Math.min(28, Math.round(n.deg))), alt: n.alt === 1 ? 1 : 0, vel: typeof n.vel === 'number' ? Math.max(0.05, Math.min(1, n.vel)) : 0.8 }));
    if (notes.length < 2) continue;
    out.push({
      id: p.id,
      name: typeof p.name === 'string' ? p.name : 'Melodie',
      source: (['loop', 'midi', 'stem', 'kept'] as const).includes(p.source as PhraseSource) ? (p.source as PhraseSource) : 'midi',
      from: typeof p.from === 'string' ? p.from : p.id,
      bars: Math.max(1, Math.min(8, Math.round(Number(p.bars) || PHRASE_BARS))),
      notes,
      chordy: !!p.chordy,
      register: typeof p.register === 'number' ? Math.max(24, Math.min(96, p.register)) : 60,
      addedAt: typeof p.addedAt === 'number' ? p.addedAt : 0,
    });
  }
  return out.slice(0, MAX_PHRASES);
}

/** The root pitch (of pitch class `root`) that puts notes whose median sits `offset` semitones above the root at `register`. */
export function rootNear(register: number, root: number, offset: number): number {
  const want = register - offset;
  const base = Math.round((want - root) / 12) * 12 + root;
  return Math.max(24, Math.min(84, base));
}

/** Median semitone offset of a phrase's notes above its root (in a scale). */
export const phraseOffset = (p: Pick<Phrase, 'notes'>, scale: ScaleName) => median(p.notes.map((n) => degreeToPitch(n.deg, 0, scale) + n.alt));

/** A phrase as notes in a key, in its own register (the learned list's previews, tests). */
export function phraseNotes(p: Phrase, root: number, scale: ScaleName): Note[] {
  const ref = rootNear(p.register, root, phraseOffset(p, scale));
  return p.notes.map((n) => ({ pitch: degreeToPitch(n.deg, ref, scale) + n.alt, start: n.step / STEPS, length: n.len / STEPS, velocity: n.vel }));
}

export const SOURCE_LABEL: Record<PhraseSource, string> = { loop: 'Synth-Loop', midi: 'MIDI', stem: 'Stem', kept: 'Behalten' };
