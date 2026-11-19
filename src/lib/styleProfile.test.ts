import { inScale } from './noteTools';
import { EMPTY_PROFILE, canGenerate, cleanMask, cleanProfile, learnKept, learnedRiff, parseStyleTrack, profileText, riffFeatures, summarize, summaryText, vocalStyleText, withTrack, withoutTrack, type StyleTrack } from './styleProfile';
import type { Note } from '../types';

const answer = {
  genre: 'Schranz',
  bpm: '156',
  key: 'F minor',
  energy: 12,
  kick: 'distorted, long rumble',
  lead: { type: 'SCREECH', rhythm: '..x..x..x..x.x..extra', contour: [0, 0, 7, 1, 'x', 99], register: 'high', sound: 'detuned saw screech' },
  groove: { hats: '..x...x...x...x.', clap: '....x.......x...' },
  vocal: { delivery: 'chant', style: 'female, distorted', words: 'one-word shouts' },
  arrangement: { introBars: 16, breakBars: 32, dropBars: 32 },
  summary: 'Treibend und roh.',
};

const track = (id: string, over: Partial<StyleTrack> = {}): StyleTrack => ({ ...parseStyleTrack(answer, id, id)!, ...over });

describe('parseStyleTrack', () => {
  it('checks every field', () => {
    const t = parseStyleTrack(answer, 's1', 'Tune')!;
    expect(t.genre).toBe('Schranz');
    expect(t.bpm).toBe(156);
    expect(t.energy).toBe(10);
    expect(t.lead).toEqual({ type: 'screech', rhythm: '..x..x..x..x.x..', contour: [0, 0, 7, 1, 14], register: 'high', sound: 'detuned saw screech' });
    expect(t.groove.perc).toBe('................');
    expect(t.vocal.delivery).toBe('chant');
    expect(t.arrangement.breakBars).toBe(32);
  });
  it('rejects answers that describe nothing', () => {
    expect(parseStyleTrack(null, 's', 'n')).toBeNull();
    expect(parseStyleTrack({ lead: {} }, 's', 'n')).toBeNull();
  });
  it('defaults unknown values', () => {
    const t = parseStyleTrack({ genre: 'techno', lead: { type: 'banjo' }, vocal: { delivery: 'yodel' } }, 's', 'n')!;
    expect(t.lead.type).toBe('riff');
    expect(t.vocal.delivery).toBe('none');
    expect(t.energy).toBe(5);
  });
});

describe('masks', () => {
  it('reads hit-like characters and pads', () => {
    expect(cleanMask('x...|X...|1...')).toBe('x...x...x.......');
    expect(cleanMask(undefined)).toBe('................');
  });
});

describe('profile', () => {
  it('adds, replaces and forgets tunes', () => {
    let p = withTrack(EMPTY_PROFILE, track('a'));
    p = withTrack(p, track('b'));
    p = withTrack(p, track('a', { genre: 'hardgroove' }));
    expect(p.tracks.map((t) => t.sampleId)).toEqual(['a', 'b']);
    expect(p.tracks[0].genre).toBe('hardgroove');
    expect(withoutTrack(p, 'a').tracks.map((t) => t.sampleId)).toEqual(['b']);
  });
  it('survives broken stored values', () => {
    expect(cleanProfile(null)).toEqual(EMPTY_PROFILE);
    expect(cleanProfile({ tracks: [{ x: 1 }], kept: [{ rhythm: 'x.x', contour: [0, 'a', 2] }] })).toEqual({ tracks: [], kept: [{ rhythm: 'x.x.............', contour: [0, 2], at: 0 }] });
  });
  it('summarizes what the tunes have in common', () => {
    const p = withTrack(withTrack(withTrack(EMPTY_PROFILE, track('a')), track('b', { bpm: 150, lead: { ...track('b').lead, type: 'riff' } })), track('c', { bpm: 160 }));
    const s = summarize(p);
    expect(s.tunes).toBe(3);
    expect(s.bpm).toBe(156);
    expect(s.leads[0]).toBe('screech');
    expect(s.genres).toEqual(['schranz']);
    expect(s.leadSteps[2]).toBe(1);
    expect(s.leadSteps[0]).toBe(0);
    expect(s.breakBars).toBe(32);
    expect(summaryText(p)).toContain('3 Tunes · schranz · 156 BPM · Lead: Screech, Riff · Vocals: Chant');
    expect(summaryText(EMPTY_PROFILE)).toBe('Noch nichts gelernt.');
  });
  it('writes the prompt texts', () => {
    const p = withTrack(EMPTY_PROFILE, track('a'));
    const text = profileText(p);
    expect(text).toContain('LEARNED STYLE');
    expect(text).toContain('..x..x..x..x.x..');
    expect(text).toContain('structure: intro about 16 bars');
    expect(vocalStyleText(p)).toContain('chant: female, distorted');
    expect(profileText(EMPTY_PROFILE)).toBe('');
    expect(vocalStyleText(withTrack(EMPTY_PROFILE, track('a', { vocal: { delivery: 'none', style: '', words: '' } })))).toBe('');
  });
});

describe('learning from kept ideas', () => {
  const riff: Note[] = [
    { pitch: 53, start: 2 / 16, length: 1 / 16, velocity: 1 }, // F2 root
    { pitch: 56, start: 5 / 16, length: 1 / 16, velocity: 1 }, // Ab = third
    { pitch: 65, start: 8 / 16, length: 1 / 16, velocity: 1 }, // F3 = octave
    { pitch: 60, start: 1 + 2 / 16, length: 1 / 16, velocity: 1 }, // bar 2 is ignored
  ];
  it('reads rhythm and contour of the first bar', () => {
    expect(riffFeatures(riff, 5, 'minor')).toEqual({ rhythm: '..x..x..x.......', contour: [0, 2, 7], at: 0 });
    expect(riffFeatures(riff.slice(0, 1), 5, 'minor')).toBeNull();
  });
  it('keeps each idea once, newest first', () => {
    const idea = riffFeatures(riff, 5, 'minor')!;
    let p = learnKept(EMPTY_PROFILE, idea, 1);
    p = learnKept(p, { rhythm: 'x...............', contour: [0], at: 0 }, 2);
    p = learnKept(p, idea, 3);
    expect(p.kept.map((k) => k.at)).toEqual([3, 2]);
  });
});

describe('learnedRiff', () => {
  it('needs something learned', () => {
    expect(canGenerate(EMPTY_PROFILE)).toBe(false);
    expect(learnedRiff(EMPTY_PROFILE, { root: 5, scale: 'minor', bars: 4, seed: 1 })).toEqual([]);
  });
  it('plays a learned rhythm in the project key, a 4-bar phrase ending low', () => {
    const p = withTrack(EMPTY_PROFILE, track('a', { lead: { type: 'riff', rhythm: '..x..x..x..x.x..', contour: [0, 0, 2, 4, 7], register: 'mid', sound: '' } }));
    expect(canGenerate(p)).toBe(true);
    for (const seed of [1, 2, 3]) {
      const notes = learnedRiff(p, { root: 9, scale: 'minor', bars: 8, seed });
      expect(notes.every((n) => inScale(n.pitch, 9, 'minor'))).toBe(true);
      const bar1 = notes.filter((n) => n.start < 1).map((n) => Math.round(n.start * 16));
      expect(bar1).toEqual([2, 5, 8, 11, 13]);
      const bar5 = notes.filter((n) => n.start >= 4 && n.start < 5).map((n) => n.pitch);
      expect(bar5).toEqual(notes.filter((n) => n.start < 1).map((n) => n.pitch));
      const last4 = notes.filter((n) => n.start >= 3 && n.start < 4);
      expect(last4[last4.length - 1].pitch % 12).toBe(9);
      expect(last4[last4.length - 1].pitch).toBeLessThan(Math.min(...notes.filter((n) => n.start < 1).map((n) => n.pitch)));
    }
  });
  it('combines the user\'s kept ideas', () => {
    const p = learnKept(EMPTY_PROFILE, { rhythm: 'x...x...x...x...', contour: [0, 2], at: 0 });
    const notes = learnedRiff(p, { root: 0, scale: 'minor', bars: 1, seed: 4 });
    expect(notes.map((n) => Math.round(n.start * 16))).toEqual([0, 4, 8, 12]);
  });
  it('holds screech notes until the next hit', () => {
    const p = withTrack(EMPTY_PROFILE, track('a', { lead: { type: 'screech', rhythm: 'x.......x.......', contour: [0], register: 'high', sound: '' } }));
    const notes = learnedRiff(p, { root: 0, scale: 'minor', bars: 1, seed: 1 });
    expect(notes[0].length).toBeGreaterThan(0.4);
  });
});
