import { typeHint } from '../audio/category';
import type { Sample } from '../types';
import { sampleFormOf, sampleTypeOf, shotNotes } from './sampleType';

const s = (name: string, extra: Partial<Sample> = {}): Sample => ({ id: name, name, category: 'other', addedAt: 1, ...extra });

describe('typeHint', () => {
  it('reads the kinds Karl sorts his library by', () => {
    const cases: [string, string][] = [
      ['PSP_PYREZ_KICK_LOOP_155_BPM.wav', 'kick'],
      ['RY_HADES_KICK_RUMBLE_LOOP_150.wav', 'kick'], // a finished kick with its rumble
      ['Kick Bass Loop 150.wav', 'kick'],
      ['Rumble Loop 150.wav', 'rumble'],
      ['003_PSP_PYREZ_HARD_TECHNO_PUNCH_KICK.wav', 'punch'],
      ['Sub Bass Loop 150 Fmin.wav', 'bass'],
      ['Reese 03 150 Fmin.wav', 'bass'],
      ['Full Drum Loop 150.wav', 'drums'],
      ['ZEN_NST_160_drums_loop_no_kick_fiesta_E.wav', 'top'],
      ['Closed Hat 02.wav', 'closedhat'],
      ['Hihat Loop 150.wav', 'closedhat'],
      ['Open Hat 03.wav', 'openhat'],
      ['OH_01.wav', 'openhat'],
      ['Top Loop 01 150.wav', 'top'],
      ['Clap_Shot.wav', 'clap'],
      ['Snare Hit 02.wav', 'snare'],
      ['Ride 150 Loop.wav', 'ride'],
      ['SSE Impact Shot 3.wav', 'fx'],
      ['Riser 8 Bars.wav', 'fx'],
      ['Perc Loop 150.wav', 'perc'],
      ['Shaker 01.wav', 'perc'],
      ['Groove 05 150.wav', 'groove'],
      ['Screech Loop 160 Fmin.wav', 'screech'],
      ['002_PSP_PYREZ_MELODIC_SYNTH_LOOP_155_BPM_AMin.wav', 'lead'],
      ['Dark Pad 150 Cmin.wav', 'pad'],
      ['001_PSP_PYREZ_FULL_VOCAL_155_BPM_D#Min.wav', 'vocal'],
    ];
    for (const [name, want] of cases) expect([name, typeHint(name)]).toEqual([name, want]);
  });

  it('uses the nearest folders when the name says nothing', () => {
    expect(typeHint('03.wav', 'Pack/Open Hats')).toBe('openhat');
    expect(typeHint('03.wav', 'Pack/Rumbles')).toBe('rumble');
    expect(typeHint('0412.wav')).toBeUndefined();
  });
});

describe('sampleTypeOf', () => {
  it('takes the type the user set', () => {
    expect(sampleTypeOf(s('Kick Loop.wav', { type: 'rumble' }))).toBe('rumble');
  });
  it('falls back to the coarse category', () => {
    expect(sampleTypeOf(s('0412.wav', { category: 'synth' }))).toBe('lead');
    expect(sampleTypeOf(s('0412.wav'))).toBeUndefined();
  });
  it('a category set by hand wins over a name that says something else', () => {
    expect(sampleTypeOf(s('Impact 03.wav', { category: 'vocal', categorySet: true }))).toBe('vocal');
    expect(sampleTypeOf(s('Open Hat 03.wav', { category: 'top', categorySet: true }))).toBe('openhat'); // same group: the finer word stays
  });
});

describe('sampleFormOf', () => {
  it('reads loop and shot from the name', () => {
    expect(sampleFormOf(s('Kick Loop.wav'), 150)).toBe('loop');
    expect(sampleFormOf(s('Kick One Shot.wav'), 150)).toBe('shot');
    expect(sampleFormOf(s('Clap Hit 01.wav'), 150)).toBe('shot');
  });
  it('then the length: under 3/4 bar is a shot', () => {
    expect(sampleFormOf(s('Hard 01.wav', { duration: 0.4 }), 150)).toBe('shot');
    expect(sampleFormOf(s('Hard 01.wav', { duration: 6.4 }), 150)).toBe('loop');
  });
  it('then a tempo means a loop, a drum without one is a shot, anything else a loop', () => {
    expect(sampleFormOf(s('Kick 150.wav', { bpm: 150 }), 150)).toBe('loop');
    // a sample in a Shots / Loops folder is one; a word in the name wins over the folder
    expect(sampleFormOf(s('Kick 150.wav', { bpm: 150, folder: 'Pack/Kick Shots' }), 150)).toBe('shot');
    expect(sampleFormOf(s('Kick 03.wav', { folder: 'Pack/Loops' }), 150)).toBe('loop');
    expect(sampleFormOf(s('Kick Loop 150.wav', { folder: 'Pack/Shots' }), 150)).toBe('loop');
    // never decoded (a Drive import): the file size gives the length
    expect(sampleFormOf(s('KICK_BUILDER_SCHRANZ_DRIVE_155.wav', { bpm: 155, size: 90_000 }), 150)).toBe('shot');
    expect(sampleFormOf(s('HARDCORE_KICK_160_BPM_D.wav', { bpm: 160, size: 520_000 }), 150)).toBe('loop');
    expect(sampleFormOf(s('Kick 03.wav'), 150)).toBe('shot');
    expect(sampleFormOf(s('AI Vocal Hook.wav'), 150)).toBe('loop');
  });
  it('the form the user set wins', () => {
    expect(sampleFormOf(s('Kick Loop.wav', { form: 'shot' }), 150)).toBe('shot');
  });
});

describe('shotNotes', () => {
  it('a kick plays four on the floor in every bar, on the sampler root', () => {
    const n = shotNotes('kick', 2);
    expect(n.map((x) => x.start)).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]);
    expect(new Set(n.map((x) => x.pitch))).toEqual(new Set([60]));
  });
  it('a closed hat is a 16th layer with the off-beat accented, an open hat on the off-beats, claps on 2 and 4, an effect once', () => {
    const closed = shotNotes('closedhat', 1);
    expect(closed.map((x) => x.start)).toEqual(Array.from({ length: 16 }, (_, i) => i / 16));
    expect(closed.map((x) => x.velocity).slice(0, 4)).toEqual([0.55, 0.7, 0.9, 0.7]);
    expect(shotNotes('openhat', 1).map((x) => x.start)).toEqual([0.125, 0.375, 0.625, 0.875]);
    expect(shotNotes('clap', 1).map((x) => x.start)).toEqual([0.25, 0.75]);
    expect(shotNotes('fx', 4).map((x) => x.start)).toEqual([0]);
  });
  it('a pad holds a whole bar', () => {
    expect(shotNotes('pad', 2).map((x) => [x.start, x.length])).toEqual([[0, 1], [1, 1]]);
  });
});
