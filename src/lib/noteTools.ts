import type { Note } from '../types';
import { scaleOf, type ScaleName } from './melody';
import { seededRandom } from './patterns';

// MIDI tools for the piano roll (pure, like Ableton 12's MIDI Transformations and Generators): each takes the clip's notes and
// gives new ones, so a tap is one undo step. Pitch tools stay in the project's key and scale; the grid is 1/16 bar.

export const STEP = 1 / 16;
const EPS = 1e-9;
const clampPitch = (p: number) => Math.max(0, Math.min(127, Math.round(p)));
const clampVel = (v: number) => Math.round(Math.max(0.05, Math.min(1, v)) * 100) / 100;
const byTime = (a: Note, b: Note) => a.start - b.start || a.pitch - b.pitch;
const snap = (bars: number) => Math.round(bars / STEP) * STEP;

/** Notes that start past the clip are dropped, the rest end at the clip end at the latest; the same pitch on the same step only once. */
export function tidy(notes: Note[], bars: number): Note[] {
  const seen = new Set<string>();
  const out: Note[] = [];
  for (const n of [...notes].sort(byTime)) {
    if (n.start < -EPS || n.start >= bars - EPS) continue;
    const key = `${n.pitch}@${Math.round(n.start / STEP)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...n, pitch: clampPitch(n.pitch), velocity: clampVel(n.velocity), length: Math.max(STEP / 2, Math.min(n.length, bars - n.start)) });
  }
  return out;
}

// ---------------------------------------------------------------- scale helpers

/** Scale degree index of a pitch (whole steps through the scale, 7 per octave); a pitch out of the scale counts as the degree below. */
export function degreeOf(pitch: number, root: number, scale: ScaleName): number {
  const steps = scaleOf(scale).steps;
  const rel = pitch - root;
  const octave = Math.floor(rel / 12);
  const pc = ((rel % 12) + 12) % 12;
  let d = 0;
  for (let i = 0; i < steps.length; i++) if (steps[i] <= pc) d = i;
  return octave * 7 + d;
}

export function degreeToPitch(degree: number, root: number, scale: ScaleName): number {
  const steps = scaleOf(scale).steps;
  const octave = Math.floor(degree / 7);
  return root + 12 * octave + steps[((degree % 7) + 7) % 7];
}

export const inScale = (pitch: number, root: number, scale: ScaleName) => scaleOf(scale).steps.includes((((pitch - root) % 12) + 12) % 12);

/** The nearest pitch of the scale (a tie goes down). */
export function nearestInScale(pitch: number, root: number, scale: ScaleName): number {
  for (let d = 0; d <= 6; d++) {
    if (inScale(pitch - d, root, scale)) return pitch - d;
    if (inScale(pitch + d, root, scale)) return pitch + d;
  }
  return pitch;
}

/** "In Tonart": every note moved to the nearest tone of the scale. */
export const fitToScale = (notes: Note[], root: number, scale: ScaleName, bars: number) => tidy(notes.map((n) => ({ ...n, pitch: nearestInScale(n.pitch, root, scale) })), bars);

/** Move a pitch by whole scale steps (out-of-scale pitches are first put on the scale). */
export const scaleStep = (pitch: number, by: number, root: number, scale: ScaleName) => degreeToPitch(degreeOf(nearestInScale(pitch, root, scale), root, scale) + by, root, scale);

// ---------------------------------------------------------------- transformations

/** Play the clip backwards: the last note comes first. */
export const reverseNotes = (notes: Note[], bars: number) => tidy(notes.map((n) => ({ ...n, start: snap(bars - n.start - n.length) })), bars);

/** Mirror the line around its first note, in scale steps (up becomes down): a new line with the same rhythm. */
export function invertNotes(notes: Note[], root: number, scale: ScaleName, bars: number): Note[] {
  if (!notes.length) return notes;
  const axis = degreeOf(nearestInScale([...notes].sort(byTime)[0].pitch, root, scale), root, scale);
  return tidy(notes.map((n) => ({ ...n, pitch: degreeToPitch(2 * axis - degreeOf(nearestInScale(n.pitch, root, scale), root, scale), root, scale) })), bars);
}

/** Double time: everything twice as fast, repeated to fill the clip. */
export function doubleTime(notes: Note[], bars: number): Note[] {
  const half = notes.map((n) => ({ ...n, start: snap(n.start / 2), length: Math.max(STEP / 2, n.length / 2) }));
  return tidy([...half, ...half.map((n) => ({ ...n, start: n.start + bars / 2 }))], bars);
}

/** Half time: everything twice as slow; the second half of the clip falls off the end. */
export const halfTime = (notes: Note[], bars: number) => tidy(notes.map((n) => ({ ...n, start: n.start * 2, length: n.length * 2 })), bars);

/**
 * The breakdown version of a riff (the break of a techno tune): the same melody half as fast, at most one note per beat (the lowest that
 * starts in it), each held until the next one and a little softer, so the hook is recognisable but calm and the build can bring it back.
 */
export function breakdown(notes: Note[], bars: number): Note[] {
  const slow = halfTime(notes, bars);
  const perBeat = new Map<number, Note>();
  for (const n of slow) {
    const beat = Math.floor(n.start * 4 + EPS);
    const had = perBeat.get(beat);
    if (!had || n.start < had.start - EPS || (Math.abs(n.start - had.start) < EPS && n.pitch < had.pitch)) perBeat.set(beat, n);
  }
  const kept = [...perBeat.values()].map((n) => ({ ...n, velocity: clampVel(n.velocity * 0.8) }));
  return legato(kept, bars);
}

/** Groove: accents on the beat and the off-beat 8th, softer 16ths in between, a little life from the seed. */
export function grooveVelocity(notes: Note[], seed: number): Note[] {
  const rand = seededRandom(seed);
  return notes.map((n) => {
    const step = Math.round(n.start / STEP) % 4;
    const base = step === 0 ? 0.95 : step === 2 ? 0.82 : 0.62;
    return { ...n, velocity: clampVel(base + (rand() - 0.5) * 0.12) };
  });
}

/** Legato: each note lasts until the next one starts (chords move together). */
export function legato(notes: Note[], bars: number): Note[] {
  const starts = [...new Set(notes.map((n) => Math.round(n.start / STEP)))].sort((a, b) => a - b);
  return tidy(
    notes.map((n) => {
      const s = Math.round(n.start / STEP);
      const next = starts.find((x) => x > s);
      return { ...n, length: ((next ?? Math.round(bars / STEP)) - s) * STEP };
    }),
    bars,
  );
}

/** Staccato: short notes (a 1/32), for stabs and plucks. */
export const staccato = (notes: Note[], bars: number) => tidy(notes.map((n) => ({ ...n, length: Math.min(n.length, STEP / 2) })), bars);

/** Double every note an octave up (or down). */
export const addOctave = (notes: Note[], by: 12 | -12, bars: number) => tidy([...notes, ...notes.map((n) => ({ ...n, pitch: n.pitch + by, velocity: n.velocity * 0.85 }))], bars);

/** Chords: every single note gets the third and fifth of the scale above it (notes that already sound together stay as they are). */
export function chordify(notes: Note[], root: number, scale: ScaleName, bars: number): Note[] {
  const at = new Map<number, number>();
  for (const n of notes) at.set(Math.round(n.start / STEP), (at.get(Math.round(n.start / STEP)) ?? 0) + 1);
  const out: Note[] = [...notes];
  for (const n of notes) {
    if ((at.get(Math.round(n.start / STEP)) ?? 0) > 1) continue;
    out.push({ ...n, pitch: scaleStep(n.pitch, 2, root, scale), velocity: n.velocity * 0.9 }, { ...n, pitch: scaleStep(n.pitch, 4, root, scale), velocity: n.velocity * 0.9 });
  }
  return tidy(out, bars);
}

/** Fill: the last beat of every 4th bar becomes a burst of 16ths on the note before it, climbing at the end (like a hard techno hook). */
export function fillEnding(notes: Note[], root: number, scale: ScaleName, bars: number): Note[] {
  if (!notes.length) return notes;
  const out = [...notes];
  for (let end = Math.min(4, bars); end <= bars + EPS; end += 4) {
    const from = end - 1 / 4;
    const kept = out.filter((n) => n.start < from - EPS || n.start >= end - EPS);
    const before = [...kept].filter((n) => n.start < from).sort(byTime).pop() ?? [...notes].sort(byTime)[0];
    const burst = [0, 0, 1, 2].map((up, i) => ({ pitch: up ? scaleStep(before.pitch, up, root, scale) : before.pitch, start: from + i * STEP, length: STEP, velocity: 0.75 + i * 0.07 }));
    out.splice(0, out.length, ...kept, ...burst);
  }
  return tidy(out, bars);
}

/** Variation: a share of the notes change a little (a scale step up or down, a 16th later, a repeat), the downbeats stay as anchors. */
export function variation(notes: Note[], root: number, scale: ScaleName, bars: number, seed: number, amount = 0.3): Note[] {
  const rand = seededRandom(seed);
  const taken = new Set(notes.map((n) => `${n.pitch}@${Math.round(n.start / STEP)}`));
  const out: Note[] = [];
  for (const n of [...notes].sort(byTime)) {
    const step = Math.round(n.start / STEP);
    if (step % 16 === 0 || rand() >= amount) {
      out.push(n);
      continue;
    }
    const r = rand();
    if (r < 0.5) out.push({ ...n, pitch: scaleStep(n.pitch, rand() < 0.5 ? -1 : 1, root, scale) });
    else if (r < 0.75 && !taken.has(`${n.pitch}@${step + 1}`)) out.push({ ...n, start: n.start + STEP, length: Math.max(STEP, n.length - STEP) });
    else {
      out.push({ ...n, length: Math.min(n.length, STEP) });
      if (!taken.has(`${n.pitch}@${step + 1}`)) out.push({ ...n, start: n.start + STEP, length: STEP, velocity: n.velocity * 0.8 });
    }
  }
  return tidy(out, bars);
}

/** Call and response: bars 2 and 4 of every phrase answer bars 1 and 3 with the same rhythm, a scale step lower and back to the root at the end. */
export function answer(notes: Note[], root: number, scale: ScaleName, bars: number): Note[] {
  if (bars < 2) return notes;
  const out = notes.filter((n) => Math.floor(n.start + EPS) % 2 === 0);
  const responses: Note[] = [];
  for (const n of out) {
    const bar = Math.floor(n.start + EPS);
    if (bar + 1 >= bars) continue;
    responses.push({ ...n, start: n.start + 1, pitch: scaleStep(n.pitch, -1, root, scale) });
  }
  // The answer ends on the root of the key (near where it was).
  const byBar = new Map<number, Note[]>();
  for (const r of responses) byBar.set(Math.floor(r.start + EPS), [...(byBar.get(Math.floor(r.start + EPS)) ?? []), r]);
  for (const list of byBar.values()) {
    const last = list.sort(byTime)[list.length - 1];
    const rel = last.pitch - root;
    last.pitch = root + Math.round(rel / 12) * 12;
  }
  return tidy([...out, ...responses], bars);
}

// ---------------------------------------------------------------- generators

/** Euclid's rhythm: `pulses` hits spread as evenly as possible over `steps`, turned by `rotate`. */
export function euclid(pulses: number, steps: number, rotate = 0): boolean[] {
  const p = Math.max(0, Math.min(steps, Math.round(pulses)));
  const out = Array.from({ length: steps }, (_, i) => (i * p) % steps < p);
  const r = ((rotate % steps) + steps) % steps;
  return out.slice(steps - r).concat(out.slice(0, steps - r));
}

/** A riff on a Euclid rhythm: root, octave and fifth (or the scale's colour tone) in a short cycle, a pickup at the end of every 4 bars. */
export function euclidRiff(opts: { root: number; scale: ScaleName; bars: number; seed: number; base?: number }): Note[] {
  const rand = seededRandom(opts.seed);
  const pulses = [5, 6, 7, 9, 10, 11][Math.floor(rand() * 6)];
  const rotate = Math.floor(rand() * 4);
  const hits = euclid(pulses, 16, rotate);
  const base = opts.base ?? 48;
  const rootAt = base + opts.root - (opts.root > 6 ? 12 : 0);
  const cycles = [
    [0, 0, 7, 0],
    [0, 7, 0, 4],
    [0, 0, 0, 7, 0, 5],
    [7, 0, 0, 9],
  ];
  const cycle = cycles[Math.floor(rand() * cycles.length)];
  const notes: Note[] = [];
  let k = 0;
  const steps = Math.round(opts.bars / STEP);
  for (let s = 0; s < steps; s++) {
    if (!hits[s % 16]) continue;
    const deg = cycle[k++ % cycle.length];
    const pitch = deg === 7 ? rootAt + 12 : degreeToPitch(deg, rootAt, opts.scale);
    notes.push({ pitch, start: s * STEP, length: STEP, velocity: s % 4 === 0 ? 0.95 : 0.72 });
  }
  return fillEnding(notes, rootAt, opts.scale, opts.bars);
}

/** A small picture of the notes for an idea card: positions 0..1 in time and pitch. */
export function sketch(notes: Note[], bars: number): { x: number; w: number; y: number }[] {
  if (!notes.length) return [];
  const lo = Math.min(...notes.map((n) => n.pitch));
  const hi = Math.max(...notes.map((n) => n.pitch));
  const span = Math.max(12, hi - lo);
  return notes.map((n) => ({ x: n.start / bars, w: Math.max(0.01, n.length / bars), y: 1 - (n.pitch - lo) / span }));
}

// ---------------------------------------------------------------- articulation and density (after Cadenza's renderer and iteration)
// Ideas from Cadenza (github.com/Andrea-Cavallo/cadenza, MIT): the same notes get a style family's accent grid and gate (how hard and how
// long each 16th plays), and a finished clip can be made busier or sparser without touching its harmony. Our own code, not ported.

export type Articulation = 'groove' | 'rolling' | 'sub';
export const ARTICULATIONS: { id: Articulation; label: string; hint: string }[] = [
  { id: 'groove', label: 'Treibend', hint: 'Schlag und Off-Beat betont, kurz und knackig' },
  { id: 'rolling', label: 'Rollend', hint: 'Akzente 3+3+2 wie eine 303, sehr kurze Noten' },
  { id: 'sub', label: 'Tief', hint: 'Weich, lange Noten, wenig Akzent' },
];

/** Velocity of each 16th of a beat (4 steps) and the gate in 16ths for a note on an accented / plain step. */
const ARTIC: Record<Articulation, { accent: (step: number) => boolean; hi: number; lo: number; gateHi: number; gateLo: number }> = {
  groove: { accent: (s) => s % 4 === 0 || s % 4 === 2, hi: 0.95, lo: 0.68, gateHi: 1.5, gateLo: 0.9 },
  rolling: { accent: (s) => [0, 3, 6, 8, 11, 14].includes(s % 16), hi: 1, lo: 0.55, gateHi: 0.9, gateLo: 0.45 },
  sub: { accent: (s) => s % 4 === 0, hi: 0.82, lo: 0.7, gateHi: 4, gateLo: 3 },
};

/** The clip with a style family's accent grid and gate: notes never ring into the next start (chords move together). */
export function articulate(notes: Note[], kind: Articulation, bars: number): Note[] {
  const a = ARTIC[kind];
  const starts = [...new Set(notes.map((n) => Math.round(n.start / STEP)))].sort((x, y) => x - y);
  return tidy(
    notes.map((n) => {
      const s = Math.round(n.start / STEP);
      const hit = a.accent(s);
      const next = starts.find((x) => x > s) ?? Math.round(bars / STEP);
      return { ...n, velocity: hit ? a.hi : a.lo, length: Math.min(hit ? a.gateHi : a.gateLo, next - s) * STEP };
    }),
    bars,
  );
}

/**
 * Busier: in the gaps right after a note a short extra note is added (a repeat of it or the scale step towards the next note), about one
 * gap in three; the first note of every beat and the harmony stay. Seeded.
 */
export function busier(notes: Note[], root: number, scale: ScaleName, bars: number, seed: number): Note[] {
  const rand = seededRandom(seed);
  const total = Math.round(bars / STEP);
  const byStep = new Map<number, Note>();
  for (const n of [...notes].sort((x, y) => x.start - y.start || x.pitch - y.pitch)) {
    const s = Math.round(n.start / STEP);
    if (!byStep.has(s)) byStep.set(s, n);
  }
  const steps = [...byStep.keys()].sort((x, y) => x - y);
  const added: Note[] = [];
  for (const s of steps) {
    const gap = s + 1;
    if (gap >= total || byStep.has(gap) || rand() > 0.38) continue;
    const prev = byStep.get(s)!;
    const nextStep = steps.find((x) => x > s);
    const next = nextStep !== undefined ? byStep.get(nextStep)! : undefined;
    const pitch = next && next.pitch !== prev.pitch && rand() < 0.5 ? scaleStep(prev.pitch, next.pitch > prev.pitch ? 1 : -1, root, scale) : prev.pitch;
    added.push({ pitch, start: gap * STEP, length: STEP, velocity: clampVel(prev.velocity * 0.75) });
  }
  // A note that rang into a new note is cut there.
  const all = [...notes.map((n) => ({ ...n })), ...added];
  const starts = [...new Set(all.map((n) => Math.round(n.start / STEP)))].sort((x, y) => x - y);
  return tidy(
    all.map((n) => {
      const s = Math.round(n.start / STEP);
      const next = starts.find((x) => x > s);
      return next !== undefined && n.start + n.length > next * STEP + EPS ? { ...n, length: (next - s) * STEP } : n;
    }),
    bars,
  );
}

/** Sparser: about a third of the notes off the beat go (the softest first); every beat's first note and two notes per bar stay. Seeded. */
export function sparser(notes: Note[], bars: number, seed: number): Note[] {
  const rand = seededRandom(seed);
  const keep = new Set<Note>();
  for (let bar = 0; bar < Math.ceil(bars); bar++) {
    const own = notes.filter((n) => n.start >= bar - EPS && n.start < bar + 1 - EPS);
    const onBeat = own.filter((n) => Math.round(n.start / STEP) % 4 === 0);
    onBeat.forEach((n) => keep.add(n));
    const off = own.filter((n) => !onBeat.includes(n)).sort((x, y) => x.velocity - y.velocity || rand() - 0.5);
    const drop = Math.floor(off.length / 3 + rand() * 0.67);
    const kept = off.slice(drop);
    kept.forEach((n) => keep.add(n));
    // never thinner than two notes a bar
    for (const n of off.slice(0, drop).reverse()) if ([...keep].filter((k) => own.includes(k)).length < 2) keep.add(n);
  }
  return tidy(notes.filter((n) => keep.has(n)), bars);
}
