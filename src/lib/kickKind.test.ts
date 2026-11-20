import type { Sample } from '../types';
import { isFinishedKick, isLowEnd, kickKindOf, type KickKind } from './kickKind';

const s = (name: string, category: Sample['category'] = 'kick', extra: Partial<Sample> = {}): Pick<Sample, 'name' | 'folder' | 'category' | 'kickKind'> => ({ name, category, ...extra });

describe('kickKindOf', () => {
  it('a kick loop or shot is finished, also with bass or rumble in the name', () => {
    for (const n of ['PSP_PYREZ_KICK_LOOP_155_BPM.wav', 'Hard Kick 03 One Shot.wav', 'Kick Shot 02.wav', 'RY_HADES_KICK_RUMBLE_LOOP_150.wav', 'Kick Bass Loop 150.wav', 'BD Loop 01.wav', 'Bassdrum Hit.wav']) {
      expect([n, kickKindOf(s(n))]).toEqual([n, 'finished']);
    }
  });

  it('a punch kick is a kick punch, loop or not', () => {
    expect(kickKindOf(s('003_PSP_PYREZ_HARD_TECHNO_PUNCH_KICK.wav'))).toBe('punch');
    expect(kickKindOf(s('Kick Punch Loop.wav'))).toBe('punch');
  });

  it('rumble and bass without a kick word are their own kinds', () => {
    expect(kickKindOf(s('Rumble Loop 150.wav', 'kick'))).toBe('rumble');
    expect(kickKindOf(s('Dark Rumble 03.wav', 'other'))).toBe('rumble');
    expect(kickKindOf(s('Sub Bass Loop 150 Fmin.wav', 'synth'))).toBe('bass');
    expect(kickKindOf(s('Reese Bassline 01.wav', 'synth'))).toBe('bass');
    expect(kickKindOf(s('808 Slide.wav', 'other'))).toBe('bass');
  });

  it('reads the folder too', () => {
    expect(kickKindOf(s('Dark 01.wav', 'kick', { folder: 'Pack/Rumbles' }))).toBe('rumble');
    expect(kickKindOf(s('Hard 01.wav', 'kick', { folder: 'Pack/Kick Punch' }))).toBe('punch');
    expect(kickKindOf(s('Rumble 01.wav', 'kick', { folder: 'Pack/Kick Loops' }))).toBe('finished'); // a rumble in a folder of kick loops: the kick word wins
  });

  it('a sample filed under Kick that says nothing is finished; other samples have no kind', () => {
    expect(kickKindOf(s('Hard 01.wav', 'kick'))).toBe('finished');
    expect(kickKindOf(s('Hat Loop 150.wav', 'top'))).toBeUndefined();
    expect(kickKindOf(s('Rave Lead 150 Fmin.wav', 'synth'))).toBeUndefined();
    expect(kickKindOf(s('Vocal Hook.wav', 'vocal'))).toBeUndefined();
  });

  it('does not take words that only contain bass or kick', () => {
    expect(kickKindOf(s('Embassy Pad.wav', 'synth'))).toBeUndefined();
    expect(kickKindOf(s('Kickstart Pump.wav', 'other'))).toBeUndefined();
    expect(kickKindOf(s('Bassoon Lead.wav', 'synth'))).toBeUndefined();
  });

  it('the kind the user set wins over the name', () => {
    expect(kickKindOf(s('Kick Loop 150.wav', 'kick', { kickKind: 'punch' }))).toBe('punch');
    expect(kickKindOf(s('Hat.wav', 'top', { kickKind: 'rumble' as KickKind }))).toBe('rumble');
  });
});

describe('isFinishedKick / isLowEnd', () => {
  it('only finished kick loops and shots count as the kick', () => {
    expect(isFinishedKick(s('Kick Loop 150.wav'))).toBe(true);
    expect(isFinishedKick(s('Punch Kick.wav'))).toBe(false);
    expect(isFinishedKick(s('Rumble 01.wav'))).toBe(false);
    expect(isFinishedKick(s('Kick Loop 150.wav', 'top'))).toBe(false); // filed as something else
    expect(isFinishedKick(s('Kick Loop 150.wav', 'kick', { kickKind: 'bass' }))).toBe(false);
  });

  it('rumbles and basses are low end, kicks and synths are not', () => {
    expect(isLowEnd(s('Rumble 01.wav'))).toBe(true);
    expect(isLowEnd(s('Sub Bass Loop.wav', 'synth'))).toBe(true);
    expect(isLowEnd(s('Kick Loop.wav'))).toBe(false);
    expect(isLowEnd(s('Rave Lead.wav', 'synth'))).toBe(false);
  });
});

describe('kick builder parts', () => {
  const part = (name: string) => kickKindOf({ name, category: 'kick' });
  it('are never finished kicks', () => {
    expect(part('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_ATTACK_01.wav')).toBeUndefined();
    expect(part('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_BODY_01.wav')).toBeUndefined();
    expect(part('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_GATEFX_01.wav')).toBeUndefined();
    expect(part('RY_IMPAKT_KICK_BUILDER_INDUSTRIAL_RUMBLE_01.wav')).toBe('rumble');
  });
});

describe('schranz parts', () => {
  it('Schranz Attack and Body are builder parts, no finished kick', () => {
    expect(kickKindOf({ name: 'SCHRANZ_KICK_ATTACK_01.wav', category: 'kick' })).toBeUndefined();
    expect(kickKindOf({ name: 'SCHRANZ_BODY_01.wav', category: 'kick' })).toBeUndefined();
  });
});

describe('schranz kick loops (Karl: "still no kick")', () => {
  const s = (name: string, extra: Partial<Sample> = {}): Sample => ({ id: name, name, category: 'other', addedAt: 1, ...extra });
  it('a Schranz KICK loop is a finished kick, also when it was imported as Other', () => {
    expect(isFinishedKick(s('RY_INFERNO_SCHRANZ_KICK_LOOP_155_F.wav'))).toBe(true);
    expect(isFinishedKick(s('Schranz Kick Shot 03.wav', { category: 'kick' }))).toBe(true);
  });
  it('kick builder drive layers, schranz loops without "kick" and hand-filed samples stay out', () => {
    expect(isFinishedKick(s('RY_IMPAKT_KICK_BUILDER_SCHRANZ_DRIVE_155.wav'))).toBe(false);
    expect(isFinishedKick(s('Schranz Loop 155.wav'))).toBe(false);
    expect(isFinishedKick(s('RY_INFERNO_SCHRANZ_KICK_LOOP_155_F.wav', { categorySet: true }))).toBe(false);
  });
});
