import { melodyNotes } from './pitchTrack';

const RATE = 44100;
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** A saw-like lead (eight harmonics, falling) playing `notes` = [midi, start s, length s], with a short attack and release. */
function lead(notes: [number, number, number][], seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (const [midi, start, len] of notes) {
    const f = hz(midi);
    const from = Math.round(start * RATE);
    const n = Math.round(len * RATE);
    for (let i = 0; i < n && from + i < out.length; i++) {
      const t = i / RATE;
      const env = Math.min(1, t / 0.004) * Math.min(1, (len - t) / 0.01);
      let v = 0;
      for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      out[from + i] += 0.3 * env * v;
    }
  }
  return out;
}

describe('melodyNotes', () => {
  it('reads the pitches and timing of a lead line', () => {
    const line: [number, number, number][] = [[77, 0, 0.29], [75, 0.29, 0.29], [72, 0.58, 0.19], [73, 0.77, 0.39], [72, 1.16, 0.19], [68, 1.35, 0.19]];
    const got = melodyNotes(lead(line, 1.7), RATE);
    expect(got.map((n) => n.pitch)).toEqual(line.map(([p]) => p));
    got.forEach((n, i) => expect(Math.abs(n.start - line[i][1])).toBeLessThan(0.03));
  });
  it('keeps a repeated note apart when it is played again', () => {
    const line: [number, number, number][] = [[65, 0, 0.15], [65, 0.2, 0.15], [65, 0.4, 0.15], [72, 0.6, 0.3]];
    const got = melodyNotes(lead(line, 1), RATE);
    expect(got.map((n) => n.pitch)).toEqual([65, 65, 65, 72]);
  });
  it('a note that swells in slowly stays one note', () => {
    const f = hz(69);
    const len = 0.8;
    const out = new Float32Array(Math.round(len * RATE));
    for (let i = 0; i < out.length; i++) {
      const t = i / RATE;
      // 200 ms rise from almost nothing, the way a pad or a pumped lead comes in.
      const env = Math.min(1, (0.02 + t / 0.2) ** 2) * Math.min(1, (len - t) / 0.01);
      let v = 0;
      for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      out[i] = 0.3 * env * v;
    }
    const got = melodyNotes(out, RATE);
    expect(got.map((n) => n.pitch)).toEqual([69]);
  });
  it('a note ends where it stops, not a frame later', () => {
    const got = melodyNotes(lead([[69, 0, 0.3]], 0.6), RATE);
    expect(got).toHaveLength(1);
    expect(Math.abs(got[0].end - 0.3)).toBeLessThan(0.008); // one frame (11.6 ms) too long before
  });
  it('low bass notes and high leads both work', () => {
    expect(melodyNotes(lead([[41, 0, 0.4], [44, 0.5, 0.4]], 1), RATE).map((n) => n.pitch)).toEqual([41, 44]);
    expect(melodyNotes(lead([[89, 0, 0.3], [91, 0.35, 0.3]], 0.8), RATE).map((n) => n.pitch)).toEqual([89, 91]);
  });
  it('a detuned unison lead (three saws, ±15 cents) still reads as one line', () => {
    const line: [number, number, number][] = [[72, 0, 0.3], [75, 0.35, 0.3], [70, 0.7, 0.3]];
    const mix = new Float32Array(Math.round(1.1 * RATE));
    for (const cents of [-15, 0, 15]) {
      const voice = lead(line.map(([p, s, l]) => [p + cents / 100, s, l] as [number, number, number]), 1.1);
      for (let i = 0; i < mix.length; i++) mix[i] += voice[i] / 3;
    }
    expect(melodyNotes(mix, RATE).map((n) => n.pitch)).toEqual([72, 75, 70]);
  });
  it('noise gives no notes', () => {
    const x = new Float32Array(RATE);
    let s = 7;
    for (let i = 0; i < x.length; i++) {
      s = (s * 16807) % 2147483647;
      x[i] = (s / 2147483647 - 0.5) * 0.5;
    }
    expect(melodyNotes(x, RATE).length).toBeLessThanOrEqual(1);
  });
});
