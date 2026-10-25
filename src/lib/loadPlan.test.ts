import type { Sample } from '../types';
import { freeTrackName, loadPlan, loadPlanLabel } from './loadPlan';
import { createMidiTrack, createProject, createTrack } from './project';

const s = (name: string, extra: Partial<Sample> = {}): Sample => ({ id: `id:${name}`, name, category: 'other', addedAt: 1, ...extra });
const base = () => createProject('Test', 150); // Kick, Top Loop, Synth / Lead, Vocals

describe('loadPlan', () => {
  it('puts a kick loop on the Kick track of the template, as audio', () => {
    const p = base();
    const plan = loadPlan(p, s('PSP Kick Loop 150.wav', { category: 'kick', bpm: 150 }));
    expect([plan.type, plan.form, plan.kind]).toEqual(['kick', 'loop', 'audio']);
    expect(p.tracks.find((t) => t.id === plan.trackId)?.name).toBe('Kick');
  });

  it('gives a sample without a template track its own track, named after its type, after its own group', () => {
    const p = base();
    const plan = loadPlan(p, s('Rumble Loop 150.wav', { bpm: 150 }));
    expect(plan.trackId).toBeUndefined();
    expect(plan.newTrack).toMatchObject({ name: 'Rumble', category: 'kick', sampleType: 'rumble', index: 1 }); // right after the Kick
    expect(loadPlan(p, s('Closed Hat Loop 150.wav', { bpm: 150 })).newTrack?.name).toBe('Closed Hihat');
    expect(loadPlan(p, s('Sub Bass Loop 150 Fmin.wav', { bpm: 150 })).newTrack?.name).toBe('Bass');
    expect(loadPlan(p, s('Impact 03 Loop.wav')).newTrack?.name).toBe('Fx');
  });

  it('reuses the track made for that type', () => {
    const p = base();
    const rumble = { ...createTrack('kick', p.sceneCount, 'Rumble'), sampleType: 'rumble' as const };
    const q = { ...p, tracks: [...p.tracks, rumble] };
    expect(loadPlan(q, s('Dark Rumble Loop 150.wav', { bpm: 150 })).trackId).toBe(rumble.id);
  });

  it('a one-shot becomes a sampler on a new MIDI track', () => {
    const p = base();
    const plan = loadPlan(p, s('003_PSP_PYREZ_HARD_TECHNO_PUNCH_KICK.wav', { category: 'kick' }));
    expect([plan.type, plan.form, plan.kind]).toEqual(['punch', 'shot', 'midi']);
    expect(plan.newTrack?.name).toBe('Punch');
    // the name "Kick" is taken by the audio track of the template: the MIDI track is the "Kick Shot"
    expect(loadPlan(p, s('Hard Kick Shot.wav', { category: 'kick' })).newTrack?.name).toBe('Kick Shot');
  });

  it('a one-shot reuses a sampler only when it plays this very sample', () => {
    const p = base();
    const sample = s('Clap Shot 1.wav');
    const plays = { ...createMidiTrack(p.sceneCount, 'Claps'), synth: { wave: 'sample', sampleId: sample.id } as never };
    const other = { ...createMidiTrack(p.sceneCount, 'Claps 2'), synth: { wave: 'sample', sampleId: 'else' } as never };
    expect(loadPlan({ ...p, tracks: [...p.tracks, other, plays] }, sample).trackId).toBe(plays.id);
    expect(loadPlan({ ...p, tracks: [...p.tracks, other] }, sample).newTrack?.name).toBe('Claps');
  });

  it('never loads onto a reference or a group track', () => {
    const p = base();
    const ref = { ...createTrack('other', p.sceneCount, 'Fx'), reference: true };
    expect(loadPlan({ ...p, tracks: [...p.tracks, ref] }, s('Riser Loop.wav')).trackId).toBeUndefined();
  });

  it('describes where the sample goes', () => {
    const p = base();
    expect(loadPlanLabel(p, loadPlan(p, s('Kick Loop 150.wav', { bpm: 150 })))).toBe('Kick');
    expect(loadPlanLabel(p, loadPlan(p, s('Clap Shot 1.wav')))).toBe('neue MIDI-Spur „Claps“');
  });
});

describe('freeTrackName', () => {
  it('numbers a name that is taken', () => {
    const p = base();
    expect(freeTrackName(p, 'Bass')).toBe('Bass');
    expect(freeTrackName(p, 'kick')).toBe('kick 2');
  });
});
