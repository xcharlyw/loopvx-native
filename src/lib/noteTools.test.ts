import type { Note } from '../types';
import { breakdown, 
  addOctave, answer, chordify, degreeOf, degreeToPitch, doubleTime, euclid, euclidRiff, fillEnding, fitToScale, grooveVelocity, halfTime,
  inScale, invertNotes, legato, nearestInScale, reverseNotes, scaleStep, sketch, staccato, tidy, variation,
} from './noteTools';

const n = (pitch: number, step: number, len = 1, velocity = 0.8): Note => ({ pitch, start: step / 16, length: len / 16, velocity });
const F = 5; // F minor
const steps = (notes: Note[]) => notes.map((x) => Math.round(x.start * 16));

describe('scale helpers', () => {
  it('walks the scale in degrees', () => {
    expect(degreeToPitch(degreeOf(65, F, 'minor'), F, 'minor')).toBe(65);
    expect(scaleStep(65, 1, F, 'minor')).toBe(67); // F -> G
    expect(scaleStep(65, 2, F, 'minor')).toBe(68); // F -> Ab
    expect(scaleStep(65, -1, F, 'minor')).toBe(63); // F -> Eb
    expect(scaleStep(65, 7, F, 'minor')).toBe(77);
  });
  it('snaps out-of-key notes to the nearest key tone', () => {
    expect(inScale(66, F, 'minor')).toBe(false); // F#
    expect(nearestInScale(66, F, 'minor')).toBe(65);
    const fitted = fitToScale([n(66, 0), n(69, 4)], F, 'minor', 1);
    expect(fitted.every((x) => inScale(x.pitch, F, 'minor'))).toBe(true);
  });
});

describe('transformations', () => {
  const line = [n(65, 0, 2), n(68, 4), n(72, 8), n(70, 12, 4)];
  it('reverses in time', () => {
    expect(steps(reverseNotes(line, 1))).toEqual([0, 7, 11, 14]);
    expect(reverseNotes(line, 1)[0].pitch).toBe(70);
  });
  it('mirrors around the first note in scale steps, keeping the rhythm and the key', () => {
    const inv = invertNotes(line, F, 'minor', 1);
    expect(steps(inv)).toEqual(steps(line));
    expect(inv[0].pitch).toBe(65);
    expect(inv[1].pitch).toBeLessThan(65); // up became down
    expect(inv.every((x) => inScale(x.pitch, F, 'minor'))).toBe(true);
  });
  it('doubles and halves the time inside the clip', () => {
    const d = doubleTime(line, 1);
    expect(d).toHaveLength(8);
    expect(steps(d).slice(0, 4)).toEqual([0, 2, 4, 6]);
    const h = halfTime(line, 1);
    expect(steps(h)).toEqual([0, 8]);
  });
  it('legato fills up to the next note, staccato makes short notes', () => {
    expect(legato(line, 1).map((x) => Math.round(x.length * 16))).toEqual([4, 4, 4, 4]);
    expect(staccato(line, 1).every((x) => x.length <= 1 / 32 + 1e-9)).toBe(true);
  });
  it('grooves the velocity: beats loudest, in-between 16ths softest', () => {
    const g = grooveVelocity([n(65, 0), n(65, 1), n(65, 2)], 1);
    expect(g[0].velocity).toBeGreaterThan(g[2].velocity);
    expect(g[2].velocity).toBeGreaterThan(g[1].velocity);
  });
  it('adds octaves and in-key chords', () => {
    expect(addOctave([n(65, 0)], 12, 1).map((x) => x.pitch)).toEqual([65, 77]);
    const c = chordify([n(65, 0)], F, 'minor', 1);
    expect(c.map((x) => x.pitch).sort()).toEqual([65, 68, 72]); // F minor triad
  });
  it('fills the last beat of every 4th bar with a 16th burst', () => {
    const notes = [n(65, 0, 4), n(65, 16, 4), n(65, 32, 4), n(65, 48, 4), n(65, 60, 4)];
    const f = fillEnding(notes, F, 'minor', 4);
    const last = f.filter((x) => x.start >= 3.75 - 1e-9);
    expect(steps(last)).toEqual([60, 61, 62, 63]);
    expect(last.every((x) => inScale(x.pitch, F, 'minor'))).toBe(true);
  });
  it('varies a few notes but keeps the downbeats and the key', () => {
    const riff = Array.from({ length: 32 }, (_, i) => n(65 + (i % 3 === 0 ? 3 : 0), i));
    const v = variation(riff, F, 'minor', 2, 7, 0.5);
    expect(v.find((x) => x.start === 0)?.pitch).toBe(68);
    expect(v.find((x) => x.start === 1)?.pitch).toBe(65);
    expect(v.every((x) => inScale(x.pitch, F, 'minor'))).toBe(true);
    expect(JSON.stringify(v)).not.toBe(JSON.stringify(riff));
    expect(variation(riff, F, 'minor', 2, 7, 0.5)).toEqual(v); // same seed, same variation
  });
  it('answers bar 1 in bar 2 with the same rhythm, ending on the root', () => {
    const call = [n(68, 0), n(72, 4), n(70, 8)];
    const a = answer(call, F, 'minor', 2);
    const second = a.filter((x) => x.start >= 1);
    expect(steps(second)).toEqual([16, 20, 24]);
    expect(((second[2].pitch - F) % 12 + 12) % 12).toBe(0);
  });
  it('tidy keeps notes inside the clip and drops doubles', () => {
    expect(tidy([n(60, 0), n(60, 0), n(60, 20)], 1)).toHaveLength(1);
  });
});

describe('generators', () => {
  it('spreads Euclid hits evenly', () => {
    expect(euclid(4, 16).map(Number).join('')).toBe('1000100010001000');
    expect(euclid(5, 8).filter(Boolean)).toHaveLength(5);
    expect(euclid(3, 8, 1)[1]).toBe(true);
  });
  it('builds a Euclid riff in key that fills the clip', () => {
    const r = euclidRiff({ root: F, scale: 'minor', bars: 4, seed: 3 });
    expect(r.length).toBeGreaterThan(16);
    expect(r.every((x) => inScale(x.pitch, F, 'minor'))).toBe(true);
    expect(Math.max(...r.map((x) => x.start))).toBeGreaterThan(3.5);
  });
  it('sketches notes into 0..1 for the idea cards', () => {
    const sk = sketch([n(60, 0), n(72, 8)], 1);
    expect(sk[0]).toEqual({ x: 0, w: 1 / 16, y: 1 });
    expect(sk[1].y).toBe(0);
  });
});

describe('breakdown', () => {
  it('plays the riff half as fast, one held note per beat, softer', () => {
    const riff = [0, 3, 6, 9, 10, 13, 14].map((s, i) => ({ pitch: 60 + (i % 2) * 7, start: s / 16, length: 1 / 16, velocity: 1 }));
    const out = breakdown(riff, 1);
    // half time: steps 0, 6, 12 land in beats 0, 1, 3 (steps 18+ fall off the 1-bar clip); one note per beat
    expect(out.map((n) => Math.round(n.start * 16))).toEqual([0, 6, 12]);
    expect(out.map((n) => Math.round(n.length * 16))).toEqual([6, 6, 4]); // held until the next note / the clip end
    expect(out.every((n) => n.velocity === 0.8)).toBe(true);
  });
});
