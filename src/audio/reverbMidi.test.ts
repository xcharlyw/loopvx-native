// Audio → MIDI with reverb (Karl: "a melody or arp with too much reverb makes problems"): synthetic loops at 155 BPM through a Schroeder
// reverb (2 s), mixed so the reverb is as loud as the dry signal (wet = 1) or half as loud.
import { arrivalPolyphony, chordNotes, struckLine } from './chordTrack';
import { CLEAR_LINE, lineClarity, melodyNotes } from './pitchTrack';

const R = 22050;
const step = 60 / 155 / 4;
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** A detuned saw synth (three voices) playing [pitches, start s, length s]. */
function render(ev: [number[], number, number][], seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * R));
  for (const [ps, start, len] of ev) for (const m of ps) for (const c of [-12, 0, 12]) {
    const f = hz(m) * Math.pow(2, c / 1200);
    const ph = (m * 0.37 + c * 0.013) % 1;
    const from = Math.round(start * R);
    for (let i = 0; i < Math.round(len * R) && from + i < out.length; i++) {
      const t = i / R;
      const env = Math.min(1, t / 0.003) * Math.min(1, (len - t) / 0.008);
      let v = 0;
      for (let h = 1; h <= 10; h++) v += Math.sin(2 * Math.PI * (f * h * t + ph * h)) / h;
      out[from + i] += (0.06 * env * v) / ps.length;
    }
  }
  return out;
}

/** Schroeder reverb (4 combs, 2 allpasses), `rt` seconds; `wet` = reverb level against the dry signal (1 = as loud). */
function reverb(x: Float32Array, wet: number, rt = 2): Float32Array {
  const y = new Float32Array(x.length);
  for (const d0 of [1557, 1617, 1491, 1422]) {
    const d = Math.round((d0 * R) / 44100);
    const g = Math.pow(10, (-3 * d) / (rt * R));
    const buf = new Float32Array(d);
    let k = 0;
    for (let i = 0; i < x.length; i++) {
      const o = buf[k];
      buf[k] = x[i] + o * g;
      k = (k + 1) % d;
      y[i] += o / 4;
    }
  }
  for (const d0 of [225, 556]) {
    const d = Math.round((d0 * R) / 44100);
    const buf = new Float32Array(d);
    let k = 0;
    for (let i = 0; i < y.length; i++) {
      const b = buf[k];
      const v = y[i] + b * 0.5;
      buf[k] = v;
      y[i] = b - v * 0.5;
      k = (k + 1) % d;
    }
  }
  let ex = 0;
  let ey = 0;
  for (let i = 0; i < x.length; i++) {
    ex += x[i] * x[i];
    ey += y[i] * y[i];
  }
  const k = Math.sqrt(ex / ey) * wet;
  return Float32Array.from(x, (v, i) => v + y[i] * k);
}

const opts = { minGap: step / 2, grid: step };
const ARP = [57, 60, 64, 69, 64, 60, 57, 60, 64, 69, 64, 60, 57, 60, 64, 69];
const arpLoop = (wet: number) => reverb(render(ARP.map((p, i) => [[p], i * step, step * 0.7]), 18 * step), wet);
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
const stabLoop = (wet: number) => {
  const ev: [number[], number, number][] = [];
  CHORDS.forEach((c, b) => [0, 3, 6, 10].forEach((s) => ev.push([c, b * 16 * step + s * step, step * 1.2])));
  return reverb(render(ev, 66 * step), wet);
};
const at16 = (notes: { start: number; pitch: number }[]) => notes.map((n) => [Math.round(n.start / step), n.pitch]);

describe('Audio → MIDI with reverb', () => {
  it.each([0.5, 1])('an arp soaked in reverb (wet %p) is still read note for note', (wet) => {
    const x = arpLoop(wet);
    expect(lineClarity(x, R)).toBeLessThan(CLEAR_LINE); // too wet for the frame tracker
    expect(at16(struckLine(x, R, opts))).toEqual(ARP.map((p, i) => [i, p]));
  });

  it.each([0, 0.5, 1])('auto mode reads an arp as a line, not chords (wet %p)', (wet) => {
    expect(arrivalPolyphony(arpLoop(wet), R, opts)).toBeLessThan(0.4);
  });

  it.each([0, 0.5, 1])('auto mode reads stabs as chords (wet %p)', (wet) => {
    expect(arrivalPolyphony(stabLoop(wet), R, opts)).toBeGreaterThanOrEqual(0.4);
  });

  it('a dry arp keeps the frame tracker (its period is clear)', () => {
    const x = arpLoop(0);
    expect(lineClarity(x, R)).toBeGreaterThanOrEqual(CLEAR_LINE);
    expect(melodyNotes(x, R).map((n) => n.pitch)).toEqual(ARP);
  });

  const stabChords = (wet: number) => {
    const got = new Map<number, number[]>();
    for (const n of chordNotes(stabLoop(wet), R, opts)) got.set(Math.round(n.start / step), [...(got.get(Math.round(n.start / step)) ?? []), n.pitch]);
    return { got, want: CHORDS.flatMap((c, b) => [0, 3, 6, 10].map((s) => [b * 16 + s, c] as const)) };
  };

  // The test reverb's comb filters ring at fixed frequencies (every ~28 Hz), which a real reverb does not; under it a low chord tone can come
  // out a semitone off, so the chords are checked for two of three tones, the onsets exactly.
  it('stabs with some reverb (wet 0.5): every stab on its 16th, at least two of its three tones', () => {
    const { got, want } = stabChords(0.5);
    expect([...got.keys()].sort((a, b) => a - b)).toEqual(want.map(([s]) => s));
    for (const [s, c] of want) expect(c.filter((p) => got.get(s)?.includes(p)).length).toBeGreaterThanOrEqual(2);
  });

  it('stabs soaked in reverb (wet 1): every stab on its 16th, at least two of its three tones in nearly all', () => {
    const { got, want } = stabChords(1);
    expect([...got.keys()].sort((a, b) => a - b)).toEqual(want.map(([s]) => s));
    const good = want.filter(([s, c]) => c.filter((p) => got.get(s)?.includes(p)).length >= 2).length;
    expect(good).toBeGreaterThanOrEqual(want.length - 1);
  });

  it('a dry legato pad on the grid: one chord per change, held tones kept', () => {
    const x = render([[[57, 60, 64], 0, 16 * step], [[53, 57, 60], 16 * step, 16 * step]], 34 * step);
    const got = new Map<number, number[]>();
    for (const n of chordNotes(x, R, opts)) got.set(Math.round(n.start / step), [...(got.get(Math.round(n.start / step)) ?? []), n.pitch]);
    expect([...got.entries()]).toEqual([[0, [57, 60, 64]], [16, [53, 57, 60]]]);
  });
});
