import { clipMelody, clipSemitones } from './audioToMidi';

const spb = 240 / 150; // a 150 BPM sample
const ev = (start: number, end: number, pitch: number, velocity = 0.9) => ({ start: start * spb, end: end * spb, pitch, velocity });

describe('clipMelody', () => {
  it('places the notes at their bars, snapped to 16ths', () => {
    const notes = clipMelody([ev(0.01, 0.24, 72), ev(0.26, 0.49, 75)], { nativeSpb: spb, analysedFrom: 0, loopBars: 0, offsetBars: 0, lengthBars: 2, semitones: 0 });
    expect(notes).toEqual([{ pitch: 72, start: 0, length: 0.25, velocity: 0.9 }, { pitch: 75, start: 0.25, length: 0.25, velocity: 0.9 }]);
  });
  it('repeats a looped sample over the clip and follows the offset', () => {
    const notes = clipMelody([ev(0, 0.5, 60), ev(1, 1.5, 63)], { nativeSpb: spb, analysedFrom: 0, loopBars: 2, offsetBars: 1, lengthBars: 4, semitones: 0 });
    expect(notes.map((n) => [n.start, n.pitch])).toEqual([[0, 63], [1, 60], [2, 63], [3, 60]]);
  });
  it('moves the pitch like the clip does and keeps one note at a time', () => {
    const notes = clipMelody([ev(0, 1, 60), ev(0.5, 1, 62)], { nativeSpb: spb, analysedFrom: 0, loopBars: 0, offsetBars: 0, lengthBars: 1, semitones: 2 });
    expect(notes).toEqual([{ pitch: 62, start: 0, length: 0.5, velocity: 0.9 }, { pitch: 64, start: 0.5, length: 0.5, velocity: 0.9 }]);
  });
});

describe('clipSemitones', () => {
  it('a clip pitch wins, a re-pitched sample moves with the tempo, a stretched one does not', () => {
    expect(clipSemitones(3, undefined, 155, 150)).toBe(3);
    expect(clipSemitones(undefined, undefined, 160, 140)).toBe(2); // 12·log2(160/140) = 2.3
    expect(clipSemitones(undefined, 'stretch', 160, 140)).toBe(0);
    expect(clipSemitones(undefined, undefined, 155)).toBe(0);
  });
});
