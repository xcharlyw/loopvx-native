import { TYPE_CATEGORY, parseCategory, typeHint } from './category';

describe('parseCategory', () => {
  it('reads typical pack names', () => {
    const cases: [string, string, ReturnType<typeof parseCategory>][] = [
      ['003_PSP_PYREZ_HARD_TECHNO_PUNCH_KICK.wav', '', 'kick'],
      ['RY_HADES_KICK_RUMBLE_LOOP_150.wav', '', 'kick'],
      ['Kick Bass Loop 150.wav', '', 'kick'],
      ['Rumble Loop 150.wav', '', 'kick'],
      ['BD Loop 01.wav', '', 'kick'],
      ['KickLoop_150.wav', '', 'kick'],
      ['Sub Bass Loop 150 Fmin.wav', '', 'synth'],
      ['ZEN_NST_160_drums_loop_no_kick_fiesta_E.wav', '', 'top'],
      ['Top Loop 01 150.wav', '', 'top'],
      ['Hat Loop 150.wav', '', 'top'],
      ['Open Hat 03.wav', '', 'top'],
      ['Snare Hit 02.wav', '', 'top'],
      ['Clap_Shot.wav', '', 'top'],
      ['002_PSP_PYREZ_MELODIC_SYNTH_LOOP_155_BPM_AMin.wav', '', 'synth'],
      ['Screech Loop 160 Fmin.wav', '', 'synth'],
      ['001_PSP_PYREZ_FULL_VOCAL_155_BPM_D#Min.wav', '', 'vocal'],
      ['Acapella 150.wav', '', 'vocal'],
      ['Impact 03.wav', '', 'other'],
      ['SMPL_HBVC_160_FX_Uplifter.wav', '', 'other'],
      ['Riser 8 Bars.wav', '', 'other'],
    ];
    for (const [name, folder, want] of cases) expect([name, parseCategory(name, folder)]).toEqual([name, want]);
  });

  it('does not take fragments inside other words', () => {
    expect(parseCategory('Stops 01.wav')).toBe('other'); // "tops"
    expect(parseCategory('What Is That.wav')).toBe('other'); // "hat"
    expect(parseCategory('Override 03.wav')).toBe('other'); // "ride"
    expect(parseCategory('Sharp Edge.wav')).toBe('other'); // "arp"
    expect(parseCategory('Leader 01.wav')).toBe('other'); // "lead"
    expect(parseCategory('Kickstart Pump.wav')).toBe('other'); // not a kick
    expect(parseCategory('Embassy Pad.wav')).toBe('synth'); // pad, not "bass"
  });

  it('lets the file name win over a pack folder', () => {
    expect(parseCategory('Kick 03.wav', 'Hard Vocal Pack')).toBe('kick');
    expect(parseCategory('Rave Lead 150 Fmin.wav', 'PSP Kicks & Rumbles')).toBe('synth');
  });

  it('reads the nearest folders only when the name says nothing', () => {
    expect(parseCategory('loop_01.wav', 'Synths')).toBe('synth');
    expect(parseCategory('thing.wav', 'Kicks')).toBe('kick');
    expect(parseCategory('03.wav', 'PSP Pack/Hats')).toBe('top');
    expect(parseCategory('03.wav', 'PSP Pack/06 Impact Shots')).toBe('other');
    // only the two nearest folders: a far-away pack name does not label a sample
    expect(parseCategory('03.wav', 'Vocal Pack/Mixed/Sets')).toBe('other');
  });

  it('a lone hook is a vocal, a hook next to a synth word is a synth riff', () => {
    expect(parseCategory('Hook 03.wav')).toBe('vocal');
    expect(parseCategory('Rave Hook Lead 150.wav')).toBe('synth');
  });

  it('files nothing under a category when there is no hint', () => {
    expect(parseCategory('0412.wav')).toBe('other');
    expect(parseCategory('')).toBe('other');
  });
});

describe('typeHint punch vs bass', () => {
  it('a bass punch is a punch, a plain bass stays bass', () => {
    expect(typeHint('001_PSP_PYREZ_REVERSE_BASS_PUNCH_160_BPM.wav', '')).toBe('punch');
    expect(typeHint('Sub Bass Loop 150.wav', '')).toBe('bass');
  });
});

describe('typeHint schranz drive', () => {
  it('a kick builder drive layer is no finished kick', () => {
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_SCHRANZ_DRIVE_155.wav', '')).toBe('schranz');
    expect(typeHint('Schranz Loop 155.wav', '')).toBe('schranz');
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_ATTACK.wav', '')).toBe('attack');
  });
});

describe('kick builder parts', () => {
  it('attack, body, gate and rumble layers are their own types, no finished kick', () => {
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_ATTACK_01.wav', '')).toBe('attack');
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_BODY_01.wav', '')).toBe('body');
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_GATE_01.wav', '')).toBe('gate');
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_GATEFX_01.wav', '')).toBe('gate');
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_GateFx_01.wav', '')).toBe('gate');
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_RUMBLE_01.wav', '')).toBe('rumble');
    expect(typeHint('Hard Kick Rumble Loop 150.wav', '')).toBe('kick');
  });
});

describe('schranz parts', () => {
  it('Schranz Attack, Body, GateFx and Rumble are Attack, Body, GateFx and Rumble', () => {
    expect(typeHint('SCHRANZ_ATTACK_155.wav', '')).toBe('attack');
    expect(typeHint('RY_Schranz_Body_03.wav', '')).toBe('body');
    expect(typeHint('SCHRANZ_GATEFX_01.wav', '')).toBe('gate');
    expect(typeHint('SCHRANZ_RUMBLE_01.wav', '')).toBe('rumble');
    expect(typeHint('KICK_BUILDER_SCHRANZ_DRIVE_155.wav', '')).toBe('schranz');
    expect(typeHint('Schranz Loop 155.wav', '')).toBe('schranz');
  });
});

describe('tunes', () => {
  it('finished tunes go to Tunes: Soundeo folders and mix names', () => {
    expect(typeHint('Artist - Kick Back.mp3', 'NEW MUSIC SOUNDEO')).toBe('tune');
    expect(typeHint('Artist - Bass Line (Original Mix).mp3', '')).toBe('tune');
    expect(typeHint('Kick Loop 150.wav', 'PSP/Drums')).toBe('kick');
    expect(typeHint('Hard Kick.wav', 'Tunes/Packs')).toBe('tune');
  });
});

describe('synth sub-kinds', () => {
  it('acid, melodic, seq and screech are their own types, all synth category; a plain synth stays a lead', () => {
    expect(typeHint('FSS_Acid_Line_150_Fmin.wav', '')).toBe('acid');
    expect(typeHint('Melodic Loop 150 Cmin.wav', '')).toBe('melodic');
    expect(typeHint('Synth Seq 03 150.wav', '')).toBe('seq');
    expect(typeHint('PSP_Screech_Loop_160_Fmin.wav', '')).toBe('screech');
    expect(typeHint('Rave Lead 150 Fmin.wav', '')).toBe('lead');
    for (const t of ['acid', 'melodic', 'seq', 'screech'] as const) expect(TYPE_CATEGORY[t]).toBe('synth');
    expect(parseCategory('Screech Loop 160 Fmin.wav')).toBe('synth');
  });
});

describe('schranz kicks', () => {
  it('a Schranz kick loop or shot is a Kick, a Schranz Drive layer stays Schranz', () => {
    expect(typeHint('RY_INFERNO_SCHRANZ_KICK_LOOP_155_F.wav', '')).toBe('kick');
    expect(typeHint('SCHRANZ_KICK_PUNCH_02.wav', '')).toBe('punch');
    expect(typeHint('RY_IMPAKT_KICK_BUILDER_SCHRANZ_DRIVE_155.wav', '')).toBe('schranz');
  });
});
