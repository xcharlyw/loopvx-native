import { createMidiTrack } from './project';
import { isSynthShot, shotGroups, shotInstrument, shotRoot, shotTrackName } from './shotInstruments';
import type { Sample } from '../types';

const s = (name: string, extra: Partial<Sample> = {}): Sample => ({ id: name, name: `${name}.wav`, category: 'synth', addedAt: 1, duration: 0.8, ...extra });

describe('synth one-shots as instruments', () => {
  const lib = [
    s('PSP_Screech_Shot_04_F', { key: 'F minor' }),
    s('RY_Rave_Lead_Shot_A', { key: 'A minor', favorite: true }),
    s('NNW_Reese_Bass_Shot_G', { key: 'G minor' }),
    s('PSP_PYREZ_Synth_Loop_155_BPM_Fmin', { bpm: 155, duration: 6.2 }), // a loop
    s('Hard_Kick_Shot_01', { category: 'kick' }), // drums
    s('Lead Shot - Drums', { folder: 'Stems Export/Tune' }), // a stem, not material
  ];
  it('lists only pack one-shots of melodic sounds, screeches and leads first, favourites first', () => {
    const g = shotGroups(lib, 155);
    expect(g.map((x) => x.title)).toEqual(['Screech & Lead (deine Shots)', 'Reese & Bass (deine Shots)']);
    expect(g[0].items.map((x) => x.id)).toEqual(['RY_Rave_Lead_Shot_A', 'PSP_Screech_Shot_04_F']);
    expect(g[1].items.map((x) => x.id)).toEqual(['NNW_Reese_Bass_Shot_G']);
    expect(isSynthShot(lib[3], 155)).toBe(false);
    expect(shotGroups(lib, 155, ['reese']).map((x) => x.title)).toEqual(['Reese & Bass (deine Shots)']);
  });
  it('plays the shot on its own note, so a riff in the key is in tune', () => {
    expect(shotRoot({ key: 'F minor' })).toBe(65);
    expect(shotRoot({ key: 'A minor' })).toBe(57); // above F# folds down
    expect(shotRoot({})).toBe(60);
  });
  it('becomes a sampler that follows the note length', () => {
    const t = shotInstrument(createMidiTrack(8, 'X'), lib[0]);
    expect(t.synth).toMatchObject({ wave: 'sample', sampleId: 'PSP_Screech_Shot_04_F', sampleRoot: 65, oneShot: false });
    expect(shotTrackName(lib[0])).toBe('Screech Shot');
    expect(shotTrackName(lib[2])).toBe('Bass Shot');
  });
});
