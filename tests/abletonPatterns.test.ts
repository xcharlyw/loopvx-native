// eslint-disable-next-line @typescript-eslint/no-require-imports
const P = require('../ableton/src/loopvx-patterns.js');

type N = { pitch: number; time: number; duration: number; velocity: number };
const MINOR = new Set([0, 2, 3, 5, 7, 8, 10]);

describe('Bridge MIDI patterns', () => {
  it('drums on a Drum Rack: kick on every beat, offbeat hat, 16th hats, clap on 2 and 4', () => {
    const kick: N[] = P.drumPattern('kick', 2, true);
    expect(kick.map((n) => n.time)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(new Set(kick.map((n) => n.pitch))).toEqual(new Set([36]));
    expect(P.drumPattern('offbeat', 1, true).map((n: N) => [n.pitch, n.time])).toEqual([[46, 0.5], [46, 1.5], [46, 2.5], [46, 3.5]]);
    const hats: N[] = P.drumPattern('hats16', 1, true);
    expect(hats).toHaveLength(16);
    expect(hats[2].velocity).toBeGreaterThan(hats[0].velocity); // the offbeat 16th is the loudest
    expect(P.drumPattern('clap', 1, true).map((n: N) => n.time)).toEqual([1, 3]);
  });

  it('drums without a Drum Rack sit on C3 (a Simpler plays the sample unchanged); the beat is all four lanes', () => {
    expect(new Set(P.drumPattern('hats16', 1, false).map((n: N) => n.pitch))).toEqual(new Set([60]));
    const beat: N[] = P.drumPattern('beat', 1, true);
    expect(new Set(beat.map((n) => n.pitch))).toEqual(new Set([36, 46, 42, 39]));
  });

  it('a snare roll gets denser and louder over the clip', () => {
    const roll: N[] = P.drumPattern('roll', 4, true);
    expect(roll).toHaveLength(2 + 4 + 8 + 16);
    expect(roll[roll.length - 1].velocity).toBeGreaterThan(roll[0].velocity);
    expect(roll[roll.length - 1].time).toBeLessThan(16);
  });

  it('every synth clip stays in the key, inside the clip, on whole 16ths', () => {
    for (const genre of P.GENRES) {
      for (const kind of P.SYNTH_KINDS) {
        for (let seed = 1; seed < 30; seed++) {
          const notes: N[] = P.synthPattern(genre, kind, 5, true, 4, seed); // F minor
          expect(notes.length).toBeGreaterThan(3);
          for (const n of notes) {
            const pc = (((n.pitch - 5) % 12) + 12) % 12;
            if (genre === 'schranz') expect([0, 1, 3, 5, 7, 8, 10]).toContain(pc);
            else expect(MINOR.has(pc)).toBe(true);
            expect(n.time).toBeGreaterThanOrEqual(0);
            expect(n.time).toBeLessThan(16);
            expect(Math.round(n.time * 4)).toBeCloseTo(n.time * 4, 6);
          }
        }
      }
    }
  });

  it('bass sits low, the trance bass rolls after each beat, other seeds give other riffs', () => {
    const bass: N[] = P.synthPattern('trance', 'bass', 0, true, 1, 3);
    expect(bass.map((n) => n.time)).toEqual([0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2.25, 2.5, 2.75, 3.25, 3.5, 3.75]);
    expect(Math.max(...bass.map((n) => n.pitch))).toBeLessThan(48);
    const a = JSON.stringify(P.synthPattern('hard-techno', 'riff', 0, true, 2, 1));
    const others = [2, 3, 4, 5, 6].map((s) => JSON.stringify(P.synthPattern('hard-techno', 'riff', 0, true, 2, s)));
    expect(others.some((o) => o !== a)).toBe(true);
    expect(JSON.stringify(P.synthPattern('hard-techno', 'riff', 0, true, 2, 1))).toBe(a);
  });

  it('names the clip', () => {
    expect(P.clipName('hats16')).toBe('Hats 16tel');
    expect(P.clipName('riff', 'trance', 'A minor')).toBe('Trance Riff (A minor)');
  });

  it('acid is a 16th line with some slides, screech holds long high notes every two bars', () => {
    const acid: N[] = P.synthPattern('hard-techno', 'acid', 5, true, 2, 4);
    expect(acid.length).toBeGreaterThan(10);
    expect(acid.some((n) => n.duration > 0.25)).toBe(true);
    const scr: N[] = P.synthPattern('schranz', 'screech', 5, true, 4, 9);
    const long = scr.filter((n) => n.duration >= 2);
    expect(long).toHaveLength(2);
    expect(long[1].time - long[0].time).toBe(8);
  });
});
