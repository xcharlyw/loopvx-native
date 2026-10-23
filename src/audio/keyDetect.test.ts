import { chroma, detectKey, keyFromChroma } from './keyDetect';

const RATE = 22050;
const freq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** A few seconds of a chord progression: each chord a stack of sines with some harmonics, like a filtered synth loop. */
function progression(chords: number[][], secondsEach = 1.5): Float32Array {
  const per = Math.round(secondsEach * RATE);
  const out = new Float32Array(per * chords.length);
  chords.forEach((chord, c) => {
    for (let i = 0; i < per; i++) {
      const t = i / RATE;
      let s = 0;
      for (const note of chord) for (let h = 1; h <= 3; h++) s += Math.sin(2 * Math.PI * freq(note) * h * t) / (h * h);
      out[c * per + i] = (s / chord.length) * 0.3;
    }
  });
  return out;
}

describe('key detection', () => {
  it('finds E minor in i - VI - VII - i (Em C D Em)', () => {
    const audio = progression([[52, 55, 59], [48, 52, 55], [50, 54, 57], [52, 55, 59, 64]]);
    expect(detectKey(audio, RATE)).toBe('E minor');
  });

  it('finds F# minor and F minor, the keys of many hard techno loops', () => {
    expect(detectKey(progression([[54, 57, 61], [50, 54, 57], [52, 56, 59], [54, 57, 61, 66]]), RATE)).toBe('F# minor');
    expect(detectKey(progression([[53, 56, 60], [49, 53, 56], [51, 55, 58], [53, 56, 60, 65]]), RATE)).toBe('F minor');
  });

  it('finds a major key', () => {
    expect(detectKey(progression([[48, 52, 55], [53, 57, 60], [55, 59, 62], [48, 52, 55, 60]]), RATE)).toBe('C major');
  });

  it('says nothing for silence or noise-like drums', () => {
    expect(detectKey(new Float32Array(RATE * 4), RATE)).toBeNull();
    let seed = 1;
    const noise = Float32Array.from({ length: RATE * 4 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.3);
    expect(detectKey(noise, RATE)).toBeNull();
  });

  it('builds a chromagram that peaks on the chord tones', () => {
    const c = chroma(progression([[57, 61, 64]]), RATE)!; // A major
    const top = c.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, i]) => i).sort((a, b) => a - b);
    expect(top).toEqual([1, 4, 9]); // C#, E, A
    expect(keyFromChroma(c).key).toMatch(/A major|F# minor|C# minor/);
  });
});
