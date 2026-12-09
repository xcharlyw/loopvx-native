import type { Project, Sample, Track } from '../types';
import { arrange, candidates, energyPieces, findFxSample, materialKey, offKeyLoops, ownMaterial, playRanges, roleOf, sectionsFor } from './arranger';
import { vocalPlacements, lyricParts } from './vocalArrange';
import { planSections, withUserWords } from './arrangePlan';
import { applyPreset, presetById } from '../audio/presets';
import { createProject, createTrack, trackSynth } from './project';
import { rollHits } from './snareRoll';

const sample = (id: string, category: Sample['category'], extra: Partial<Sample> = {}): Sample => ({ id, name: `${id}.wav`, category, addedAt: 1, ...extra });
// The arranger adds no bass (Karl's kick samples carry it), so a bass here is a track the user made.
const base = (): Project => {
  const p = createProject('T', 150, 'F minor');
  return { ...p, tracks: [...p.tracks, applyPreset(createTrack('synth', p.sceneCount, 'Rumble Bass', 'midi'), presetById('rumble-saw')!)] };
};
const opts = { length: 128 as const, seed: 7, addMissingTracks: true };
const overlaps = (t: Track) => t.clips.some((a, i) => t.clips.some((b, j) => i < j && a.start < b.start + b.length - 1e-9 && b.start < a.start + a.length - 1e-9));

describe('sectionsFor', () => {
  for (const length of [64, 128] as const) {
    it(`${length} bars: contiguous sections that fill the arrangement`, () => {
      const s = sectionsFor(length);
      expect(s[0].start).toBe(0);
      s.slice(1).forEach((sec, i) => expect(sec.start).toBe(s[i].start + s[i].bars));
      const last = s[s.length - 1];
      expect(last.start + last.bars).toBe(length);
      expect(s.map((x) => x.id)).toEqual(['intro', 'build', 'drop', 'break', 'build2', 'drop2', 'outro']);
    });
  }
});

describe('roleOf', () => {
  it('reads audio roles from the category and MIDI roles from the instrument', () => {
    expect(roleOf(createTrack('kick', 8))).toBe('kickLoop');
    expect(roleOf(createTrack('vocal', 8))).toBe('vocal');
    const drums = { ...createTrack('kick', 8, 'D', 'midi'), synth: { wave: 'kit909', cutoff: 1, resonance: 1, attack: 0, decay: 0, sustain: 0, release: 0 } as Track['synth'] };
    expect(roleOf(drums as Track)).toBe('drums');
    expect(roleOf({ ...createTrack('synth', 8, 'Rumble Bass', 'midi') })).toBe('bass');
    expect(roleOf({ ...createTrack('synth', 8, 'Pad', 'midi') })).toBe('pad');
  });
  it('a Kick Builder track is a kick, never a lead that gets a melody', () => {
    const kb = { ...createTrack('synth', 8, 'Rumble Kick', 'midi'), synth: { wave: 'kickbuilder', cutoff: 1, resonance: 1, attack: 0, decay: 0, sustain: 0, release: 0 } as Track['synth'] };
    expect(roleOf(kb as Track)).toBeUndefined();
    const played = { ...kb, clips: [{ id: 'c', sampleId: '', start: 0, length: 4, offset: 0, notes: [{ pitch: 60, start: 0, length: 0.25, velocity: 1 }] }] };
    expect(roleOf(played as Track)).toBe('kickLoop');
  });
});

describe('arrange without a library', () => {
  const r = arrange(base(), [], opts);
  it('adds drums, lead and pad tracks (never a bass) and fills them, and the user\'s bass', () => {
    expect(r.added).toEqual(['Drums 909', 'Lead', 'Pad']);
    const names = r.project.tracks.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['Drums 909', 'Rumble Bass', 'Lead', 'Pad']));
    for (const name of ['Drums 909', 'Rumble Bass', 'Lead', 'Pad']) {
      const t = r.project.tracks.find((x) => x.name === name)!;
      expect(t.clips.length).toBeGreaterThan(3);
      expect(t.clips.every((c) => c.notes && c.notes.length > 0 && c.start >= 0 && c.start + c.length <= 128 + 1e-9)).toBe(true);
      expect(overlaps(t)).toBe(false);
    }
    expect(r.missingSamples).toEqual(['Kick', 'Top Loop', 'Synth / Lead', 'Vocals']);
    expect(r.project.tracks.filter((t) => t.name.toLowerCase().includes('bass') && t.name !== 'Rumble Bass')).toEqual([]);
  });
  it('leaves the break without kick and bass and opens the drops with a crash', () => {
    const drums = r.project.tracks.find((t) => t.name === 'Drums 909')!;
    const bass = r.project.tracks.find((t) => t.name === 'Rumble Bass')!;
    const brk = r.sections.find((s) => s.id === 'break')!;
    const inBreak = (t: Track) => t.clips.some((c) => c.start < brk.start + brk.bars && c.start + c.length > brk.start);
    expect(inBreak(drums)).toBe(false);
    expect(inBreak(bass)).toBe(false);
    const drop = r.sections.find((s) => s.id === 'drop')!;
    const dropClip = drums.clips.find((c) => c.start === drop.start)!;
    expect(dropClip.notes!.some((n) => n.pitch === 49 && n.start === 0)).toBe(true);
  });
  it('rolls the snare in the last bar of each build-up', () => {
    const drums = r.project.tracks.find((t) => t.name === 'Drums 909')!;
    const build = r.sections.find((s) => s.id === 'build')!;
    const roll = drums.clips.find((c) => c.start === build.start + build.bars - 1)!;
    expect(roll.length).toBe(1);
    expect(roll.notes!.length).toBe(16);
    expect(roll.notes![15].velocity).toBeGreaterThan(roll.notes![0].velocity);
  });
  it('is deterministic for a seed and differs between seeds', () => {
    const pitches = (res: typeof r) => JSON.stringify(res.project.tracks.map((t) => t.clips.map((c) => [c.start, c.length, c.notes?.length])));
    expect(pitches(arrange(base(), [], opts))).toBe(pitches(arrange(base(), [], opts)));
    expect(pitches(arrange(base(), [], { ...opts, seed: 99 }))).not.toBe(pitches(r));
  });
  it('never writes automation (Karl: the arranger cannot do that well)', () => {
    expect(r.project.tracks.every((t) => !t.automation?.length)).toBe(true);
  });
  it('names the sections as markers', () => {
    expect(r.project.markers!.map((m) => [m.bar, m.name])).toEqual(r.sections.map((s) => [s.start, s.label]));
  });
  it('can skip the extra tracks', () => {
    const plain = arrange(base(), [], { ...opts, addMissingTracks: false });
    expect(plain.added).toEqual([]);
  });
  it('gives the bass a pump on the 909 kick and keeps instruments', () => {
    const res = arrange(base(), [], opts).project;
    const bass = res.tracks.find((t) => t.name === 'Rumble Bass')!;
    expect(bass.fx?.pump).toBeGreaterThan(0);
    expect(bass.fx?.pumpFrom).toBe(res.tracks.find((t) => t.name === 'Drums 909')!.id);
    expect(trackSynth(bass).wave).toBe('sawtooth');
  });
});

describe('arrange with a library', () => {
  const lib = [
    sample('k1', 'kick', { bpm: 150 }),
    sample('far', 'kick', { bpm: 190 }),
    sample('t1', 'top', { bpm: 150 }),
    sample('s1', 'synth', { bpm: 150, key: 'F minor' }),
    sample('s2', 'synth', { bpm: 150, key: 'E minor' }),
    sample('v1', 'vocal'),
  ];
  const r = arrange(base(), lib, opts);
  it('puts the best-matching samples on the audio tracks', () => {
    const by = (name: string) => r.project.tracks.find((t) => t.name === name)!;
    expect(new Set(by('Kick').clips.map((c) => c.sampleId))).toEqual(new Set(['k1']));
    expect(new Set(by('Synth / Lead').clips.map((c) => c.sampleId))).toEqual(new Set(['s1'])); // E minor clashes with F minor
    expect(by('Vocals').clips.length).toBeGreaterThan(0);
    expect(r.missingSamples).toEqual([]);
    for (const t of r.project.tracks) expect(overlaps(t)).toBe(false);
  });
  it('lets the kick loop carry the kick: the 909 plays no kick pad', () => {
    const drums = r.project.tracks.find((t) => t.name === 'Drums 909')!;
    expect(drums.clips.flatMap((c) => c.notes ?? []).some((n) => n.pitch === 36)).toBe(false);
  });
  it('filters candidates by category, tempo and key', () => {
    expect(candidates(lib, 'kick', { bpm: 150, key: 'F minor' }).map((s) => s.id)).toEqual(['k1']);
    expect(candidates(lib, 'synth', { bpm: 150, key: 'F minor' }).map((s) => s.id)).toEqual(['s1']);
  });
});

describe('the short arrangement', () => {
  it('fits in 64 bars', () => {
    const r = arrange(base(), [], { ...opts, length: 64 });
    for (const t of r.project.tracks) {
      expect(t.clips.every((c) => c.start + c.length <= 64 + 1e-9)).toBe(true);
      expect(overlaps(t)).toBe(false);
    }
  });
});

describe('arrange from a plan', () => {
  const sections = planSections({
    sections: [
      { type: 'intro', bars: 8 },
      { type: 'drop', bars: 16 },
      { type: 'break', bars: 16, mute: ['pad'] },
      { type: 'drop', bars: 16, name: 'Finale' },
      { type: 'outro', bars: 8 },
    ],
  });
  const r = arrange(base(), [], { ...opts, sections, styles: { bass: 'acid' }, addRoles: ['drums', 'bass', 'pad'] });
  const track = (name: string) => r.project.tracks.find((t) => t.name === name)!;

  it('uses the plan length, its markers and only the roles asked for', () => {
    expect(r.added).toEqual(['Drums 909', 'Pad']);
    expect(r.project.markers?.map((m) => m.name)).toEqual(['Intro', 'Drop 1', 'Break', 'Finale', 'Outro']);
    const end = Math.max(...r.project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)));
    expect(end).toBeLessThanOrEqual(64);
  });

  it('keeps a muted role out of its section', () => {
    expect(track('Pad').clips.some((c) => c.start < 40 && c.start + c.length > 24)).toBe(false);
  });

  it('plays the planned bass style', () => {
    const bass = track('Rumble Bass');
    expect(bass.clips.length).toBeGreaterThan(0);
    const plain = arrange(base(), [], { ...opts, sections, addRoles: ['bass'] }).project.tracks.find((t) => t.name === 'Rumble Bass')!;
    expect(JSON.stringify(bass.clips.map((c) => c.notes))).not.toEqual(JSON.stringify(plain.clips.map((c) => c.notes)));
  });
});

describe('effect sounds', () => {
  const fxSample = (name: string, extra: Partial<Sample> = {}): Sample => ({ id: name, name: `${name}.wav`, category: 'other', addedAt: 1, ...extra });
  const lib = [
    fxSample('Dark Impact 03', { duration: 2.4 }),
    fxSample('Long Impact Tail', { duration: 20 }),
    fxSample('SSE Pattern 05 Perc FX', { bpm: 155, duration: 3.1 }),
    fxSample('Rise Sweep 8 Bars', { duration: 12 }),
    sample('vocal-impact', 'vocal', { name: 'Impact Shout.wav' }),
    sample('kick1', 'kick'),
  ];

  it('finds a sample by its name, then by words, and never a vocal', () => {
    expect(findFxSample(lib, { kind: 'impact', sample: 'sse pattern 05 perc fx' })?.id).toBe('SSE Pattern 05 Perc FX');
    expect(findFxSample(lib, { kind: 'impact', search: ['impact'] })?.name).toBe('Dark Impact 03.wav');
    expect(findFxSample(lib, { kind: 'riser' })?.id).toBe('Rise Sweep 8 Bars');
    expect(findFxSample(lib, { kind: 'crash' })).toBeUndefined();
    // vocals stay out of the fallback by the kind's words, but not when the user's own word names them
    expect(findFxSample([sample('vocal-impact', 'vocal', { name: 'Impact Shout.wav' })], { kind: 'impact' })).toBeUndefined();
    expect(findFxSample([sample('vocal-impact', 'vocal', { name: 'Impact Shout.wav' })], { kind: 'impact', search: ['impact'] })?.id).toBe('vocal-impact');
  });

  it('puts the effect on a new audio track at the bar, the length of the sample', () => {
    const r = arrange(base(), lib.filter((x) => x.category !== 'vocal'), { ...opts, addMissingTracks: false, fx: [{ kind: 'impact', bar: 64, search: ['impact'] }] });
    const track = r.project.tracks.find((t) => t.name === 'Impact FX')!;
    expect(r.added).toContain('Impact FX');
    expect(track.kind).toBe('audio');
    expect(track.clips).toHaveLength(1);
    expect(track.clips[0].start).toBe(64);
    expect(track.clips[0].sampleId).toBe('Dark Impact 03');
    expect(track.clips[0].length).toBeGreaterThan(0.25);
    expect(r.fx).toMatchObject([{ track: 'Impact FX', bar: 65, sample: 'Dark Impact 03' }]);
    expect(r.fxMissing).toEqual([]);
  });

  it('says what it could not find instead of pretending', () => {
    const r = arrange(base(), [sample('kick1', 'kick')], { ...opts, addMissingTracks: false, fx: [{ kind: 'impact', bar: 64 }] });
    expect(r.fxMissing).toEqual(['Impact FX (Takt 65, gesucht: impact, hit, boom, slam)']);
    expect(r.project.tracks.some((t) => t.name === 'Impact FX')).toBe(false);
  });

  it('rolling again replaces the effect at that bar and keeps the track\'s other clips', () => {
    const fx = [{ kind: 'impact' as const, bar: 64, search: ['impact'] }];
    const first = arrange(base(), lib, { ...opts, addMissingTracks: false, fx });
    const withOwn = { ...first.project, tracks: first.project.tracks.map((t) => (t.name === 'Impact FX' ? { ...t, clips: [...t.clips, { id: 'mine', sampleId: 'x', start: 8, length: 1, offset: 0 }] } : t)) };
    const again = arrange(withOwn, lib, { ...opts, seed: 99, addMissingTracks: false, fx });
    expect(again.project.tracks.filter((t) => t.name === 'Impact FX')).toHaveLength(1);
    expect(again.added).not.toContain('Impact FX');
    const clips = again.project.tracks.find((t) => t.name === 'Impact FX')!.clips;
    expect(clips.map((c) => c.start).sort((a, b) => a - b)).toEqual([8, 64]);
  });

  it('fxOnly leaves the whole arrangement as it is', () => {
    const start = arrange(base(), lib, { ...opts, addMissingTracks: true });
    const before = JSON.stringify(start.project);
    const r = arrange(start.project, lib, { ...opts, seed: 5, fxOnly: true, fx: [{ kind: 'impact', bar: 64, search: ['impact'] }] });
    const kept = r.project.tracks.filter((t) => t.name !== 'Impact FX');
    expect(JSON.stringify({ ...r.project, tracks: kept })).toBe(before);
    expect(r.project.tracks.find((t) => t.name === 'Impact FX')!.clips[0].start).toBe(64);
    expect(r.added).toEqual(['Impact FX']);
    expect(r.sections).toEqual([]);
  });

  it('searches the words the user asked for, whole words only, and never guesses another sound', () => {
    const karl = [
      fxSample('SSE Pattern 05 Perc FX', { bpm: 155, duration: 3.1 }),
      fxSample('SSE Clap FX', { duration: 1 }),
      ...[1, 2, 3].map((n) => fxSample(`SSE Impact Shot ${n}`, { folder: '06 Impact Shots', duration: 2 })),
      fxSample('White Noise Hit Loop', { bpm: 155, duration: 8 }),
    ];
    for (let seed = 0; seed < 10; seed++) {
      const r = arrange(base(), karl, { ...opts, seed, addMissingTracks: false, fxOnly: true, fx: [{ kind: 'impact', bar: 64, search: ['impact'] }] });
      expect(r.fx[0].sample).toMatch(/^SSE Impact Shot \d$/);
    }
    // a word nothing matches is "not found", not some other effect; only the pack names of the same sound count ("Impact" for an impact)
    expect(findFxSample(karl, { kind: 'other', search: ['boomerang'] })).toBeUndefined();
    expect(findFxSample(karl, { kind: 'impact', search: ['boomerang'] })?.name).toMatch(/^SSE Impact Shot \d\.wav$/);
    // "hit" is a whole word: it finds "Hit Loop" but not a "white" sample
    expect(findFxSample([fxSample('Whitenoise Sweep')], { kind: 'impact', search: ['hit'] })).toBeUndefined();
  });

  it('finds Karl\'s impact shots although the import tagged them as vocals', () => {
    const lib2 = [...[1, 2, 3, 4, 5].map((n) => fxSample(`SSE Impact Shot ${n}`, { category: 'vocal', folder: '06 Impact Shots' })), fxSample('SSE Pattern 05 Perc FX')];
    const hit = withUserWords([{ kind: 'other', bar: 64 }], "'Impact' Sample bei Takt 65 auf neuer Spur", lib2)[0];
    expect(hit.search).toEqual(['impact']);
    const r = arrange(base(), lib2, { ...opts, addMissingTracks: false, fxOnly: true, fx: [hit] });
    expect(r.fx[0].sample).toMatch(/^SSE Impact Shot \d$/);
    expect(r.fxMissing).toEqual([]);
  });
});

describe('fx with a key and a loop length', () => {
  const mk = (id: string, name: string, key?: string, extra: Partial<Sample> = {}): Sample => ({ id, name, key, bpm: 155, category: 'synth', addedAt: 1, ...extra } as Sample);
  it('picks the screech synth in F minor, never a vocal that only has the key in its name', () => {
    const lib = [mk('v', '003_PSP_PYREZ_FULL_VOCAL_155_BPM_Fmin', 'F min', { category: 'vocal' }), mk('a', 'Screech Synth Loop 155 BPM Cmin', 'C min'), mk('b', 'Screech Synth Loop 155 BPM Fmin', 'F min')];
    expect(findFxSample(lib, { kind: 'other', search: ['screech', 'synth', 'fmin'], key: 'F minor' })?.id).toBe('b');
  });
  it('finds nothing rather than a sample that only matches the key', () => {
    const lib = [mk('v', 'FULL_VOCAL_Fmin', 'F min', { category: 'vocal' })];
    expect(findFxSample(lib, { kind: 'other', search: ['screech', 'synth', 'fmin'], key: 'F minor' })).toBeUndefined();
  });
  it('loops the sample over the asked 32 bars from bar 97', () => {
    const r = arrange(base(), [mk('b', 'Screech Synth Loop Fmin', 'F min', { duration: 6 })], { ...opts, addMissingTracks: false, fxOnly: true, fx: [{ kind: 'other', bar: 96, length: 32, search: ['screech'], key: 'F minor', track: 'Screech Synth' }] });
    const clip = r.project.tracks.find((t) => t.name === 'Screech Synth')!.clips[0];
    expect(clip).toMatchObject({ start: 96, length: 32 });
    expect(r.fx[0]).toMatchObject({ bar: 97, bars: 32 });
  });
});

describe('arranging the user\'s own material', () => {
  // Karl's workflow: his own loops on the default tracks, an AI vocal, a sampler kick with his notes. The arrangement must play those.
  const project = (): Project => {
    const p = base();
    const [kick, top, synth, vocal] = p.tracks;
    const sampler = { ...createTrack('other', 8, 'Industrial Kick', 'midi'), synth: { ...trackSynth(createTrack('other', 8)), wave: 'sample' as const, sampleId: 'ik' } };
    return {
      ...p,
      tracks: [
        { ...kick, clips: [{ id: 'k', sampleId: 'my-kick', start: 0, length: 4, offset: 0, gainDb: -2 }] },
        { ...top, clips: [{ id: 't', sampleId: 'my-top', start: 2, length: 2, offset: 1 }] },
        { ...synth, clips: [] },
        { ...vocal, clips: [{ id: 'v', sampleId: 'my-vocal', start: 8, length: 8, offset: 0 }] },
        { ...sampler, clips: [{ id: 's', sampleId: '', start: 0, length: 1, offset: 0, notes: [{ pitch: 60, start: 0, length: 0.25, velocity: 1 }] }] },
      ],
    };
  };
  const library = [sample('lib-kick', 'kick', { bpm: 150 }), sample('lib-top', 'top', { bpm: 150 }), sample('lib-synth', 'synth', { bpm: 150, key: 'F minor' }), sample('lib-vocal', 'vocal', { bpm: 150 })];
  const r = arrange(project(), library, { ...opts, addMissingTracks: false });
  const track = (name: string) => r.project.tracks.find((t) => t.name === name)!;

  it('repeats each track\'s own loop instead of a library sample, with its offset and gain', () => {
    const kick = r.project.tracks[0];
    expect(kick.clips.length).toBeGreaterThan(10);
    expect(kick.clips.every((c) => c.sampleId === 'my-kick' && c.length <= 4 && c.gainDb === -2)).toBe(true);
    const top = r.project.tracks[1];
    expect(top.clips.every((c) => c.sampleId === 'my-top' && c.offset === 1 && c.length <= 2)).toBe(true);
    expect(r.project.tracks[3].clips.every((c) => c.sampleId === 'my-vocal')).toBe(true);
    for (const t of r.project.tracks) expect(overlaps(t)).toBe(false);
  });

  it('fills only the empty track from the library', () => {
    expect(r.project.tracks[2].clips.length).toBeGreaterThan(0);
    expect(r.project.tracks[2].clips.every((c) => c.sampleId === 'lib-synth')).toBe(true);
  });

  it('arranges a sampler drum track with the notes the user wrote', () => {
    const s = track('Industrial Kick');
    expect(roleOf(project().tracks[4])).toBe('kickLoop');
    expect(s.clips.length).toBeGreaterThan(10);
    expect(s.clips.every((c) => c.notes?.length === 1 && c.notes[0].pitch === 60)).toBe(true);
  });

  it('keeps the drums out of the break and the vocal in the drop', () => {
    const brk = r.sections.find((x) => x.id === 'break')!;
    const drop = r.sections.find((x) => x.id === 'drop')!;
    expect(r.project.tracks[0].clips.some((c) => c.start >= brk.start && c.start < brk.start + brk.bars)).toBe(false);
    expect(r.project.tracks[3].clips.some((c) => c.start >= drop.start && c.start < drop.start + drop.bars)).toBe(true);
  });
});

describe('one-shots and the key of the user\'s loops (Karl: "the kick does not hit on the one, it runs like 16ths, a clap instead of a hat, the MIDI is not in key")', () => {
  const project = (): Project => {
    const p = base();
    const [kick, top, synth, vocal] = p.tracks;
    return {
      ...p,
      key: 'E minor',
      tracks: [
        { ...kick, clips: [{ id: 'k', sampleId: 'punch', start: 0, length: 32, offset: 0 }] },
        { ...top, clips: [] },
        { ...synth, clips: [{ id: 's', sampleId: 'melodic', start: 0, length: 8, offset: 0 }] },
        { ...vocal, clips: [] },
      ],
    };
  };
  const library = [
    sample('punch', 'kick', { name: '003_PSP_PYREZ_HARD_TECHNO_PUNCH_KICK.wav', duration: 0.42 }),
    sample('clap', 'top', { name: '001_PSP_PYREZ_CLAP_SHOT_155_BPM.wav', bpm: 150 }),
    sample('melodic', 'synth', { name: '002_PSP_PYREZ_MELODIC_SYNTH_LOOP_150_F#min.wav', bpm: 150, key: 'F# minor' }),
  ];

  it('plays a one-shot kick on every beat from the one, each hit as long as the sample, never looping in itself', () => {
    const r = arrange(project(), library, { ...opts, addMissingTracks: false });
    const drop = r.sections.find((s) => s.id === 'drop')!;
    const hits = r.project.tracks[0].clips.filter((c) => c.start >= drop.start && c.start < drop.start + 1);
    expect(hits.map((c) => c.start - drop.start)).toEqual([0, 0.25, 0.5, 0.75]);
    expect(hits.every((c) => c.length <= 0.25 + 1e-9 && c.sampleId === 'punch')).toBe(true);
  });

  it('puts a clap one-shot from the library on 2 and 4 when there is no top loop', () => {
    const r = arrange(project(), library, { ...opts, addMissingTracks: false });
    const drop = r.sections.find((s) => s.id === 'drop')!;
    const top = r.project.tracks[1].clips.filter((c) => c.start >= drop.start && c.start < drop.start + 1);
    expect(top.map((c) => c.start - drop.start)).toEqual([0.25, 0.75]);
  });

  it('takes a top loop before a one-shot', () => {
    const loop = sample('toploop', 'top', { name: 'Hard Top Loop 150.wav', bpm: 150, duration: (240 / 150) * 2 });
    const r = arrange(project(), [...library, loop], { ...opts, addMissingTracks: false });
    expect(r.project.tracks[1].clips.every((c) => c.sampleId === 'toploop')).toBe(true);
  });

  it('reads the key of the user\'s synth loop', () => {
    expect(materialKey(project(), library)).toBe('F# minor');
    expect(materialKey(project(), library.map((s) => ({ ...s, key: undefined })))).toBeUndefined();
  });
});

describe('recordings and keys (Karl: "no kick and nothing in key")', () => {
  it('a take recorded onto the kick track is neither a kick candidate nor the kick track’s own material', () => {
    const rec = sample('rec:1', 'kick', { name: 'Aufnahme 18.10. 22:36.wav', folder: 'Aufnahmen', bpm: 150 });
    const kick = sample('k', 'kick', { name: 'Kick Loop 150.wav', bpm: 150 });
    const p = base();
    expect(candidates([rec, kick], 'kick', p).map((s) => s.id)).toEqual(['k']);
    p.tracks[0] = { ...p.tracks[0], clips: [{ id: 'c', sampleId: 'rec:1', start: 0, length: 8, offset: 0 }] };
    expect(ownMaterial(p.tracks[0])).toBeUndefined();
    const out = arrange(p, [rec, kick], opts).project;
    expect(out.tracks[0].clips.every((c) => c.sampleId === 'k')).toBe(true);
    // on a vocal track a take is the user's vocal
    const v = createTrack('vocal', 8);
    expect(ownMaterial({ ...v, clips: [{ id: 'c', sampleId: 'rec:2', start: 0, length: 4, offset: 0 }] })?.sampleId).toBe('rec:2');
  });

  it('library loops in another key are not picked; own loops in another key are named', () => {
    const p = base(); // F minor
    const am = sample('am', 'synth', { name: 'SYNTH_LOOP_150_BPM_AMin.wav', bpm: 150, key: 'A minor' });
    const fm = sample('fm', 'synth', { name: 'SYNTH_LOOP_150_BPM_FMin.wav', bpm: 150, key: 'F minor' });
    expect(candidates([am, fm], 'synth', p).map((s) => s.id)).toEqual(['fm']);
    const vocal = sample('v', 'vocal', { name: 'VOCAL_D#Min.wav', key: 'D# minor' });
    p.tracks[3] = { ...p.tracks[3], clips: [{ id: 'c', sampleId: 'v', start: 0, length: 8, offset: 0 }] };
    expect(offKeyLoops(p, [vocal])).toEqual(['Vocals (D# minor)']);
    expect(offKeyLoops({ ...p, key: 'D# minor' }, [vocal])).toEqual([]);
  });
});

describe('Projekt 13: stems, AI vocals and the kit', () => {
  it('an effect is never an AI vocal or a stem, even when its name holds the searched word', () => {
    const lib = [
      sample('vocal:1', 'vocal', { name: 'Stimme PSP Money – Fierce female rave impact.mp3', folder: 'AI Vocals' }),
      sample('stem', 'kick', { name: 'Rave Tune - Drums.mp3', folder: 'Stems Export/Rave Tune' }),
      sample('imp', 'vocal', { name: 'RY_HADES_FX_IMPACT_013.wav', folder: 'RY' }),
    ];
    expect(findFxSample(lib, { kind: 'impact', search: ['rave', 'impact'] })?.id).toBe('imp');
    expect(findFxSample(lib.slice(0, 2), { kind: 'riser', search: ['rave'] })).toBeUndefined();
    // a pack's own word for the same sound
    expect(findFxSample([...lib, sample('up', 'other', { name: 'SMPL_HBVC_160_FX_Uplifter.wav' })], { kind: 'riser', search: ['rave', 'riser'] })?.id).toBe('up');
  });

  it('a stem is no kick loop; the kit decides what an empty track plays', () => {
    const stem = sample('stem', 'kick', { name: 'Hardtekk Tutorial - Drums.mp3', folder: 'Stems Export/Hardtekk Tutorial', bpm: 150 });
    const loop = sample('loop', 'kick', { name: 'Kick Loop 150.wav', bpm: 150 });
    const other = sample('other', 'kick', { name: 'Another Kick Loop 150.wav', bpm: 150 });
    expect(candidates([stem, loop], 'kick', base()).map((s) => s.id)).toEqual(['loop']);
    const out = arrange(base(), [stem, loop, other], { ...opts, kit: { kick: other } }).project;
    expect(new Set(out.tracks[0].clips.map((c) => c.sampleId))).toEqual(new Set(['other']));
  });
});

describe('playRanges (pre-drop gap, vocal chops)', () => {
  const secs = sectionsFor(128); // intro 16, build 16, drop 32, break 12, build2 4, drop2 32, outro 16
  it('kick and bass stop one bar before a drop', () => {
    expect(playRanges('kickLoop', secs, 1, 16, 16)).toEqual([{ start: 16, length: 15 }]);
    expect(playRanges('bass', secs, 1, 24, 8)).toEqual([{ start: 24, length: 7 }]);
    expect(playRanges('topLoop', secs, 1, 16, 16)).toEqual([{ start: 16, length: 16 }]);
    expect(playRanges('kickLoop', secs, 0, 0, 16)).toEqual([{ start: 0, length: 16 }]); // intro → build: no gap
  });
  it('a vocal in a drop plays as 4-bar chops every 8 bars', () => {
    expect(playRanges('vocal', secs, 2, 40, 16)).toEqual([{ start: 40, length: 4 }, { start: 48, length: 4 }]);
    expect(playRanges('vocal', secs, 3, 67, 9)).toEqual([{ start: 67, length: 9 }]); // the break keeps the whole phrase
  });
  it('a drop of 32 bars switches the drum kit at bar 16 and mutes the top loop there', () => {
    const r = arrange(base(), [], { ...opts, addMissingTracks: true });
    const drums = r.project.tracks.find((t) => t.name === 'Drums 909')!;
    const drop = r.sections.find((s) => s.id === 'drop')!;
    expect(drop.bars).toBeGreaterThanOrEqual(32);
    const first = drums.clips.find((c) => c.start === drop.start)!;
    const second = drums.clips.find((c) => c.start === drop.start + 16)!;
    expect(first.length).toBe(16);
    expect(second.length).toBe(16);
    const hatAt0 = (c: { notes?: { pitch: number; start: number }[] }) => c.notes!.some((n) => n.pitch === 42 && n.start === 0);
    expect(hatAt0(first)).toBe(false); // kit-techno: no closed hat on the downbeat
    expect(hatAt0(second)).toBe(true); // kit-rolling: a closed hat on every downbeat that is not an open hat
    const top = r.project.tracks.find((t) => roleOf(t) === 'topLoop');
    if (top && top.clips.length) {
      const covers = (bar: number) => top.clips.some((c) => c.start <= bar && c.start + c.length > bar + 1e-6);
      expect(covers(drop.start + 16)).toBe(false);
    }
    expect(energyPieces('drums', drop, [{ start: drop.start, length: drop.bars }])).toEqual([
      { start: drop.start, length: 16, alt: false },
      { start: drop.start + 16, length: drop.bars - 16, alt: true },
    ]);
  });
  it('lyric parts replace the fixed vocal spans', () => {
    const sections = sectionsFor(128);
    expect(lyricParts('Eins\nZwei\n\nDrei').map((p) => p.lines)).toEqual([2, 1]);
    const places = vocalPlacements(sections, [{ lines: 4 }, { lines: 8 }]);
    expect(places.map((p) => sections[p.index].id)).toEqual(['break', 'drop']);
    expect(places.map((p) => p.bars)).toEqual([8, 16]);
    const vocal = sample('v', 'vocal', { name: 'Hook.wav', bpm: 150, duration: 3.2 });
    const laid = arrange(base(), [vocal], { seed: 3, length: 128, addMissingTracks: false, lyricParts: [{ lines: 4 }, { lines: 8 }] });
    const track = laid.project.tracks.find((t) => roleOf(t) === 'vocal')!;
    const where = new Set(track.clips.map((c) => laid.sections.find((s) => c.start >= s.start && c.start < s.start + s.bars)?.id));
    expect([...where].sort()).toEqual(['break', 'drop']);
    const plain = arrange(base(), [vocal], { seed: 3, length: 128, addMissingTracks: false });
    const plainWhere = new Set(plain.project.tracks.find((t) => roleOf(t) === 'vocal')!.clips.map((c) => plain.sections.find((s) => c.start >= s.start && c.start < s.start + s.bars)?.id));
    expect(plainWhere.has('drop2')).toBe(true);
  });
  it('in a whole arrangement the kick loop has a one-bar hole before each drop', () => {
    const kick = sample('k', 'kick', { name: 'Kick Loop 150.wav', bpm: 150 });
    const out = arrange(base(), [kick], { ...opts, addMissingTracks: false }).project;
    const covered = (bar: number) => out.tracks[0].clips.some((c) => c.start <= bar && c.start + c.length > bar);
    expect(covered(31)).toBe(false); // the bar before drop 1 (bar 32)
    expect(covered(30)).toBe(true);
    expect(covered(32)).toBe(true);
  });
});

describe('all tracks in key (Karl: "if not, pitch the sample so the tune fits")', () => {
  const project = (): Project => {
    const p = base();
    const [kick, top, synth, vocal] = p.tracks;
    return {
      ...p,
      key: 'E minor',
      bpm: 150,
      tracks: [
        { ...kick, clips: [{ id: 'k', sampleId: 'kloop', start: 0, length: 4, offset: 0 }] },
        { ...top, clips: [] },
        { ...synth, clips: [{ id: 's', sampleId: 'synthloop', start: 0, length: 4, offset: 0 }] },
        { ...vocal, clips: [] },
        p.tracks[4],
      ],
    };
  };
  const loopSeconds = (240 / 150) * 4;
  const library = [
    sample('kloop', 'kick', { name: 'Kick Loop 150.wav', bpm: 150, duration: loopSeconds }),
    sample('synthloop', 'synth', { name: 'Synth Loop 150 F#min.wav', bpm: 150, key: 'F# minor', duration: loopSeconds }),
    sample('voc', 'vocal', { name: 'Vocal 150 Emin.wav', bpm: 150, key: 'E minor', duration: loopSeconds }),
    sample('voc2', 'vocal', { name: 'Vocal Hook 140 Emin.wav', bpm: 140, key: 'E minor', duration: loopSeconds }),
  ];

  it('pitches a synth loop in another key by the fewest semitones and says so', () => {
    const r = arrange(project(), library, { ...opts, addMissingTracks: false });
    const synth = r.project.tracks[2];
    expect(synth.clips.length).toBeGreaterThan(0);
    expect(synth.clips.every((c) => c.pitch === -2)).toBe(true); // F# minor -> E minor
    expect(r.pitched).toEqual([`${synth.name} (F# minor −2)`]);
    expect(r.offKey).toEqual([]);
  });

  it('leaves a loop without a key alone', () => {
    const r = arrange(project(), library, { ...opts, addMissingTracks: false });
    expect(r.project.tracks[0].clips.every((c) => c.pitch === undefined)).toBe(true);
  });

  it('merges the loop repeats of a pitched part into long clips (one voice per run, not one per loop)', () => {
    const pitched = arrange(project(), library, { ...opts, addMissingTracks: false }).project.tracks[2];
    const plain = arrange({ ...project(), key: 'F# minor' }, library, { ...opts, addMissingTracks: false }).project.tracks[2];
    expect(pitched.clips.length).toBeLessThan(plain.clips.length / 2);
    // the same bars sound either way
    const bars = (cs: Track['clips']) => cs.reduce((n, c) => n + c.length, 0);
    expect(bars(pitched.clips)).toBeCloseTo(bars(plain.clips), 6);
    expect(pitched.clips.every((c) => c.length % 4 === 0)).toBe(true); // always whole loops
  });

  it('keeps a loop that is in key at its own tempo, and stretches one a re-pitch warp would move out of key', () => {
    const inKey = { ...project(), key: 'F# minor' as const };
    expect(arrange(inKey, library, { ...opts, addMissingTracks: false }).project.tracks[2].clips.every((c) => c.pitch === undefined)).toBe(true);
    const slower = { ...inKey, bpm: 138 };
    const r = arrange(slower, library, { ...opts, addMissingTracks: false });
    expect(r.project.tracks[2].clips.every((c) => c.pitch === 0)).toBe(true); // pitch 0 = time-stretched, key kept
    expect(r.pitched).toEqual([]);
  });

  it('pitches the vocal the kit picked', () => {
    const vocal = sample('kv', 'vocal', { name: 'Vocal 150 Fm.wav', bpm: 150, key: 'F minor', duration: loopSeconds });
    const r = arrange(project(), [...library, vocal], { ...opts, addMissingTracks: false, kit: { vocal } });
    const track = r.project.tracks[3];
    expect(track.clips.length).toBeGreaterThan(0);
    expect(track.clips.every((c) => c.pitch === -1)).toBe(true); // F minor -> E minor
    expect(r.pitched.some((x) => x.includes('F minor −1'))).toBe(true);
  });

  it('pitches an effect with a key in its name, a one-shot impact too', () => {
    const fxLib = [sample('riser', 'synth', { name: 'Riser Fmin.wav', key: 'F minor', bpm: 150, duration: 6.4 }), sample('hit', 'kick', { name: 'Impact Hit Fmin One Shot.wav', key: 'F minor', duration: 0.5 })];
    const r = arrange(project(), fxLib, { ...opts, fxOnly: true, fx: [{ kind: 'riser', bar: 8, search: ['riser'] }, { kind: 'impact', bar: 16, search: ['impact'] }] });
    const risers = r.project.tracks.find((t) => t.name === 'Riser FX')!;
    expect(risers.clips[0].pitch).toBe(-1);
    expect(r.project.tracks.find((t) => t.name === 'Impact FX')!.clips[0].pitch).toBe(-1); // one clip, so one cheap voice
  });
});

describe('snare build from a snare sample', () => {
  const p = (): Project => {
    const x = base();
    return { ...x, tracks: x.tracks.map((t) => ({ ...t, clips: [] })) };
  };
  const snare = sample('snare', 'top', { name: 'Hard Snare 01.wav', duration: 0.3 });

  it('puts the roll on the Snare Build track, replacing an earlier one at the same place', () => {
    const rolls = [{ sampleId: 'snare', bar: 28, bars: 4, hitBars: 0.1 }];
    const once = arrange(p(), [snare], { ...opts, addMissingTracks: false, rolls });
    const track = once.project.tracks.find((t) => t.name === 'Snare Build')!;
    expect(once.added).toContain('Snare Build');
    expect(track.clips).toHaveLength(rollHits(4).length);
    expect(once.rolls).toEqual([{ track: 'Snare Build', bar: 29, bars: 4, sample: 'Hard Snare 01' }]);
    const twice = arrange(once.project, [snare], { ...opts, addMissingTracks: false, rolls });
    expect(twice.project.tracks.find((t) => t.name === 'Snare Build')!.clips).toHaveLength(rollHits(4).length);
  });

  it('is not an arranger role: a later arrangement does not repeat the roll as a loop', () => {
    const once = arrange(p(), [snare], { ...opts, addMissingTracks: false, rolls: [{ sampleId: 'snare', bar: 28, bars: 4, hitBars: 0.1 }] });
    const track = once.project.tracks.find((t) => t.name === 'Snare Build')!;
    expect(roleOf(track)).toBeUndefined();
    expect(roleOf({ ...track, name: 'Anything', built: 'fx' })).toBeUndefined();
  });
});

describe('the arranger picks from the whole library (Karl: "not just PSP PYREZ")', () => {
  it('a library top loop is any of the loops about as near in tempo, not one of the first three by name', () => {
    const names = ['001_PSP_PYREZ', '002_PSP_PYREZ', '003_PSP_PYREZ', '004_PSP_PYREZ', 'RY_HADES', 'SSE', 'Zed'];
    const loops = names.map((n, i) => sample(`t${i}`, 'top', { name: `${n}_TOP_LOOP_150.wav`, bpm: 150, duration: (240 / 150) * 2 }));
    const p = base();
    const picked = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const r = arrange(p, loops, { seed, length: 64, addMissingTracks: false });
      picked.add(r.project.tracks[1].clips[0]?.sampleId ?? '');
    }
    expect(picked.size).toBe(names.length);
  });

  it('a loop far from the tempo still loses to a near one', () => {
    const loops = [sample('near', 'top', { name: 'Zed_TOP_150.wav', bpm: 150, duration: 3.2 }), sample('far', 'top', { name: '001_AAA_TOP_158.wav', bpm: 158, duration: 3.2 })];
    const p = { ...base(), bpm: 150 };
    for (let seed = 1; seed <= 20; seed++) expect(arrange(p, loops, { seed, length: 64, addMissingTracks: false }).project.tracks[1].clips[0]?.sampleId).toBe('near');
  });
});

describe('the kick is a finished kick loop or shot (Karl: "kick loop/shot, kick punch, rumble, bass: the auto arranger takes only the finished ones")', () => {
  const kicks = [
    sample('fin', 'kick', { name: 'PSP_KICK_LOOP_150_BPM.wav', bpm: 150, duration: 3.2 }),
    sample('punch', 'kick', { name: 'HARD_PUNCH_KICK_150.wav', bpm: 150, duration: 3.2 }),
    sample('rumble', 'kick', { name: 'RUMBLE_LOOP_150.wav', bpm: 150, duration: 3.2 }),
    sample('bass', 'kick', { name: 'SUB_BASS_LOOP_150.wav', bpm: 150, duration: 3.2, kickKind: 'bass' }),
    sample('typed', 'kick', { name: 'Kick Loop 150 typed as punch.wav', bpm: 150, duration: 3.2, kickKind: 'punch' }),
  ];
  const empty = (): Project => {
    const p = base();
    return { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: [] })) };
  };

  it('puts only the finished kick on the kick track, whatever the seed', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = arrange(empty(), kicks, { seed, length: 64, addMissingTracks: false });
      expect(new Set(r.project.tracks[0].clips.map((c) => c.sampleId))).toEqual(new Set(['fin']));
    }
  });

  it('leaves the kick track empty (and names it) when the library has no finished kick', () => {
    const r = arrange(empty(), kicks.slice(1), { seed: 1, length: 64, addMissingTracks: false });
    expect(r.project.tracks[0].clips).toEqual([]);
    expect(r.missingSamples).toContain('Kick');
  });

  it('a rumble or bass is not the synth loop either', () => {
    const lib = [sample('lead', 'synth', { name: 'Rave Lead 150 Fmin.wav', bpm: 150, key: 'F minor', duration: 3.2 }), sample('bassloop', 'synth', { name: 'Sub Bass Loop 150 Fmin.wav', bpm: 150, key: 'F minor', duration: 3.2 })];
    for (let seed = 1; seed <= 20; seed++) expect(new Set(arrange(empty(), lib, { seed, length: 64, addMissingTracks: false }).project.tracks[2].clips.map((c) => c.sampleId))).toEqual(new Set(['lead']));
  });

  it('the user\'s own kick is arranged as it is, whatever kind it is', () => {
    const p = empty();
    p.tracks[0] = { ...p.tracks[0], clips: [{ id: 'c', sampleId: 'punch', start: 0, length: 4, offset: 0 }] };
    const r = arrange(p, kicks, { seed: 1, length: 64, addMissingTracks: false });
    expect(new Set(r.project.tracks[0].clips.map((c) => c.sampleId))).toEqual(new Set(['punch']));
  });
});

describe('techno arrangement moves', () => {
  const p = createProject('T', 155, 'F minor');
  const lead = applyPreset(createTrack('synth', p.sceneCount, 'Lead', 'midi'), presetById('ht-rave-lead')!);
  const project: Project = { ...p, tracks: [...p.tracks, lead] };
  const kick = sample('kick loop', 'kick', { bpm: 155, duration: 4 * 4 * (60 / 155) });
  const r = arrange(project, [kick], { length: 128, seed: 3, addMissingTracks: false });
  const secs = sectionsFor(128);
  const outro = secs.find((s) => s.id === 'outro')!;
  it('the kick plays to the end of the outro (a DJ mixes out over it)', () => {
    const k = r.project.tracks.find((t) => roleOf(t) === 'kickLoop' && t.clips.length)!;
    expect(Math.max(...k.clips.map((c) => c.start + c.length))).toBe(outro.start + outro.bars);
  });
  it('the break plays the breakdown of the hook: fewer, longer notes than the drop', () => {
    const l = r.project.tracks.find((t) => t.name === 'Lead')!;
    const at = (id: string) => l.clips.find((c) => c.start === secs.find((s) => s.id === id)!.start)!;
    const drop = at('drop').notes!, brk = at('break').notes!;
    const perBar = (n: unknown[], c: { length: number }) => n.length / c.length;
    expect(perBar(brk, at('break'))).toBeLessThan(perBar(drop, at('drop')) / 2);
    const avgLen = (ns: { length: number }[]) => ns.reduce((a, n) => a + n.length, 0) / ns.length;
    expect(avgLen(brk)).toBeGreaterThan(avgLen(drop) * 2);
  });
  it('the second drop doubles the hook an octave away, the first plays it plain', () => {
    const l = r.project.tracks.find((t) => t.name === 'Lead')!;
    const at = (id: string) => l.clips.find((c) => c.start === secs.find((s) => s.id === id)!.start)!.notes!;
    const d1 = at('drop'), d2 = at('drop2');
    expect(d2.length).toBe(d1.length * 2);
    const span = (ns: { pitch: number }[]) => Math.max(...ns.map((n) => n.pitch)) - Math.min(...ns.map((n) => n.pitch));
    expect(span(d2)).toBeGreaterThanOrEqual(span(d1) + 12);
  });
});
