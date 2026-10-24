import { kWeight, lufsOf, peakDbOf } from './lufs';

const sine = (freq: number, amp: number, seconds: number, rate = 48000) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / rate));

describe('lufsOf', () => {
  it('reads the BS.1770 reference: a 997 Hz sine at 0 dBFS in one channel is -3.01 LUFS', () => {
    for (const rate of [48000, 44100]) {
      const l = lufsOf([sine(997, 1, 3, rate)], rate);
      expect(Math.abs(l - -3.01)).toBeLessThan(0.15);
    }
  });

  it('stereo adds the channels, and 6 dB less level reads 6 dB quieter', () => {
    const loud = lufsOf([sine(997, 0.5, 3), sine(997, 0.5, 3)], 48000);
    const soft = lufsOf([sine(997, 0.25, 3), sine(997, 0.25, 3)], 48000);
    expect(Math.abs(loud - -6.02)).toBeLessThan(0.15);
    expect(Math.abs(loud - soft - 6.02)).toBeLessThan(0.05);
  });

  it('weights the lows down and the highs up', () => {
    const low = lufsOf([sine(30, 0.5, 3)], 48000);
    const mid = lufsOf([sine(997, 0.5, 3)], 48000);
    const high = lufsOf([sine(6000, 0.5, 3)], 48000);
    expect(low).toBeLessThan(mid - 1);
    expect(high).toBeGreaterThan(mid + 2);
  });

  it('gates silence out and reads pure silence as -Infinity', () => {
    const tone = sine(997, 0.5, 4);
    const withGap = new Float32Array(tone.length * 2);
    withGap.set(tone);
    expect(Math.abs(lufsOf([withGap], 48000) - lufsOf([tone], 48000))).toBeLessThan(0.4);
    expect(lufsOf([new Float32Array(48000)], 48000)).toBe(-Infinity);
  });

  it('kWeight passes a 1 kHz tone almost unchanged', () => {
    const y = kWeight(sine(1000, 1, 1), 48000);
    const peak = Math.max(...Array.from(y.subarray(24000)).map(Math.abs));
    expect(20 * Math.log10(peak)).toBeGreaterThan(0.3);
    expect(20 * Math.log10(peak)).toBeLessThan(1);
  });

  it('peakDbOf', () => {
    expect(peakDbOf([sine(100, 0.5, 0.1)])).toBeCloseTo(-6.02, 1);
    expect(peakDbOf([new Float32Array(10)])).toBe(-Infinity);
  });
});
