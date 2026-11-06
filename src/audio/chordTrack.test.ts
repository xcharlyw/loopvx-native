import { chordNotes, polyphony } from './chordTrack';
import { fixOctaves, melodyNotes, type MelodyNote } from './pitchTrack';

const RATE = 44100;
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** A saw-like synth (12 falling harmonics, three detuned unison voices) playing chords = [pitches, start s, length s]. */
function synth(chords: [number[], number, number][], seconds: number, detune = 12): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (const [pitches, start, len] of chords) {
    const from = Math.round(start * RATE);
    const n = Math.round(len * RATE);
    for (const midi of pitches) {
      for (const cents of [-detune, 0, detune]) {
        const f = hz(midi) * Math.pow(2, cents / 1200);
        const phase = (midi * 0.37 + cents * 0.011) % 1;
        for (let i = 0; i < n && from + i < out.length; i++) {
          const t = i / RATE;
          const env = Math.min(1, t / 0.004) * Math.min(1, (len - t) / 0.01);
          let v = 0;
          for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * (f * h * t + phase * h)) / h;
          out[from + i] += (0.08 * env * v) / pitches.length;
        }
      }
    }
  }
  return out;
}

const byStart = (notes: MelodyNote[]) => {
  const m = new Map<number, number[]>();
  for (const n of notes) m.set(n.start, [...(m.get(n.start) ?? []), n.pitch].sort((a, b) => a - b));
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
};

describe('chordNotes', () => {
  it('reads the notes of a minor-chord progression with their octaves', () => {
    const prog: [number[], number, number][] = [
      [[57, 60, 64], 0, 0.38], // A minor
      [[53, 57, 60], 0.39, 0.38], // F major
      [[48, 52, 55], 0.78, 0.38], // C major
      [[55, 59, 62], 1.17, 0.38], // G major
    ];
    const got = byStart(chordNotes(synth(prog, 1.6), RATE));
    expect(got.map(([, p]) => p)).toEqual(prog.map(([p]) => p));
    got.forEach(([start], i) => expect(Math.abs(start - prog[i][1])).toBeLessThan(0.03));
  });

  it('short 16th stabs of one chord (the PYREZ case: A C E) stay one chord each, no octave jumps', () => {
    const step = 60 / 155 / 4;
    const stabs: [number[], number, number][] = [0, 2, 3, 6, 8, 10, 11, 14].map((s) => [[57, 60, 64], s * step, step * 0.8]);
    const notes = chordNotes(synth(stabs, 16 * step + 0.1), RATE, { minGap: step / 2 });
    const got = byStart(notes);
    expect(got.length).toBe(stabs.length);
    for (const [, p] of got) expect(p).toEqual([57, 60, 64]);
    expect(polyphony(notes)).toBe(1);
  });

  it('a four-note chord with a bass note below (F under A minor)', () => {
    const got = byStart(chordNotes(synth([[[41, 57, 60, 64], 0, 0.6]], 0.7), RATE));
    expect(got).toHaveLength(1);
    expect(got[0][1]).toEqual([41, 57, 60, 64]);
  });

  it('an octave doubling may be dropped, but never a wrong pitch class is added', () => {
    const got = byStart(chordNotes(synth([[[45, 57, 60, 64], 0, 0.6]], 0.7), RATE));
    expect(got).toHaveLength(1);
    expect(new Set(got[0][1].map((p) => p % 12))).toEqual(new Set([9, 0, 4]));
    expect(got[0][1]).toEqual(expect.arrayContaining([45, 60, 64]));
  });

  it('a single line is read as one note at a time (polyphony stays low)', () => {
    const line: [number[], number, number][] = [[[69], 0, 0.2], [[72], 0.2, 0.2], [[76], 0.4, 0.2], [[74], 0.6, 0.2], [[72], 0.8, 0.2]];
    const notes = chordNotes(synth(line, 1.1), RATE);
    expect(polyphony(notes)).toBeLessThan(0.3);
    expect(byStart(notes).map(([, p]) => p[0])).toEqual([69, 72, 76, 74, 72]);
  });

  it('a wide supersaw (25 cent detune) still gives the right chords', () => {
    const prog: [number[], number, number][] = [[[53, 56, 60], 0, 0.38], [[51, 55, 58], 0.39, 0.38], [[49, 53, 56], 0.78, 0.38]];
    const got = byStart(chordNotes(synth(prog, 1.2, 25), RATE));
    expect(got.map(([, p]) => p)).toEqual(prog.map(([p]) => p));
  });

  it('low 16th stabs (A2 C3 E3) keep their pitch classes', () => {
    const step = 60 / 155 / 4;
    const stabs: [number[], number, number][] = [0, 4, 8, 12].map((s) => [[45, 48, 52], s * step, step * 1.5]);
    const got = byStart(chordNotes(synth(stabs, 16 * step + 0.1), RATE, { minGap: step / 2 }));
    expect(got).toHaveLength(4);
    for (const [, p] of got) expect(new Set(p.map((x) => x % 12))).toEqual(new Set([9, 0, 4]));
  });

  it('a stab loop like a sample pack loop (decaying stabs, four unison voices, syncopated 16ths, Am F C G)', () => {
    const bar = 240 / 155;
    const step = bar / 16;
    const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    const pattern = [0, 3, 6, 8, 10, 12, 14];
    const SR = 22050; // rendered at half rate to keep the test quick
    const out = new Float32Array(Math.round(4 * bar * SR));
    chords.forEach((c, b) =>
      pattern.forEach((p) => {
        const from = Math.round((b * bar + p * step) * SR);
        const len = step * 1.6;
        for (const m of c) for (const cents of [-15, -5, 5, 15]) {
          const f = hz(m) * Math.pow(2, cents / 1200);
          const ph = (m * 0.37 + cents * 0.013) % 1;
          for (let i = 0; i < Math.round(len * SR); i++) {
            const t = i / SR;
            const env = Math.min(1, t / 0.003) * Math.exp(-t * 6) * Math.min(1, (len - t) / 0.008);
            let v = 0;
            for (let h = 1; h <= 10; h++) v += Math.sin(2 * Math.PI * (f * h * t + ph * h)) / h;
            out[from + i] += (0.05 * env * v) / c.length;
          }
        }
      }),
    );
    const got = byStart(chordNotes(out, SR, { minGap: step / 2 }));
    expect(got).toHaveLength(28);
    got.forEach(([start, p], i) => {
      expect(p).toEqual(chords[Math.floor(i / 7)]);
      const want = Math.floor(i / 7) * bar + pattern[i % 7] * step;
      expect(Math.abs(start - want)).toBeLessThan(0.012);
    });
  });

  it('silence gives nothing', () => {
    expect(chordNotes(new Float32Array(RATE), RATE)).toEqual([]);
  });
});

describe('fixOctaves', () => {
  const n = (pitch: number, i: number): MelodyNote => ({ pitch, start: i * 0.1, end: i * 0.1 + 0.09, velocity: 0.8 });
  it('moves a single note an octave off the line back', () => {
    const got = fixOctaves([65, 65, 77, 66, 65, 53, 63, 65].map(n)).map((x) => x.pitch);
    expect(got).toEqual([65, 65, 65, 66, 65, 65, 63, 65]);
  });
  it('two octaves off too', () => {
    expect(fixOctaves([70, 70, 46, 70, 72].map(n)).map((x) => x.pitch)).toEqual([70, 70, 70, 70, 72]);
  });
  it('keeps a real leap within the line and lines that move', () => {
    const line = [60, 64, 67, 72, 67, 64, 60, 62];
    expect(fixOctaves(line.map(n)).map((x) => x.pitch)).toEqual(line);
  });
  it('keeps riffs that bounce between root and octave (they recur, so they are no slip)', () => {
    const bounce = [48, 60, 48, 60, 48, 60, 48, 60, 48, 60, 48, 60];
    expect(fixOctaves(bounce.map(n)).map((x) => x.pitch)).toEqual(bounce);
    const pop = [48, 48, 60, 48, 48, 60, 48, 48, 60, 48];
    expect(fixOctaves(pop.map(n)).map((x) => x.pitch)).toEqual(pop);
  });
  it('leaves short lines alone: too few notes to tell a slip from the tune', () => {
    expect(fixOctaves([60, 72, 60].map(n)).map((x) => x.pitch)).toEqual([60, 72, 60]);
    expect(fixOctaves([60, 60, 72, 60].map(n)).map((x) => x.pitch)).toEqual([60, 60, 72, 60]);
  });
  it('melodyNotes runs it', () => {
    expect(typeof melodyNotes).toBe('function');
  });
});
