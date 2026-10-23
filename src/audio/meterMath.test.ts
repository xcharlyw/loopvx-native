import { LoudnessMeter, bandShares, holdPeaks, logBands, meanSquare, msToLufs, peakOf, stereoMs } from './meterMath';

describe('loudness', () => {
  it('reads a full-scale sine on both channels as about 0 LUFS (after K-weighting it is ~+0.69 dB at 1 kHz)', () => {
    // mono downmix of L = R = sin: mean square 0.5, the K filter at 997 Hz adds ~0.691 dB, the -0.691 offset takes it back
    const kWeighted = 0.5 * Math.pow(10, 0.0691);
    expect(msToLufs(stereoMs(kWeighted))).toBeCloseTo(0, 1);
  });

  it('momentary follows 0.4 s, short-term 3 s', () => {
    const m = new LoudnessMeter();
    for (let i = 0; i < 100; i++) m.push(0.01, 0.033); // 3.3 s at -20.7 LUFS
    expect(m.momentary).toBeCloseTo(msToLufs(0.01), 1);
    expect(m.shortTerm).toBeCloseTo(msToLufs(0.01), 1);
    for (let i = 0; i < 15; i++) m.push(0.1, 0.033); // half a second 10 dB louder
    expect(m.momentary).toBeCloseTo(msToLufs(0.1), 1);
    expect(m.shortTerm).toBeLessThan(msToLufs(0.1) - 3);
  });

  it('gates silence and quiet passages out of the integrated loudness', () => {
    const m = new LoudnessMeter();
    for (let i = 0; i < 300; i++) m.push(0.05, 0.033); // ~10 s loud
    const loud = m.integrated;
    for (let i = 0; i < 300; i++) m.push(0, 0.033); // 10 s silence: absolute gate (only the fade-out blocks count, < 0.2 dB)
    expect(Math.abs(m.integrated - loud)).toBeLessThan(0.2);
    for (let i = 0; i < 300; i++) m.push(0.0005, 0.033); // 20 dB quieter: relative gate
    expect(m.integrated).toBeCloseTo(loud, 0);
    m.reset();
    expect(m.integrated).toBe(-Infinity);
  });

  it('measures blocks', () => {
    expect(meanSquare([1, -1, 1, -1])).toBe(1);
    expect(peakOf([0.2, -0.7, 0.1])).toBe(0.7);
  });
});

describe('spectrum', () => {
  const rate = 48000;
  const bins = 2048;
  const tone = (hz: number) => Array.from({ length: bins }, (_, k) => (Math.abs(k * (rate / 2 / bins) - hz) < rate / 2 / bins ? -6 : -120));

  it('puts a tone into the band of its frequency', () => {
    for (const hz of [60, 1000, 8000]) {
      const bands = logBands(tone(hz), rate, 60, 0);
      const top = bands.indexOf(Math.max(...bands));
      const centre = 20 * Math.pow(1000, (top + 0.5) / 60);
      expect(Math.abs(Math.log2(centre / hz))).toBeLessThan(0.25);
    }
  });

  it('tilts around 1 kHz', () => {
    const flat = Array.from({ length: bins }, () => -40);
    const bands = logBands(flat, rate, 30, 3);
    expect(bands[0]).toBeLessThan(bands[29]);
  });

  it('holds peaks and lets them fall', () => {
    const held = holdPeaks([0, -10], [-30, -5], 0.5, 20);
    expect(held).toEqual([-10, -5]);
  });

  it('shares energy into low, mid and high', () => {
    const [low, , high] = bandShares(tone(80), rate);
    expect(low).toBeGreaterThan(0.9);
    expect(bandShares(tone(9000), rate)[2]).toBeGreaterThan(0.9);
    expect(high).toBeLessThan(0.1);
  });
});
