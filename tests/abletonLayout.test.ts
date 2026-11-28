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

describe('Ableton AI Arranger templates (Aufbau-Vorlagen)', () => {
  // A finished arrangement starting at bar 9 (beat 32): intro 16, drop 32 with a 1-bar gap before it, break 16, drop 32, outro 16.
  const B = (bar: number) => 32 + bar * 4;
  const set = {
    bpb: 4,
    tempo: 155,
    key: 'F minor',
    cues: [{ time: B(0), name: 'Intro' }, { time: B(16), name: 'Drop 1' }, { time: B(48), name: 'Break' }, { time: B(64), name: 'Drop 2' }, { time: B(96), name: 'Outro' }, { time: 0, name: 'old song' }],
    tracks: [
      { name: 'Kick', midi: false, color: 16711680, clips: [[B(0), B(15)], [B(16), B(48)], [B(64), B(112)]] },
      { name: 'Top Loop', midi: false, color: 0, clips: [[B(8), B(48)], [B(64), B(104)]] },
      { name: 'Lead', midi: true, color: 255, clips: [[B(16), B(32)], [B(32), B(48)], [B(48), B(96)]] },
      { name: 'Empty', midi: false, color: 0, clips: [] },
    ],
  };

  it('reads tracks, sections and bar ranges from the arrangement', () => {
    const t = L.templateFromSet(set, ' Mein Club ');
    expect(t.name).toBe('Mein Club');
    expect(t.bars).toBe(112);
    expect(t.sections.map((s: { name: string; type: string; start: number; bars: number }) => [s.name, s.type, s.start, s.bars])).toEqual([
      ['Intro', 'intro', 0, 16], ['Drop 1', 'drop', 16, 32], ['Break', 'break', 48, 16], ['Drop 2', 'drop', 64, 32], ['Outro', 'outro', 96, 16],
    ]);
    expect(t.tracks[0]).toMatchObject({ name: 'Kick', role: 'kickLoop', midi: false, color: 16711680, ranges: [[0, 15], [16, 32], [64, 48]] });
    // touching clips merge into one range
    expect(t.tracks[2].ranges).toEqual([[16, 80]]);
    expect(t.tracks[3].ranges).toEqual([]);
  });

  it('finds sections without locators from where what plays changes', () => {
    const t = L.templateFromSet({ ...set, cues: [] }, 'x');
    expect(t.sections.map((s: { start: number; type: string }) => [s.start, s.type])).toEqual([[0, 'intro'], [8, 'drop'], [16, 'drop'], [48, 'break'], [64, 'drop'], [96, 'drop'], [104, 'outro']]);
    expect(L.templateFromSet({ ...set, tracks: [{ name: 'a', clips: [] }] }, 'x')).toBeNull();
  });

  it('keeps 20 templates, the newest first, the same name replacing', () => {
    let list: { name: string }[] = [];
    for (let i = 0; i < 25; i++) list = L.upsertTemplate(list, { name: `T${i}` });
    expect(list).toHaveLength(20);
    expect(list[0].name).toBe('T24');
    list = L.upsertTemplate(list, { name: 't10', v: 2 });
    expect(list.filter((x) => x.name.toLowerCase() === 't10')).toHaveLength(1);
    expect(list[0]).toEqual({ name: 't10', v: 2 });
  });

  it('builds a new set from a template: missing tracks, the same bars for each loop, gaps kept, locators', () => {
    const t = L.templateFromSet(set, 'Club');
    const live = [
      { index: 0, name: 'kick', midi: false, clipBeats: 4, clipName: 'K' },
      { index: 1, name: 'Hats', midi: false, clipBeats: 8, clipName: 'H' },
      { index: 2, name: 'Vox', midi: false, clipBeats: 8, clipName: 'V' },
    ];
    // "Hats" plays the template's Top Loop and "Empty" never plays: only Lead is missing (it used to make an empty "Top Loop" too)
    expect(L.missingTracks(t, live).map((x: { name: string }) => x.name)).toEqual(['Lead']);
    const r = L.layoutFromTemplate(t, live, 4, 4);
    const kick = r.placements.filter((p: { index: number }) => p.index === 0).map((p: { at: number }) => p.at / 4 - 4);
    expect(kick).toContain(14);
    expect(kick).not.toContain(15); // the 1-bar gap before the drop is kept
    expect(kick).not.toContain(50); // no kick in the break
    expect(kick.length).toBe(15 + 32 + 48);
    // "Hats" plays the template's Top Loop (same role), 2-bar loop in its ranges
    expect(r.placements.filter((p: { index: number }) => p.index === 1).map((p: { at: number }) => p.at / 4 - 4).slice(0, 3)).toEqual([8, 10, 12]);
    expect(r.skipped).toEqual([{ index: 2, name: 'Vox', reason: 'nicht in der Vorlage' }]);
    expect(r.cues.map((c: { at: number }) => c.at / 4)).toEqual([4, 20, 52, 68, 100]);
    expect(L.templateLabel(t)).toBe('Club · 112 Takte · 4 Spuren');
  });

  it('an empty track left from an earlier build never takes the place of the track with the loop', () => {
    const t = L.templateFromSet(set, 'Club');
    const live = [
      { index: 0, name: 'Top Loop', midi: false, clipBeats: 0, clipName: '' }, // made by the old build, empty
      { index: 1, name: 'Hats', midi: false, clipBeats: 8, clipName: 'H' },
    ];
    const r = L.layoutFromTemplate(t, live, 0, 4);
    expect(r.placements.some((p: { index: number }) => p.index === 1)).toBe(true);
    expect(r.skipped).toEqual([]);
  });

  it("reads the role from the loop's name when the track has Live's default name", () => {
    expect(L.plainName('3 Audio')).toBe(true);
    expect(L.plainName('1-MIDI')).toBe(true);
    expect(L.plainName('Kick')).toBe(false);
    expect(L.trackRole('3 Audio', false, 'RY_Kick_Loop_155_F')).toBe('kickLoop');
    expect(L.trackRole('Hats', false, 'Kick Loop')).toBe('topLoop');
    const t = L.templateFromSet(set, 'Club');
    const live = [{ index: 4, name: '5 Audio', midi: false, clipBeats: 4, clipName: 'Hard Kick Loop 150' }];
    expect(L.missingTracks(t, live).map((x: { name: string }) => x.name)).not.toContain('Kick');
    expect(L.layoutFromTemplate(t, live, 0, 4).placements.length).toBe(15 + 32 + 48);
  });

  it("merges this Mac's templates with the ones in LOOPVX: one per name, the newer wins, newest first", () => {
    const t = (name: string, savedAt: string, bars = 64) => ({ name, savedAt, bars, sections: [], tracks: [] });
    const merged = L.mergeTemplates([t('Club', '2026-01-02', 64), t('Old', '2025-01-01')], [t('club', '2026-01-05', 96), t('Mac 2', '2026-01-03'), { name: 'broken' }]);
    expect(merged.map((x: { name: string; bars: number }) => [x.name, x.bars])).toEqual([['club', 96], ['Mac 2', 64], ['Old', 64]]);
  });
});
