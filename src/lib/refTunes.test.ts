import { bandOf, transcribeDrums } from './drumSplit';
import { createProject } from './project';
import { barLevels } from './referenceArrange';
import { lowBand, mixBars, referenceTrack, refStructureText, structureFromMix, withReferenceTracks, withoutReferences } from './refTunes';

const RATE = 22050;
const BPM = 150;
const BAR = (RATE * 240) / BPM;

/** A synthetic club tune: per bar which parts play (kick on the beats, rumble between, off-beat hats, a saw synth). */
function tune(plan: { bars: number; kick: boolean; rumble: boolean; hats: boolean; synth: boolean }[], lead = 0): Float32Array {
  const total = plan.reduce((n, p) => n + p.bars, 0);
  const x = new Float32Array(Math.round(lead * RATE + total * BAR));
  let bar = 0;
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (const p of plan) {
    for (let b = 0; b < p.bars; b++, bar++) {
      const start = Math.round(lead * RATE + bar * BAR);
      for (let beat = 0; beat < 4; beat++) {
        const at = start + Math.round((beat * BAR) / 4);
        for (let i = 0; i < BAR / 4 && at + i < x.length; i++) {
          const t = i / RATE;
          if (p.kick) x[at + i] += 0.8 * Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9);
          if (p.rumble && t > 0.08) x[at + i] += 0.35 * Math.sin(2 * Math.PI * 45 * t) * Math.min(1, (t - 0.08) * 20);
          const hatAt = Math.round(BAR / 8);
          if (p.hats && i >= hatAt) x[at + i] += 0.25 * noise() * Math.exp(-((i - hatAt) / RATE) * 60) * (i % 2 ? 1 : -1);
          if (p.synth) x[at + i] += 0.12 * (((440 * (at + i)) / RATE) % 1 - 0.5);
        }
      }
    }
  }
  return x;
}

describe('structureFromMix', () => {
  it('reads intro, drop, break, build and drop from a whole mix', () => {
    const x = tune([
      { bars: 16, kick: true, rumble: false, hats: true, synth: false },
      { bars: 16, kick: true, rumble: true, hats: true, synth: true },
      { bars: 16, kick: false, rumble: false, hats: false, synth: true },
      { bars: 8, kick: true, rumble: false, hats: false, synth: true },
      { bars: 16, kick: true, rumble: true, hats: true, synth: true },
    ], 0.3);
    const t = transcribeDrums(x, RATE, BPM);
    expect(Math.abs(t.downbeatMs - 300)).toBeLessThan(15);
    const low = lowBand(bandOf(x, RATE, 'kick'), RATE, t.bpm, t.downbeatMs / 1000);
    // the kick is found in every bar it plays, also with the rumble ringing between the kicks
    expect(low.kick.slice(0, 72).map(Number).join('')).toBe('1'.repeat(32) + '0'.repeat(16) + '1'.repeat(24));
    const sections = structureFromMix(mixBars(t.notes, barLevels(x, RATE, t.bpm, t.downbeatMs / 1000), low));
    expect(sections.map((s) => `${s.type} ${s.bars}`)).toEqual(['intro 16', 'drop 16', 'break 16', 'build 8', 'drop 16']);
    expect(sections[2].mute).toEqual(expect.arrayContaining(['kickLoop', 'bass', 'topLoop']));
    expect(sections[0].mute).toEqual(expect.arrayContaining(['bass', 'lead']));
    expect(sections[1].mute).toBeUndefined();
    expect(refStructureText(sections, 'de')).toContain('Break 16 (Synth)');
    expect(sections[3].mute).toEqual(['topLoop', 'bass']); // the build: kick and synth, no hats, no rumble yet
    expect(refStructureText([{ type: 'break', bars: 8, mute: ['kickLoop', 'bass', 'topLoop', 'lead'] }], 'de')).toBe('Break 8 (nur Flächen)');
    expect(refStructureText(sections)).toContain('Drop 16 (kick, bass, hats, synth)');
  });

  it('flags per bar, and nothing for a tune shorter than a phrase', () => {
    const hats = [0.125, 0.375, 1.125].map((start) => ({ pitch: 42, start, length: 1 / 16, velocity: 1 }));
    const m = mixBars(hats, [1, 0.2, 0.7], { kick: [true, false, true], fill: [0.2, 0, 0.05] });
    expect(m).toEqual({ kick: [true, false, true], hats: [true, false, false], full: [true, false, false] });
    expect(structureFromMix(m)).toEqual([]);
  });

  it('splits sections over 64 bars', () => {
    const on = new Array(96).fill(true);
    expect(structureFromMix({ kick: on, hats: on, full: on }).map((s) => s.bars)).toEqual([64, 32]);
  });
});

describe('reference tracks', () => {
  it('sit muted on top from bar 1 of the tune, are replaced by a new set and keep their fader', () => {
    const p = createProject('T', 160, 'F minor');
    const ref = referenceTrack({ id: 's1', name: 'YUNTERÍA.mp3' }, { bpm: 150, offsetSec: 0.8, bars: 96 }, 8);
    expect(ref).toMatchObject({ name: 'Ref: YUNTERÍA', reference: true, muted: true });
    expect(ref.clips[0]).toMatchObject({ start: 0, length: 96, offset: 0.5 });
    const once = withReferenceTracks(p, [ref]);
    expect(once.tracks[0].id).toBe(ref.id);
    const tuned = { ...once, tracks: once.tracks.map((t) => (t.reference ? { ...t, volume: 0.9, muted: false } : t)) };
    const again = withReferenceTracks(tuned, [referenceTrack({ id: 's1', name: 'YUNTERÍA.mp3' }, { bpm: 150, offsetSec: 0.8, bars: 96 }, 8), referenceTrack({ id: 's2', name: 'Polska.wav' }, { bpm: 150, offsetSec: 0, bars: 80 }, 8)]);
    expect(again.tracks.filter((t) => t.reference).map((t) => [t.name, t.volume, t.muted])).toEqual([['Ref: YUNTERÍA', 0.9, false], ['Ref: Polska', 0.45, true]]);
    expect(withoutReferences(again).tracks).toHaveLength(p.tracks.length);
  });
});
