import { lowRoot } from './rootNote';

const RATE = 44100;
/** Four-on-the-floor kicks at 155 BPM: a pitch drop from 160 Hz to `f0`, then the ring of `f0`, every beat. */
function kickLoop(f0: number, bars = 4): Float32Array {
  const beat = Math.round((60 / 155) * RATE);
  const out = new Float32Array(beat * 4 * bars);
  for (let b = 0; b < 4 * bars; b++) {
    let phase = 0;
    for (let i = 0; i < beat; i++) {
      const t = i / RATE;
      const f = f0 + (160 - f0) * Math.exp(-t * 40);
      phase += (2 * Math.PI * f) / RATE;
      out[b * beat + i] = Math.sin(phase) * Math.exp(-t * 6) * 0.9;
    }
  }
  return out;
}

describe('lowRoot', () => {
  it('finds the note a kick rings on', () => {
    const a1 = lowRoot(kickLoop(55), RATE)!;
    expect(a1.name).toBe('A1');
    expect(Math.abs(a1.cents)).toBeLessThan(50);
    expect(lowRoot(kickLoop(43.65), RATE)!.pitchClass).toBe(5); // F1
    expect(lowRoot(kickLoop(49), RATE)!.pitchClass).toBe(7); // G1
    expect(lowRoot(kickLoop(58.27), RATE)!.pitchClass).toBe(10); // A#1
  });
  it('says so when the loop has no low tone', () => {
    const noise = new Float32Array(RATE * 4);
    let s = 1;
    for (let i = 0; i < noise.length; i++) {
      s = (s * 16807) % 2147483647;
      noise[i] = (s / 2147483647 - 0.5) * 0.2;
    }
    const r = lowRoot(noise, RATE);
    expect(!r || r.strength < 3).toBe(true);
  });
  it('a clip shorter than one analysis block gives nothing', () => {
    expect(lowRoot(new Float32Array(1000), RATE)).toBeNull();
  });
});
