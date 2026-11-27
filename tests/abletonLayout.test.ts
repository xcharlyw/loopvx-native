// eslint-disable-next-line @typescript-eslint/no-require-imports
const L = require('../ableton/src/loopvx-layout.js');

describe('Ableton AI Arranger layout', () => {
  it('reads roles from Live track names', () => {
    expect(L.roleFromName('1-Kick Rumble Loop', false)).toBe('kickLoop');
    expect(L.roleFromName('Drums', true)).toBe('drums');
    expect(L.roleFromName('HiHats', false)).toBe('topLoop');
    expect(L.roleFromName('Top Loop', false)).toBe('topLoop');
    expect(L.roleFromName('Percussion', false)).toBe('layer');
    expect(L.roleFromName('Rumble', false)).toBe('bass');
    expect(L.roleFromName('Screech Lead', true)).toBe('lead');
    expect(L.roleFromName('Synth Loop', false)).toBe('synthLoop');
    expect(L.roleFromName('Pad', true)).toBe('pad');
    expect(L.roleFromName('Vocal Chops', false)).toBe('vocal');
    expect(L.roleFromName('Impact FX', false)).toBe('fx');
    expect(L.roleFromName('Ref: Kirk - The Clock', false)).toBeNull();
    // the word, not a fragment: "Stops" is no top loop, "That" no hat
    expect(L.roleFromName('Stops', false)).toBe('synthLoop');
  });

  it('checks the plan like the app: types, bars in steps of 4, a drop, known roles only', () => {
    expect(L.cleanSections({ sections: [{ type: 'intro', bars: 16 }] })).toBeNull();
    const s = L.cleanSections({ sections: [{ type: 'intro', bars: 15, mute: ['lead', 'nonsense'] }, { type: 'party', bars: 8 }, { type: 'drop', bars: 200, name: 'Peak' }] });
    expect(s).toEqual([
      { type: 'intro', bars: 16, name: null, mute: ['lead'] },
      { type: 'drop', bars: 64, name: 'Peak', mute: [] },
    ]);
  });

  const sections = [
    { type: 'intro', bars: 16, name: null, mute: [] },
    { type: 'build', bars: 8, name: null, mute: [] },
    { type: 'drop', bars: 16, name: null, mute: [] },
    { type: 'break', bars: 8, name: null, mute: ['kickLoop'] },
    { type: 'drop', bars: 16, name: null, mute: [] },
  ];

  it('tiles each session loop over the sections its role plays in, with the pre-drop gap and locators', () => {
    const r = L.layoutArrangement(sections, [
      { index: 0, name: 'Kick', role: 'kickLoop', clipBeats: 4 },
      { index: 1, name: 'Synth', role: 'synthLoop', clipBeats: 16 },
      { index: 2, name: 'Empty', role: 'topLoop', clipBeats: 0 },
    ], 0, 4);
    const kick = r.placements.filter((p: { index: number }) => p.index === 0).map((p: { at: number }) => p.at / 4);
    // intro 0-15, build 16-22 (bar 23 = the gap before the drop), drop 24-39, no break, drop 2 48-63
    expect(kick).toContain(0);
    expect(kick).toContain(22);
    expect(kick).not.toContain(23);
    expect(kick).toContain(24);
    expect(kick.some((b: number) => b >= 40 && b < 48)).toBe(false);
    expect(Math.max(...kick)).toBe(63);
    const synth = r.placements.filter((p: { index: number }) => p.index === 1).map((p: { at: number }) => p.at / 4);
    // build plays its second half (4 bars, shorter than the 4-bar loop? equal: one copy), drops and break in 4-bar copies
    expect(synth).toEqual([20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]);
    expect(r.skipped).toEqual([{ index: 2, name: 'Empty', reason: 'kein Clip in der Session' }]);
    expect(r.cues.map((c: { at: number; name: string }) => [c.at / 4, c.name])).toEqual([[0, 'Intro'], [16, 'Build-up'], [24, 'Drop 1'], [40, 'Break'], [48, 'Drop 2']]);
    expect(r.bars).toBe(64);
  });

  it('starts after what is already in the arrangement and never overruns a range', () => {
    expect(L.firstFreeBar(0, 4)).toBe(0);
    expect(L.firstFreeBar(129, 4)).toBe(33);
    const r = L.layoutArrangement(sections, [{ index: 0, name: 'Synth', role: 'synthLoop', clipBeats: 48 }], 10, 4);
    // a 12-bar loop fits only the 16-bar drops once each, never the 4 bars of the build
    expect(r.placements.map((p: { at: number }) => p.at / 4)).toEqual([34, 58]);
  });

  it('puts effects on the drops and chops vocals in a drop', () => {
    const r = L.layoutArrangement(sections, [
      { index: 3, name: 'Impact', role: 'fx', clipBeats: 4 },
      { index: 4, name: 'Vox', role: 'vocal', clipBeats: 8 },
    ], 0, 4);
    expect(r.placements.filter((p: { index: number }) => p.index === 3).map((p: { at: number }) => p.at / 4)).toEqual([24, 48]);
    // drop 1: bars 28-35 are its middle half; chops of 4 bars every 8 → 28-31 (two 2-bar copies) and 36? no: middle half ends at 36
    const vox = r.placements.filter((p: { index: number }) => p.index === 4).map((p: { at: number }) => p.at / 4);
    expect(vox.filter((b: number) => b >= 24 && b < 40)).toEqual([28, 30]);
  });

  it('names the key from Live', () => {
    expect(L.keyName(5, 'Minor')).toBe('F minor');
    expect(L.keyName(0, 'Major')).toBe('C major');
    expect(L.keyName(undefined, '')).toBeNull();
  });
});
