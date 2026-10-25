import { clipPitchFor, pitchText, pitchToKey, warpDrift } from './keyFit';

describe('pitchToKey', () => {
  it('leaves a sample in the project key, or in its relative key, alone', () => {
    expect(pitchToKey('F minor', 'F minor')).toBe(0);
    expect(pitchToKey('G# major', 'F minor')).toBe(0); // relative major of F minor
    expect(pitchToKey('F minor', 'G# major')).toBe(0);
  });

  it('moves a sample by the fewest semitones, up or down', () => {
    expect(pitchToKey('D minor', 'F minor')).toBe(3);
    expect(pitchToKey('G minor', 'F minor')).toBe(-2);
    expect(pitchToKey('A minor', 'F minor')).toBe(-4);
    expect(pitchToKey('C minor', 'F minor')).toBe(5);
  });

  it('uses the relative key when that is closer', () => {
    // F minor shares its notes with G# major: C major is 4 semitones above G# major, so it goes down 4
    expect(pitchToKey('C major', 'F minor')).toBe(-4);
    // D minor shares its notes with F major: E major is 1 below F major, so it goes up 1
    expect(pitchToKey('E major', 'D minor')).toBe(1);
  });

  it('reads a key without a mode as a root and a tritone goes up', () => {
    expect(pitchToKey('E', 'F minor')).toBe(1);
    expect(pitchToKey('B minor', 'F minor')).toBe(6);
  });

  it('is 0 when a key is unknown', () => {
    expect(pitchToKey(undefined, 'F minor')).toBe(0);
    expect(pitchToKey('F minor', '')).toBe(0);
  });

  it('always lands in the project key', () => {
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    for (const a of names) for (const am of ['major', 'minor']) for (const b of names) for (const bm of ['major', 'minor']) {
      const shift = pitchToKey(`${a} ${am}`, `${b} ${bm}`);
      expect(Math.abs(shift)).toBeLessThanOrEqual(6);
      const moved = names[(names.indexOf(a) + shift + 12) % 12];
      // after the move the sample's notes are the project's: same root and mode, or the relative key
      const rel = names[(names.indexOf(b) + (bm === 'minor' ? 3 : 9)) % 12];
      expect(am === bm ? moved === b : moved === rel).toBe(true);
    }
  });
});

describe('clipPitchFor', () => {
  it('gives the shift for a sample out of key', () => {
    expect(clipPitchFor({ key: 'D minor', bpm: 150 }, 150, 'F minor')).toBe(3);
  });

  it('leaves a sample in key at its own tempo, and one without a key', () => {
    expect(clipPitchFor({ key: 'F minor', bpm: 150 }, 150, 'F minor')).toBeUndefined();
    expect(clipPitchFor({ bpm: 150 }, 150, 'F minor')).toBeUndefined();
  });

  it('stretches a sample in key when a re-pitch warp would move it audibly', () => {
    // 150 -> 138 BPM re-pitched is about 1.4 semitones down: key lost, so the clip is stretched (pitch 0)
    expect(warpDrift({ bpm: 150 }, 138)).toBeCloseTo(-1.40, 1);
    expect(clipPitchFor({ key: 'F minor', bpm: 150 }, 138, 'F minor')).toBe(0);
    // a stretched sample or a tiny tempo change needs nothing
    expect(clipPitchFor({ key: 'F minor', bpm: 150, warp: 'stretch' }, 138, 'F minor')).toBeUndefined();
    expect(clipPitchFor({ key: 'F minor', bpm: 150 }, 150.5, 'F minor')).toBeUndefined();
  });
});

describe('pitchText', () => {
  it('writes the sign', () => {
    expect([pitchText(3), pitchText(-2), pitchText(0)]).toEqual(['+3', '−2', '±0']);
  });
});
