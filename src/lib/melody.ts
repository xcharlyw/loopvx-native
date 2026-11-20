import type { Note } from '../types';

// Melodic generators for MIDI clips: scale-aware, with chord progressions and phrase structure.
// Everything is pure and driven by a seeded random function, so "Würfeln" gives a new variation and
// tests can check musical properties (in key, in range, phrase endings) deterministically.

export type ScaleName = 'minor' | 'harmonic' | 'phrygian' | 'dorian' | 'major';

export interface Scale {
  id: ScaleName;
  label: string;
  /** Semitones above the root for the seven degrees. */
  steps: number[];
  /** Chord progressions as scale degrees (0 = I/i), four bars each. */
  progressions: number[][];
}

export const SCALES: Scale[] = [
  { id: 'minor', label: 'Moll', steps: [0, 2, 3, 5, 7, 8, 10], progressions: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 5, 4], [0, 5, 6, 4]] },
  { id: 'harmonic', label: 'Harm. Moll', steps: [0, 2, 3, 5, 7, 8, 11], progressions: [[0, 5, 3, 4], [0, 3, 4, 0], [0, 5, 1, 4]] },
  { id: 'phrygian', label: 'Phrygisch', steps: [0, 1, 3, 5, 7, 8, 10], progressions: [[0, 1, 0, 6], [0, 1, 6, 5], [0, 6, 1, 0]] },
  { id: 'dorian', label: 'Dorisch', steps: [0, 2, 3, 5, 7, 9, 10], progressions: [[0, 3, 0, 6], [0, 3, 6, 3], [0, 6, 3, 0]] },
  { id: 'major', label: 'Dur', steps: [0, 2, 4, 5, 7, 9, 11], progressions: [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 4, 3]] },
];

export const scaleOf = (id: ScaleName): Scale => SCALES.find((s) => s.id === id) ?? SCALES[0];

/** Pitch classes (0..11) of the key: what "in key" means. */
export function pitchClasses(root: number, scale: ScaleName): Set<number> {
  return new Set(scaleOf(scale).steps.map((s) => (((root + s) % 12) + 12) % 12));
}

/** The root as a pitch near `base`: keys above F# fold down an octave so lines stay in their register. */
export const rootPitch = (root: number, base: number) => base + (root > 6 ? root - 12 : root);

/** Pitch of a scale degree (any integer: 7 is the root an octave up, -1 the seventh below). */
export function degreePitch(scale: ScaleName, degree: number, rootAt: number): number {
  const steps = scaleOf(scale).steps;
  const octave = Math.floor(degree / 7);
  return rootAt + steps[((degree % 7) + 7) % 7] + 12 * octave;
}

export interface MelodyOpts {
  root: number;
  scale: ScaleName;
  bars: number;
  rand: () => number;
  /** Index into the scale's chord progressions. Generators that share it play the same chords (default: random). */
  progression?: number;
}

const STEP = 1 / 16;
const pick = <T,>(items: T[], rand: () => number): T => items[Math.floor(rand() * items.length) % items.length];
const note = (pitch: number, step: number, steps: number, velocity: number): Note => ({
  pitch: Math.max(0, Math.min(127, pitch)),
  start: step * STEP,
  length: steps * STEP,
  velocity: Math.round(Math.max(0.05, Math.min(1, velocity)) * 100) / 100,
});

/** Keep a phrase inside `bars` bars (dropping what starts after, cutting what runs over) and sorted. */
function fit(notes: Note[], bars: number): Note[] {
  return notes
    .filter((n) => n.start < bars - 1e-9)
    .map((n) => ({ ...n, length: Math.min(n.length, bars - n.start) }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Repeat a phrase of `phraseBars` bars to fill `bars` bars. */
function loop(phrase: Note[], phraseBars: number, bars: number): Note[] {
  const out: Note[] = [];
  for (let at = 0; at < bars - 1e-9; at += phraseBars) for (const n of phrase) out.push({ ...n, start: n.start + at });
  return fit(out, bars);
}

const progressionFor = (o: MelodyOpts) => {
  const all = scaleOf(o.scale).progressions;
  return o.progression === undefined ? pick(all, o.rand) : all[((Math.round(o.progression) % all.length) + all.length) % all.length];
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** A progression as roman numerals, lower case for minor chords: "i – VI – III – VII". */
export function progressionLabel(scale: ScaleName, prog: number[]): string {
  const steps = scaleOf(scale).steps;
  return prog
    .map((d) => {
      const third = (steps[(d + 2) % 7] + (d + 2 >= 7 ? 12 : 0)) - steps[d];
      return third === 3 ? ROMAN[d].toLowerCase() : ROMAN[d];
    })
    .join(' – ');
}

// ---------------------------------------------------------------- Reese bass

type BassBar = { at: number; len: number; vel: number; to?: 'octave' | 'fifth' }[];

/** Rhythm cells for one bar of bass (16ths): long notes, a pickup into the next chord, a gallop. */
const BASS_BARS: BassBar[] = [
  [{ at: 0, len: 16, vel: 1 }],
  [{ at: 0, len: 12, vel: 1 }, { at: 12, len: 4, vel: 0.85, to: 'fifth' }],
  [{ at: 0, len: 6, vel: 1 }, { at: 6, len: 6, vel: 0.8 }, { at: 12, len: 4, vel: 0.9, to: 'octave' }],
  [{ at: 0, len: 8, vel: 1 }, { at: 8, len: 4, vel: 0.8, to: 'fifth' }, { at: 12, len: 4, vel: 0.9 }],
];

/**
 * A reese bassline: long, legato notes on the roots of the chord progression (one chord per bar),
 * with occasional octave or fifth jumps. It only ever plays root, fifth and octave of the bar's own chord (never a
 * pickup into the next one), so it cannot rub against an arp or pad that plays that chord. Low register, built for
 * detuned saws with a slow filter.
 */
export function reeseLine(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const base = rootPitch(o.root, 36);
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const deg = prog[bar % 4];
    const cell = bar % 4 === 0 ? pick([BASS_BARS[0], BASS_BARS[1], BASS_BARS[3]], o.rand) : bar % 4 === 3 ? pick([BASS_BARS[1], BASS_BARS[2]], o.rand) : pick(BASS_BARS, o.rand);
    for (const c of cell) {
      const d = c.to === 'fifth' ? deg + 4 : c.to === 'octave' ? deg + 7 : deg;
      out.push(note(degreePitch(o.scale, d, base), bar * 16 + c.at, c.len, c.vel));
    }
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Trance lead

/** Rhythms of one bar as [start step, length in steps]: anthem, syncopated 3+3+2, long, gallop, off-beat. */
const LEAD_RHYTHMS: [number, number][][] = [
  [[0, 3], [3, 3], [6, 2], [8, 4], [12, 4]],
  [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 4]],
  [[0, 8], [8, 4], [12, 4]],
  [[0, 2], [2, 1], [3, 1], [4, 4], [8, 2], [10, 1], [11, 1], [12, 4]],
  [[2, 2], [6, 2], [10, 2], [14, 2]],
  [[0, 1], [1, 1], [2, 2], [4, 1], [5, 1], [6, 2], [8, 4], [12, 4]],
];

interface Cell {
  rhythm: [number, number][];
  /** Scale-degree offsets from the bar's anchor, one per note. */
  offsets: number[];
}

const LEAD_LOW = -2;
const LEAD_HIGH = 11;

function makeCell(rand: () => number): Cell {
  const rhythm = pick(LEAD_RHYTHMS, rand);
  const offsets = [0];
  for (let i = 1; i < rhythm.length; i++) offsets.push(offsets[i - 1] + pick([-2, -1, -1, 0, 0, 1, 1, 2], rand));
  return { rhythm, offsets };
}

/**
 * Same rhythm, at least two notes changed (and the last one always): the second phrase answers the
 * first instead of copying it, yet is recognisably the same idea.
 */
function varyCell(cell: Cell, rand: () => number): Cell {
  const last = cell.offsets.length - 1;
  const changed = new Set<number>([last]);
  while (changed.size < Math.min(3, cell.offsets.length - 1)) changed.add(1 + Math.floor(rand() * last));
  const offsets = cell.offsets.map((v, i) => (changed.has(i) && i > 0 ? v + pick([-2, -1, 1, 2], rand) : v));
  return { rhythm: cell.rhythm, offsets };
}

/** The chord tone (root, third, fifth, octave, ninth) nearest to `degree`. */
function nearestChordTone(degree: number, chord: number): number {
  const tones = [chord - 3, chord, chord + 2, chord + 4, chord + 7, chord + 9];
  return tones.reduce((best, t) => (Math.abs(t - degree) < Math.abs(best - degree) ? t : best), tones[0]);
}

const clampDegree = (d: number) => Math.max(LEAD_LOW, Math.min(LEAD_HIGH, d));

/** One bar of a lead: the cell's notes around `anchor`, strong beats (steps 0 and 8) snapped to chord tones. */
function leadBar(cell: Cell, anchor: number, chord: number, bar: number, mirror: boolean, o: MelodyOpts, base: number): Note[] {
  return cell.rhythm.map(([at, len], i) => {
    let degree = clampDegree(anchor + (mirror ? -cell.offsets[i] : cell.offsets[i]));
    if (at % 8 === 0 || i === 0) degree = clampDegree(nearestChordTone(degree, chord));
    const vel = at === 0 ? 0.95 : len >= 4 ? 0.88 : 0.76;
    return note(degreePitch(o.scale, degree, base), bar * 16 + at, len, vel);
  });
}

/** A closing bar: long notes walking down to `target` (a scale degree), so the phrase lands. */
function cadenceBar(target: number, bar: number, o: MelodyOpts, base: number): Note[] {
  const walk = [target + 2, target + 1, target];
  return [[0, 8], [8, 4], [12, 4]].map(([at, len], i) => note(degreePitch(o.scale, clampDegree(walk[i]), base), bar * 16 + at, len, i === 2 ? 0.85 : 0.9));
}

/**
 * A trance lead in two four-bar phrases (eight bars, looped to fill the clip): a motif in bar 1,
 * mirrored as the answer in bar 2, repeated over the next chord in bar 3, then a cadence. The first
 * phrase ends open on the fifth, the second one answers it and lands on the root.
 */
export function tranceLead(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const base = rootPitch(o.root, 60);
  const motif = makeCell(o.rand);
  const answer = varyCell(motif, o.rand);
  const anchors = [2, 4, 4]; // third, fifth, fifth above each bar's chord root: an arc
  const out: Note[] = [];
  const phrase = (cell: Cell, bar0: number, endOn: number) => {
    out.push(...leadBar(cell, prog[0] + anchors[0], prog[0], bar0, false, o, base));
    out.push(...leadBar(cell, prog[1] + anchors[1], prog[1], bar0 + 1, true, o, base));
    out.push(...leadBar(cell, prog[2] + anchors[2], prog[2], bar0 + 2, false, o, base));
    out.push(...cadenceBar(endOn, bar0 + 3, o, base));
  };
  phrase(motif, 0, 4);
  phrase(answer, 4, 0);
  return loop(out, 8, o.bars);
}

// ---------------------------------------------------------------- Hypnotic techno melody

/**
 * A minimal, hypnotic melody: a cell of three to five short notes on a few scale tones, repeated every
 * half bar with small changes (a note left out), moving up a step in the third bar.
 */
export function hypnoticLine(o: MelodyOpts): Note[] {
  const base = rootPitch(o.root, 60);
  const tones = pick([[0, 2, 4], [0, 3, 4], [0, 2, 3, 4], [0, 4, 6]], o.rand);
  const hits = 3 + Math.floor(o.rand() * 3);
  const positions = new Set<number>([0]);
  while (positions.size < hits) positions.add(Math.floor(o.rand() * 8));
  const cell = [...positions].sort((a, b) => a - b).map((at, i, all) => ({ at, len: (all[i + 1] ?? 8) - at >= 2 && o.rand() < 0.5 ? 2 : 1, tone: tones[Math.floor(o.rand() * tones.length)] }));
  cell[0].tone = tones[0];
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const lift = bar % 4 === 2 ? 1 : 0; // the third bar answers one step higher
    for (let half = 0; half < 2; half++) {
      cell.forEach((c, i) => {
        if (bar % 4 === 3 && half === 1 && i === cell.length - 1) return; // a gap before the loop restarts
        if (bar % 2 === 1 && half === 1 && i === 1 && o.rand() < 0.6) return; // variation by leaving a note out
        out.push(note(degreePitch(o.scale, c.tone + lift, base), bar * 16 + half * 8 + c.at, c.len, c.at === 0 ? 0.95 : 0.72));
      });
    }
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Progressive arp

/** Index patterns over the four chord tones: up, up-down, skip, broken. */
const ARP_SHAPES = [[0, 1, 2, 3], [0, 1, 2, 1], [0, 2, 1, 3], [0, 3, 1, 2]];

/**
 * A 16th-note arpeggio over seventh chords of the progression: a shape per clip, accents on the beats,
 * a few steps gated out for groove, and an octave lift in the last beat of every second bar.
 */
export function progArp(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const shape = pick(ARP_SHAPES, o.rand);
  const base = rootPitch(o.root, 60);
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const d = prog[bar % 4];
    const tones = [d, d + 2, d + 4, d + 6];
    for (let i = 0; i < 16; i++) {
      const strong = i % 4 === 0;
      if (!strong && o.rand() < 0.15) continue;
      const lift = bar % 2 === 1 && i >= 12 ? 7 : 0;
      out.push(note(degreePitch(o.scale, tones[shape[i % 4]] + lift, base), bar * 16 + i, strong ? 2 : 1, strong ? 0.95 : 0.6 + 0.1 * (i % 2)));
    }
  }
  return fit(out, o.bars);
}

/**
 * A 16th-note arpeggio over the triads of the progression (one chord per bar, up to the octave), so it plays the
 * same chords as the bass and pads built on the same progression. The chords sit close around the root to keep
 * the line in one register.
 */
export function arpLine(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const shape = pick(ARP_SHAPES, o.rand);
  const base = rootPitch(o.root, 60);
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const deg = prog[bar % 4];
    const d = deg >= 4 ? deg - 7 : deg; // V, VI, VII below the root
    const tones = [d, d + 2, d + 4, d + 7];
    for (let i = 0; i < 16; i++) out.push(note(degreePitch(o.scale, tones[shape[i % 4]], base), bar * 16 + i, 1, i % 4 === 0 ? 0.9 : 0.7));
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Rave hook (hard techno)

/** One hit of a hook bar: 16th step, length in steps, scale degree (0 = root, 7 = octave), velocity. */
type Hit = [at: number, len: number, degree: number, vel?: number];
type HookBars = [Hit[], Hit[], Hit[], Hit[]];

const bursts = (steps: number[], degree: number, len = 0.5): Hit[] => steps.map((at, i) => [at, len, degree, 0.62 + 0.1 * i]);

/**
 * The hook types, measured on Karl's own 160 BPM loops (100 MIDI files of a sample pack, 13 read in detail): a hard techno / rave hook is not
 * a melody but a RIFF: one to three pitches, mostly the root, a rhythm that repeats every bar, a 4-bar phrase that repeats, and a fill in the
 * last bar (a burst of 16ths). The colour tones are few: the minor third, the fourth, the fifth, the flat sixth and the octave; with the
 * Phrygian scale also the flat second ("Namel", "Bounce"). The shapes seen again and again:
 *  - pedal:   a root hit or two per bar ("Bounce_Em", "Violent_Am", "NFS_F", "Rave_Whistle"), a different bar with a colour tone, a 16th burst in bar 4
 *  - gallop:  one rhythm cell, high octave 0-2-3 then low octave 8-10-11 ("Stradalox_F"), the same every bar
 *  - pairs:   pairs of 16ths on 1-2, 5-6, 8-9 over third, root, fifth, then the flat sixth and a held root ("Macanvil_Gm"), bar 2 an octave up
 *  - descend: third-second-root stepping down, then root bursts ("Missed_Call_F#m")
 *  - acid:    root and third / fourth in a 303 style rhythm 0-2-6-8-9-10-12 ("Acid_Rave_Em")
 *  - tresillo / step / anthem: three more from a second pack (EvoSounds Hard Dance, 146-150 BPM): root and octave with third and second on 3-3-3-1-3-1,
 *    a stepping root-second-third riff, and a six-note anthem over root, fifth, flat sixth and fourth
 */
function hookBars(o: MelodyOpts): { bars: HookBars; half?: number } {
  const type = pick(['pedal', 'pedal', 'gallop', 'pairs', 'descend', 'acid', 'tresillo', 'step', 'anthem', 'pulse', 'offbeat', 'leap', 'walk'], o.rand);
  // The colour accent: degree 1 is the flat second in Phrygian (Karl's "Namel", "Bounce"); in the other scales the flat seventh (or sixth) takes its place.
  const accent = o.scale === 'phrygian' ? 1 : pick([6, 6, 5], o.rand);
  if (type === 'pedal') {
    const a = pick<Hit[]>([[[0, 2, 0, 0.95]], [[3, 2, 0, 0.9]], [[0, 2, 0, 0.95], [14, 2, 0, 0.8]], [[1, 1, 0, 0.85], [8, 4, 0, 0.95]]], o.rand);
    const call: Hit[] = [...a, [pick([6, 10, 11], o.rand), 2, 0, 0.8]];
    const fill = pick([bursts([12, 13, 14, 15], 0), bursts([14, 15], 0), bursts([8, 9, 10, 11], 0)], o.rand);
    const colour: Hit[] = [...a.slice(0, -1), [a[a.length - 1][0], a[a.length - 1][1], accent, 0.92]];
    return { bars: [a, call, a.length > 1 ? colour : [...a, [12, 2, accent, 0.9]], [...a.filter((h) => h[0] < 8), ...fill]] as HookBars };
  }
  if (type === 'gallop') {
    const cell = pick([[0, 2, 3], [0, 3, 6], [0, 2, 3, 6]], o.rand);
    const low = cell.map((at) => at + 8);
    const bar: Hit[] = [...cell.map((at): Hit => [at, 0.7, 7, at === 0 ? 0.95 : 0.78]), ...low.map((at): Hit => [at, 0.7, 0, at === 8 ? 0.9 : 0.74])];
    return { bars: [bar, bar, bar, [...bar.filter((h) => h[0] < 8), ...bursts([12, 13, 14, 15], 0)]] as HookBars };
  }
  if (type === 'pairs') {
    const pair = (at: number, degree: number): Hit[] => [[at, 0.7, degree, 0.9], [at + 1, 0.6, degree, 0.7]];
    const a: Hit[] = [...pair(1, 2), ...pair(5, 0), ...pair(8, 4), [11, 1, 5, 0.85], [13, 2, 0, 0.8]];
    const b: Hit[] = [...pair(1, 0), ...pair(5, 0), ...pair(8, 7), [11, 1, 12, 0.85], [13, 1, 11, 0.8]];
    return { bars: [a, b, a, b] as HookBars };
  }
  if (type === 'descend') {
    const a: Hit[] = [[0, 2, 2, 0.95], [2, 2, 1, 0.85], [4, 2, 0, 0.9], [13, 2, 0, 0.8]];
    const b: Hit[] = [[0, 2, 2, 0.95], [3, 2, 2, 0.85], [6, 2, 1, 0.85], ...bursts([10, 11], 0), [12, 2, 0, 0.9], [14, 0.5, 0, 0.7]];
    return { bars: [a, b, a, b] as HookBars };
  }
  if (type === 'tresillo') {
    // "Zoned Party" (EvoSounds, Am, 148): root low and high, third, second on 0-3-6-9-10-13-14; the second bar leaves the downbeat out.
    const a: Hit[] = [[0, 1, 0, 0.95], [3, 1, 7, 0.85], [6, 1, 9, 0.9], [9, 1, 0, 0.8], [10, 1, 8, 0.8], [13, 1, 0, 0.75], [14, 1, 7, 0.8]];
    const b: Hit[] = [[3, 1, 7, 0.85], [6, 1, 9, 0.9], [9, 1, 0, 0.8], [10, 1, 8, 0.8], [13, 1, 7, 0.75], [14, 1, 7, 0.8]];
    return { bars: [a, b, a, b] as HookBars };
  }
  if (type === 'step') {
    // "Speed Is Friends" (EvoSounds, Fm, 150): root, root, second, third, root, then a tail note that changes every second bar.
    const core: Hit[] = [[2, 1, 0, 0.9], [5, 1, 0, 0.8], [6, 1, 1, 0.8], [7, 1, 2, 0.85], [10, 1, 0, 0.8]];
    return { bars: [core, [...core, [13, 1, 3, 0.8]], core, [...core, [13, 1, 1, 0.8]]] as HookBars };
  }
  if (type === 'anthem') {
    // "Final Dance" (EvoSounds, Gm, 148): root, fifth, flat sixth, fourth, fifth, fourth; bar 2 climbs to the seventh before the fifth.
    const a: Hit[] = [[0, 1.2, 0, 0.95], [4, 1, 4, 0.85], [7, 1, 5, 0.9], [10, 1.3, 3, 0.8], [12, 1, 4, 0.85], [14, 1.3, 3, 0.8]];
    const b: Hit[] = [...a.slice(0, 4), [12, 1, 6, 0.9], [14, 1, 4, 0.85]];
    return { bars: [a, b, a, b] as HookBars };
  }
  if (type === 'pulse') {
    // "PSP Signature synth loops" (C, 011 and 024): one pitch gated in 16ths; the second four bars drop an octave.
    const gate = pick<[Hit[], Hit[]]>([
      [[[0, 2, 0, 0.95], [3, 1, 0, 0.8], [6, 1, 0, 0.8], [8, 4, 0, 0.9], [12, 1, 0, 0.8], [14, 1, 0, 0.8]], [[0, 2, 0, 0.95], [3, 1, 0, 0.8], [6, 1, 0, 0.8], [8, 4, 0, 0.9], [12, 4, 0, 0.85]]],
      [[[4, 1, 0, 0.9], [6, 1, 0, 0.8], [8, 1, 0, 0.9], [10, 1, 0, 0.8], [12, 0.5, 0, 0.7], [13, 0.5, 0, 0.7], [14, 0.5, 0, 0.75]], [[0, 1, 0, 0.95], [2, 1, 0, 0.8], [4, 0.5, 0, 0.7], [5, 0.5, 0, 0.7], [6, 1, 0, 0.8], [8, 1, 0, 0.9], [10, 1, 0, 0.8]]],
    ], o.rand);
    return { bars: [gate[0], gate[1], gate[0], gate[1]], half: -12 };
  }
  if (type === 'offbeat') {
    // Inspired by the offbeat-8th trance riffs Karl sent (repeated pitch on steps 2-6-10-14, a slow step every bar or two), made up here.
    const d = pick([4, 3, 0], o.rand);
    const bar = (deg: number[]): Hit[] => [2, 6, 10, 14].map((at, i) => [at, 2, deg[i], i === 0 ? 0.9 : 0.8] as Hit);
    const a = bar([d, d, d, d]);
    const b = bar([d, d, d - 1, d - 1]);
    return { bars: [a, b, a, bar([d, d - 1, d - 1, d - 2])] };
  }
  if (type === 'leap') {
    // Inspired by the 8th-note punk leads (root and third, octave leaps): the same rhythm every bar, a low-high-low zigzag.
    const at = pick([[0, 4, 6, 8, 10, 12, 14], [0, 2, 4, 6, 8, 10, 12, 14], [0, 4, 8, 10, 12, 14]], o.rand);
    const tones = [0, 7, 0, 2, 7, 9, 0, 7];
    const bar = (shift: number): Hit[] => at.map((st, i) => [st, 2, tones[(i + shift) % tones.length], st % 8 === 0 ? 0.92 : 0.78] as Hit);
    return { bars: [bar(0), bar(1), bar(0), bar(3)] };
  }
  if (type === 'walk') {
    // Inspired by the stepwise 8th-note leads: a random walk by scale steps around the fifth, a long note at the end of every phrase.
    let d = pick([4, 3, 5], o.rand);
    const bar = (last: number): Hit[] => {
      const hits: Hit[] = [];
      for (let i = 0; i < 8; i++) {
        d = Math.max(1, Math.min(7, d + pick([-1, -1, 0, 1, 1, 2, -2], o.rand)));
        const lastNote = i === 7;
        hits.push([i * 2, lastNote ? last : 2, d, lastNote || i % 4 === 0 ? 0.9 : 0.75]);
      }
      return hits;
    };
    const a = bar(2);
    return { bars: [a, bar(4), a, bar(6)] };
  }
  // acid
  const third = pick([2, 2, 3], o.rand);
  const acid = (t: number): Hit[] => [[0, 1.3, 0, 0.95], [2, 0.3, 0, 0.7], [6, 1.3, t, 0.9], [8, 0.3, t, 0.7], [9, 1, 0, 0.75], [10, 1.3, t, 0.85], [12, 1.3, t, 0.85]];
  const a = acid(third);
  const b: Hit[] = [...acid(third + 1), [14, 1, 0, 0.8]];
  return { bars: [a, b, a, b] as HookBars };
}

/**
 * A hard techno rave hook (Karl: "better melodies", with 100 example MIDI loops from his sample pack): a riff of one to three pitches that
 * repeats every four bars, with a fill in the last bar of each phrase. See `hookBars` for the eight shapes. From the fifth bar the whole
 * riff may sit an octave higher (as in "Namel_Am"), so an eight-bar loop has a lift without a new idea.
 */
export function raveHook(o: MelodyOpts): Note[] {
  const base = rootPitch(o.root, 60);
  const { bars, half } = hookBars(o);
  const top = Math.max(...bars.flat().map((h) => degreePitch(o.scale, h[2], base)));
  const lift = o.rand() < 0.5 && top + 12 <= 90;
  const shift = half ?? (lift ? 12 : 0); // the second four bars: an octave up (Namel_Am) or down (PSP Signature 011), or none
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const up = bar % 8 >= 4 ? shift : 0;
    for (const [at, len, degree, vel] of bars[bar % 4]) {
      const pitch = degreePitch(o.scale, degree, base) + up;
      out.push({ ...note(pitch, bar * 16 + at, len, vel ?? 0.8) });
    }
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Pack riff (the hook, after Karl's 160 BPM pack)

/**
 * One-bar rhythms of hard techno riffs (16 steps, "x" = a note starts). Measured on 20 MIDI loops of Karl's 160 BPM pack
 * (SMPL_HBVC_160_Music_Loop_*): 5-9 notes a bar, mostly short, the first beat usually hit; plain rhythm patterns, no melodies.
 */
const RIFF_RHYTHMS = [
  'x..x.x..x.x.x.x.', 'x...x.x.x.x...x.', 'x.x..x.x..x.x...', 'xxxx......x.x.x.', 'x...xxx..xx.x.x.', 'x..x.x..xxx..xx.',
  'x.x...xxx.....xx', 'x.....x.x.x.x.x.', 'xx...xx.x.....x.', 'x.x.x...x...x.x.', 'x...x...x.x.x...', 'x.x.x.x...x.x.x.',
];
/** Scale degrees a riff moves on (0 root, 1 second, 2 third, 4 fifth, -1 seventh below, 7 octave): the root and its neighbours. */
const RIFF_PALETTES = [[0, -1, 2], [0, 2, 3], [0, 1, 2], [0, 2, 4], [-1, 0, 2, 4], [-1, 0, 7], [0, 4, 7], [-2, -1, 0]];

const hitsOf = (mask: string) => [...mask].flatMap((c, i) => (c === 'x' ? [i] : []));

/** The second bar answers the first: same first half, a new second half (more hits, other hits or a pause before the turn). */
function answerMask(a: string, rand: () => number): string {
  const other = pick(RIFF_RHYTHMS, rand);
  const kind = rand();
  const second = kind < 0.4 ? other.slice(8) : kind < 0.75 ? a.slice(8, 12) + 'x.x.' : a.slice(8, 12) + '.xxx';
  const b = a.slice(0, 8) + second;
  return b === a ? a.slice(0, 12) + 'xxxx' : b;
}

/**
 * The hook of a hard techno tune, built like the riffs in Karl's own pack (measured: the rhythm repeats every two bars, the second bar
 * answering the first; mostly repeated notes and steps of one or two scale degrees, the median move 0-2 semitones; 2-5 different notes
 * with the root the most common; within about an octave; short notes). A two-bar cell repeats; the last bar of every eight ends with a
 * short 16th fill into the next phrase. Not chaotic (no big jumps except the root's octave) and not one note only (at least two
 * different notes).
 */
export function packRiff(o: MelodyOpts): Note[] {
  const rand = o.rand;
  const a = pick(RIFF_RHYTHMS, rand);
  const masks = [a, answerMask(a, rand)];
  const palette = pick(RIFF_PALETTES, rand);
  const base = rootPitch(o.root, pick([48, 60, 60], rand));
  // The notes of the two-bar cell: a walk on the palette that starts on the root and mostly repeats or moves to a neighbour.
  const cell: { bar: number; step: number; degree: number }[] = [];
  const rootAt = Math.max(0, palette.indexOf(0));
  let at = rootAt; // index into the palette
  for (let bar = 0; bar < 2; bar++) {
    const sameAsA = bar === 1;
    hitsOf(masks[bar]).forEach((step, i) => {
      if (sameAsA && step < 8) {
        const twin = cell.find((c) => c.bar === 0 && c.step === step);
        if (twin) {
          cell.push({ bar, step, degree: twin.degree });
          return;
        }
      }
      if (bar === 0 && i === 0) at = rootAt;
      else if (step % 4 === 0 && rand() < 0.4) at = rootAt;
      else if (rand() < 0.7) at = at === 0 ? 1 : at === palette.length - 1 ? at - 1 : at + (rand() < 0.5 ? -1 : 1);
      cell.push({ bar, step, degree: palette[at] });
    });
  }
  // Never one note only: give the last hit of the cell the palette's other note.
  const other = palette.find((d) => ((d % 7) + 7) % 7 !== 0) ?? 2;
  if (cell.every((c) => ((c.degree % 7) + 7) % 7 === 0)) cell[cell.length - 1].degree = other;
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const own = cell.filter((c) => c.bar === bar % 2);
    const steps = own.map((c) => c.step);
    const fill = bar % 8 === 7;
    for (const [i, c] of own.entries()) {
      if (fill && c.step >= 12) continue;
      const next = steps[i + 1] ?? 16;
      const len = Math.max(1, Math.min(next - c.step, rand() < 0.65 ? 1 : 2));
      out.push(note(degreePitch(o.scale, c.degree, base), bar * 16 + c.step, len, c.step % 4 === 0 ? 0.95 : c.step % 2 === 0 ? 0.85 : 0.75));
    }
    if (fill) for (let st = 12; st < 16; st++) out.push(note(degreePitch(o.scale, st === 15 ? other : 0, base), bar * 16 + st, 1, 0.7 + 0.08 * (st - 12)));
  }
  return fit(out, o.bars);
}

/**
 * Lines that ran wild (arps and leads over two octaves, jumps of up to 29 semitones) folded into a window of `range` semitones
 * above their lowest note by octaves, so a riff stays in one register like the riffs in Karl's pack.
 */
export function foldRange(notes: Note[], range = 14): Note[] {
  if (!notes.length) return notes;
  const lo = Math.min(...notes.map((n) => n.pitch));
  return notes.map((n) => {
    let p = n.pitch;
    while (p > lo + range) p -= 12;
    return p === n.pitch ? n : { ...n, pitch: p };
  });
}

// ---------------------------------------------------------------- Screech line (hard techno)

/**
 * The line a screech synth plays (Karl's "PSP Signature Screech Loops", 5 MIDI files): ONE long note on the root, nothing else; the
 * screech sound does the moving. It starts just before the second beat (step 6 or 8), holds for 8-26 steps (the longest almost two bars)
 * and comes back every two bars. Variants: a short octave pickup before it (A6 then A5), a high note (the root two octaves up) or a low
 * one for a sub-heavy screech. The register is high (G5, E5, A5), the low variant sits near G2.
 */
export function screechLine(o: MelodyOpts): Note[] {
  const base = rootPitch(o.root, 60);
  const cell = pick(['long', 'long', 'pickup', 'low'], o.rand);
  const start = pick([6, 6, 8], o.rand);
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar += 2) {
    const at = bar * 16 + start;
    if (cell === 'long') out.push(note(degreePitch(o.scale, 0, base) + 12, at, pick([24, 26, 28], o.rand), 0.95));
    else if (cell === 'pickup') {
      out.push(note(degreePitch(o.scale, 0, base) + 24, at, 2, 0.8));
      out.push(note(degreePitch(o.scale, 0, base) + 12, at + 2, 8, 0.95));
    } else out.push(note(degreePitch(o.scale, 0, base) - 24, at, 8, 0.95));
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Rolling arp (hard techno)

/** Which chord tone (0 root, 1 third, 2 fifth, 3 octave) each of the 16 steps plays: the root and its octave bounce, with a few runs. */
const ROLL_SHAPES = [
  [0, 3, 0, 3, 1, 3, 1, 3, 0, 3, 0, 3, 2, 3, 1, 3],
  [0, 0, 3, 0, 1, 0, 3, 0, 2, 0, 3, 0, 1, 0, 3, 2],
  [0, 3, 2, 3, 0, 3, 1, 3, 0, 3, 2, 3, 1, 2, 3, 2],
];
/** The steps a rolling arp accents: 3 + 3 + 2 + 3 + 3 + 2, the pattern that makes a 16th line swing against the kick. */
const ROLL_ACCENTS = new Set([0, 3, 6, 8, 11, 14]);

/**
 * A rolling 16th arpeggio for hard techno builds and breaks: the chord's root bouncing against its octave and fifth, accented on the
 * 3+3+2 steps (the others quiet, a few gated out), one chord per bar from the progression, and a run up through the chord in the last
 * beat of every fourth bar to lead into the next phrase.
 */
export function rollArp(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const shape = pick(ROLL_SHAPES, o.rand);
  const base = rootPitch(o.root, 60);
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const deg = prog[bar % 4];
    const d = deg >= 4 ? deg - 7 : deg; // V, VI, VII below the root, like arpLine
    const tones = [d, d + 2, d + 4, d + 7];
    for (let i = 0; i < 16; i++) {
      const accent = ROLL_ACCENTS.has(i);
      const run = bar % 4 === 3 && i >= 12;
      if (!accent && !run && o.rand() < 0.12) continue;
      const tone = run ? tones[i - 12] : tones[shape[i]];
      out.push(note(degreePitch(o.scale, tone, base), bar * 16 + i, 1, run ? 0.7 + 0.08 * (i - 12) : accent ? 0.96 : 0.58));
    }
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Pad chords

/**
 * Seventh/ninth chords, one per bar, voiced wide: root low, the rest above. The chord of bar n is `prog[n % 4]`, the same as the bass, the arp and
 * the lead use, so they always agree (a pad that changed every second bar played the wrong chord under the bass half of the time). A major
 * seventh (a bright, "happy" colour) is left out: dark techno chords are triads with a minor seventh at most.
 */
export function padChords(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const base = rootPitch(o.root, 60);
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const d = prog[bar % 4];
    // A ninth only when it is a whole step above the root: a minor ninth rubs against the root.
    const wholeStepNinth = degreePitch(o.scale, d + 8, base) - degreePitch(o.scale, d, base) === 14;
    const majorSeventh = degreePitch(o.scale, d + 6, base) - degreePitch(o.scale, d, base) === 11;
    const tones = [d, d + 2, d + 4, ...(majorSeventh ? [] : [d + 6]), ...(bar % 2 === 1 && wholeStepNinth ? [d + 8] : [])];
    out.push(note(degreePitch(o.scale, d - 7, base), bar * 16, 16, 0.55));
    for (const t of tones) out.push(note(degreePitch(o.scale, t, base), bar * 16, 16, 0.68));
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Rave stabs

const STAB_RHYTHMS = [[0, 3, 6, 8, 11], [0, 3, 6, 10, 13], [2, 6, 10, 14], [0, 6, 8, 14], [3, 6, 11, 14]];

/** Short chord stabs on syncopated 16ths over the progression: triads plus the root an octave up. */
export function raveStabs(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const base = rootPitch(o.root, 60);
  const out: Note[] = [];
  let rhythm = pick(STAB_RHYTHMS, o.rand);
  for (let bar = 0; bar < o.bars; bar++) {
    if (bar % 2 === 0) rhythm = o.rand() < 0.7 ? rhythm : pick(STAB_RHYTHMS, o.rand);
    const d = prog[bar % 4];
    rhythm.forEach((at, i) => {
      for (const t of [d, d + 2, d + 4, d + 7]) out.push(note(degreePitch(o.scale, t, base), bar * 16 + at, 2, i === 0 ? 0.95 : 0.8));
    });
  }
  return fit(out, o.bars);
}

// ---------------------------------------------------------------- Schranz (Karl's "Best Schranz 2026" playlist)

/**
 * Rhythms of a Schranz riff (16 steps): the hits sit on the off-16ths around the beat, so the riff hammers between the kicks instead
 * of on them. Built from what defines the style (a one-bar loop, the kick left alone on the beat, a hit right after or right before
 * it), not from any track.
 */
const SCHRANZ_RHYTHMS = [
  [2, 3, 6, 7, 10, 11, 14],
  [1, 3, 6, 9, 11, 14, 15],
  [2, 5, 6, 10, 13, 14],
  [3, 6, 7, 11, 14, 15],
  [1, 2, 5, 9, 10, 13],
];

/**
 * A Schranz riff: one bar that repeats and hammers, almost all on the root (an octave jump on one hit gives it the bounce), the
 * tension tone on the last hit of the second and fourth bar (the flat second in the Phrygian scale, else the flat fifth's neighbour
 * in the key: the fourth), and the fourth bar dropped an octave for the turnaround. Low-mid register, short notes, for distorted
 * stabs, rave leads or a reese.
 */
export function schranzRiff(o: MelodyOpts): Note[] {
  const base = rootPitch(o.root, 48);
  const rhythm = pick(SCHRANZ_RHYTHMS, o.rand);
  const jump = rhythm[Math.floor(o.rand() * rhythm.length)];
  const tension = o.scale === 'phrygian' ? 1 : 3; // the b2, else the fourth
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const drop = bar % 4 === 3 ? -12 : 0;
    rhythm.forEach((at, i) => {
      const last = i === rhythm.length - 1;
      const degree = last && bar % 2 === 1 ? tension : 0;
      const pitch = degreePitch(o.scale, degree, base) + (at === jump ? 12 : 0) + drop;
      out.push(note(pitch, bar * 16 + at, 1, at % 4 === 2 ? 0.95 : 0.78));
    });
  }
  return fit(out, o.bars);
}

/**
 * A rework anthem: the big, slow melody a Schranz rework puts over the fast drums (the playlist is full of reworks of trance and pop
 * classics). An original line: long notes (quarters to half bars) that leap between chord tones of the progression, rising in the
 * first phrase and falling back to the root in the answer, one chord per bar. High register, for supersaws and hoovers.
 */
export function reworkAnthem(o: MelodyOpts): Note[] {
  const prog = progressionFor(o);
  const base = rootPitch(o.root, 60);
  // Rhythm per bar (start step, length in steps): a held note, a pickup, a leap.
  const cells = [
    [[0, 8], [8, 4], [12, 4]],
    [[0, 12], [12, 4]],
    [[0, 4], [4, 4], [8, 8]],
    [[0, 6], [6, 6], [12, 4]],
  ];
  const cell = pick(cells, o.rand);
  const answerCell = pick(cells, o.rand);
  const out: Note[] = [];
  for (let bar = 0; bar < o.bars; bar++) {
    const d = prog[bar % 4];
    const phrase = bar % 8;
    const rising = phrase < 4;
    const steps = rising ? cell : answerCell;
    // Chord tones the line walks through: up in the call (root, third, fifth, octave), down in the answer, ending on the key's root.
    const tones = rising ? [d, d + 2, d + 4, d + 7] : [d + 4, d + 2, d, d];
    steps.forEach(([at, len], i) => {
      const tone = phrase === 7 && i === steps.length - 1 ? 0 : tones[(i + (phrase % 4)) % tones.length];
      out.push(note(degreePitch(o.scale, tone, base), bar * 16 + at, len, i === 0 ? 0.92 : 0.8));
    });
  }
  return fit(out, o.bars);
}
