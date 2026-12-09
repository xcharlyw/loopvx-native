import { BUILD_SOUNDS as SERVER_SOUNDS } from '../../api/arrange';
import { limitedLevel } from '../audio/devicemath';
import { lufsOf } from '../audio/lufs';
import { presetById } from '../audio/presets';
import type { Project, Sample, Track } from '../types';
import { arrange, roleOf } from './arranger';
import { sectionsFor } from './arranger';
import { FEATURES } from './features';
import { snareRolls } from './snareRoll';
import { nudgeSection, parsePlan, planSections, toggleSectionMute } from './arrangePlan';
import { limitSpeakText, moveVocalClips, sliceTake, stretchBpm, sungRequestBars, vocalFields } from './vocalArrange';
import type { ArrangeReplay } from './arranger';
import { createProject, createTrack, trackKind, trackSynth } from './project';
import {
  BUILD_SOUNDS,
  DEFAULT_BUILD_SECTIONS,
  SCHRANZ_BUILD_SECTIONS,
  sectionsForGenre,
  DEFAULT_RECIPE,
  LOW_PRESET,
  autoFaders,
  barsForMinutes,
  buildSkeleton,
  busiestWindow,
  durationText,
  findLimiterGain,
  fitSections,
  leadStyleFor,
  limitAndMeasure,
  levelClass,
  masterChain,
  masterLimiter,
  nextLimiterGain,
  parseBuild,
  pickTransition,
  scaleSections,
  transitionHits,
  pickDrumShot,
  pickLayerSample,
  pickSnareShot,
  pickSynthShot,
  relayout,
  trackWindow,
  withMasterChain,
  withMixRules,
  type BuildRecipe,
} from './trackBuild';

const sample = (id: string, name: string, category: Sample['category'], extra: Partial<Sample> = {}): Sample => ({ id, name, category, addedAt: 1, ...extra });
const base = (): Project => createProject('T', 150, 'F minor');
const total = (s: { bars: number }[]) => s.reduce((n, x) => n + x.bars, 0);
const LIB: Sample[] = [
  sample('k1', 'Hard Kick 03 One Shot.wav', 'kick', { duration: 0.4 }),
  sample('kl', 'Kick Loop 150.wav', 'kick', { bpm: 150, duration: 6.4 }),
  sample('h1', 'Open Hat 2.wav', 'top', { duration: 0.3 }),
  sample('h2', 'Closed Hat 1.wav', 'top', { duration: 0.1 }),
  sample('t1', 'Top Loop Groove 150.wav', 'top', { bpm: 150, duration: 6.4 }),
  sample('s1', 'Rave Stab Fm.wav', 'synth', { duration: 0.8, key: 'F minor' }),
  sample('v1', 'Vocal Hook 150 Fm.wav', 'vocal', { bpm: 150, duration: 12.8, key: 'F minor' }),
];
const recipe = (r: Partial<BuildRecipe> = {}): BuildRecipe => ({ ...DEFAULT_RECIPE, ...r });
const byName = (p: Project, name: string) => p.tracks.find((t) => t.name === name);
/** Runs `fn` with the synth feature flag set, then puts the flag back. */
const withSynths = <T>(on: boolean, fn: () => T): T => {
  const before = FEATURES.synths;
  FEATURES.synths = on;
  try {
    return fn();
  } finally {
    FEATURES.synths = before;
  }
};

describe('recipe', () => {
  it('parseBuild keeps known values, clamps the length and falls back to the defaults', () => {
    expect(parseBuild(null)).toEqual(DEFAULT_RECIPE);
    const r = parseBuild({ minutes: 9, low: 'bass', synth: 'sampler', vocal: 'ai', loudness: 'club', sound: 'ht-hoover', vocalPrompt: ' dark female ', lyrics: ['Feel the night', 'Move'] });
    expect(r).toEqual({ minutes: 6, low: 'bass', synth: 'sampler', vocal: 'ai', loudness: 'club', sound: 'ht-hoover', vocalPrompt: 'dark female', lyrics: 'Feel the night\nMove' });
    expect(parseBuild({ minutes: 3.6, low: 'sub', sound: 'made-up' })).toEqual({ ...DEFAULT_RECIPE, minutes: 3.5 });
  });

  it('parseBuild knows the loop melody and the genres', () => {
    expect(parseBuild({ synth: 'loop' }).synth).toBe('loop');
    expect(parseBuild({ genre: 'trance' }).genre).toBe('trance');
    expect(parseBuild({ genre: 'polka' }).genre).toBeUndefined();
  });

  it('parseBuild never picks a synth while synths are hidden, and still does when the flag is on', () => {
    const before = FEATURES.synths;
    try {
      FEATURES.synths = false;
      expect(parseBuild({ synth: 'synth' }).synth).toBe('loop');
      expect(parseBuild({ synth: 'synth', sound: 'ht-hoover' }).synth).toBe('loop');
      expect(parseBuild({ synth: 'sampler' }).synth).toBe('sampler');
      expect(parseBuild({ synth: 'loop' }).synth).toBe('loop');
      expect(parseBuild({ synth: 'piano' }).synth).toBe('loop');
      expect(parseBuild(null).synth).not.toBe('synth');

      FEATURES.synths = true;
      expect(parseBuild({ synth: 'synth' }).synth).toBe('synth');
      expect(parseBuild({ synth: 'synth', sound: 'ht-hoover' })).toMatchObject({ synth: 'synth', sound: 'ht-hoover' });
      expect(parseBuild({ synth: 'sampler' }).synth).toBe('sampler');
      expect(parseBuild({ synth: 'loop' }).synth).toBe('loop');
      expect(parseBuild({ synth: 'piano' }).synth).toBe('loop');
    } finally {
      FEATURES.synths = before;
    }
  });

  it('every sound the AI may pick exists, and the server offers the same list', () => {
    for (const id of BUILD_SOUNDS) expect(presetById(id)).toBeDefined();
    for (const id of Object.values(LOW_PRESET)) expect(presetById(id)).toBeDefined();
    expect(SERVER_SOUNDS).toEqual(BUILD_SOUNDS);
  });

  it('the melody style follows the sound when the plan names none', () => {
    expect(leadStyleFor('ht-rave-stab')).toBe('rave');
    expect(leadStyleFor('ht-screech-siren')).toBe('screech');
    expect(leadStyleFor('ht-rave-lead')).toBe('hook');
    expect(leadStyleFor(undefined)).toBe('hook');
  });

  it('turns minutes into whole 8-bar phrases', () => {
    expect(barsForMinutes(3.5, 150)).toBe(128);
    expect(barsForMinutes(4, 160)).toBe(160);
    expect(barsForMinutes(3, 145)).toBe(112);
    expect(barsForMinutes(1, 150)).toBe(64);
    expect(barsForMinutes(6, 200)).toBe(256);
    expect(durationText(128, 150)).toBe('3:25');
  });
});

describe('fitSections', () => {
  for (const target of [96, 112, 128, 136, 152, 160, 200]) {
    it(`fits the club structure to ${target} bars`, () => {
      const fit = fitSections(DEFAULT_BUILD_SECTIONS, target);
      expect(total(fit)).toBe(target);
      expect(fit.map((s) => s.type)).toEqual(DEFAULT_BUILD_SECTIONS.map((s) => s.type));
      for (const s of fit) {
        expect(s.bars % 8).toBe(0);
        expect(s.bars).toBeLessThanOrEqual(64);
      }
      expect(Math.min(...fit.filter((s) => s.type === 'drop').map((s) => s.bars))).toBeGreaterThanOrEqual(16);
    });
  }

  it('grows the drops first and shrinks the builds first', () => {
    const longer = fitSections(DEFAULT_BUILD_SECTIONS, total(DEFAULT_BUILD_SECTIONS) + 8);
    expect(longer.filter((s) => s.type === 'drop').map((s) => s.bars)).toEqual([40, 32]);
    const shorter = fitSections(DEFAULT_BUILD_SECTIONS, total(DEFAULT_BUILD_SECTIONS) - 8);
    expect(shorter.filter((s) => s.type === 'build').map((s) => s.bars)).toEqual([8, 8]);
  });

  it('Schranz is a different template: short intro, early drop, hard short outro, all multiples of 8', () => {
    const hard = sectionsForGenre('hard-techno');
    const schranz = sectionsForGenre('schranz');
    expect(schranz).toEqual(SCHRANZ_BUILD_SECTIONS);
    expect(hard.map((s) => s.bars)).toEqual(DEFAULT_BUILD_SECTIONS.map((s) => s.bars));
    const sum = (xs: { bars: number }[]) => xs.reduce((n, s) => n + s.bars, 0);
    expect(sum(schranz)).toBe(112);
    expect(schranz.every((s) => s.bars % 8 === 0)).toBe(true);
    expect(hard.every((s) => s.bars % 8 === 0)).toBe(true);
    expect(schranz[0]).toMatchObject({ type: 'intro', bars: 8 });
    expect(hard[0]).toMatchObject({ type: 'intro', bars: 16 });
    const laid = planSections({ sections: schranz });
    expect(laid.find((s) => s.id === 'drop')!.start).toBe(16);
    expect(planSections({ sections: hard }).find((s) => s.id === 'drop')!.start).toBe(32);
    const outro = schranz[schranz.length - 1];
    const hardOut = hard[hard.length - 1];
    expect(outro).toMatchObject({ type: 'outro', bars: 8 });
    expect(hardOut).toMatchObject({ type: 'outro', bars: 16 });
    expect(outro.mute ?? []).not.toContain('lead');
    expect(hardOut.mute ?? []).toContain('lead');
    expect(outro.mute).not.toEqual(hardOut.mute);
  });
});

describe('AI vocal for a built tune', () => {
  it('uses the chosen genre, language and voice, and the saved text instead of the model hook', () => {
    const fields = vocalFields({ genre: 'schranz', vocalPrompt: 'dark', lyrics: 'model hook' }, { text: 'Mein Text\n\nZweite Strophe', language: 'de' }, 16);
    expect(fields).toMatchObject({ genre: 'schranz', language: 'de', lyrics: 'Mein Text\n\nZweite Strophe', vocalsOnly: true, bars: 16, prompt: 'dark' });
    expect(fields.voiceId).toBeUndefined();
    expect(vocalFields({ lyrics: 'hook lines' }, {}, 8)).toMatchObject({ genre: 'hard-techno', lyrics: 'hook lines', bars: 8 });
    expect(vocalFields({ genre: 'schranz' }, { text: 'Mein Text', language: 'de' }, 8, { voiceId: 'voice-1', voiceName: 'Karl' })).toMatchObject({ voiceId: 'voice-1', voiceName: 'Karl', genre: 'schranz' });
    expect(vocalFields({ genre: 'trance' }, { text: '   ' }, 8).lyrics).toBe('');
  });

  it('slices one sung take so the next part does not replay the first, and cuts a spoken text with a German warning', () => {
    expect(sungRequestBars([{ bars: 8 }, { bars: 8 }])).toBe(16);
    expect(sungRequestBars([{ bars: 32 }])).toBe(16);
    const slices = sliceTake(16, [{ start: 64, bars: 8 }, { start: 96, bars: 8 }]);
    expect(slices).toEqual([{ start: 64, offset: 0, length: 8 }, { start: 96, offset: 8, length: 8 }]);
    expect(slices[1].offset).not.toBe(slices[0].offset);
    expect(sliceTake(8, [{ start: 0, bars: 8 }, { start: 16, bars: 8 }])).toEqual([{ start: 0, offset: 0, length: 8 }]);
    const long = 'a'.repeat(20);
    const cut = limitSpeakText(long, 10);
    expect(cut.text.length).toBeLessThanOrEqual(10);
    expect(cut.warning).toMatch(/zu lang/);
    expect(cut.warning).toMatch(/gekürzt/);
    expect(limitSpeakText('kurz', 10).warning).toBeUndefined();
    // 8 seconds stretched onto 8 bars: one bar per second, 240 BPM at 4 beats.
    expect(stretchBpm(8, 8)).toBe(240);
  });

  it('a section edit keeps the paid vocal and moves transitions and the snare roll', () => {
    const project = createProject('T', 150, 'F minor');
    const vocalId = project.tracks.find((t) => t.category === 'vocal')!.id;
    const source = { ...project, tracks: project.tracks.map((t) => ({ ...t, clips: [] })) };
    const old = planSections({ sections: DEFAULT_BUILD_SECTIONS });
    const brk = old.find((s) => s.id === 'drop')!;
    const breakSec = old.find((s) => s.id === 'break')!;
    const paid = { id: 'paid', sampleId: 'vocal:paid', start: breakSec.start, length: 16, offset: 0 };
    const mixed = { ...source, tracks: source.tracks.map((t) => (t.id === vocalId ? { ...t, clips: [paid] } : t)) };
    const samples = [
      { id: 'imp', name: 'Impact Hit.wav', category: 'other' as const, addedAt: 1, duration: 1 },
      { id: 'up', name: 'Uplifter.wav', category: 'other' as const, addedAt: 1, duration: 8 },
    ];
    const replay: ArrangeReplay = {
      source,
      samples,
      seed: 1,
      addMissingTracks: false,
      fx: [],
      transitions: { impact: { name: 'Impact Hit', bars: 1 }, riser: { name: 'Uplifter', bars: 8 } },
      snareShot: { id: 'snare', bars: 0.1 },
      laid: old,
      vocalTrackId: vocalId,
      keepMix: true,
    };
    const grown = planSections({ sections: nudgeSection(DEFAULT_BUILD_SECTIONS, 0, 1) });
    const once = relayout(replay, grown, mixed);
    const vocal = once.project.tracks.find((t) => t.id === vocalId)!;
    const newBreak = once.sections.find((s) => s.id === 'break')!;
    expect(vocal.clips.find((c) => c.sampleId === 'vocal:paid')).toMatchObject({ start: newBreak.start, length: 16 });
    expect(newBreak.start).toBe(breakSec.start + 8);
    const drop = once.sections.find((s) => s.id === 'drop')!;
    expect(drop.start).toBe(brk.start + 8);
    expect(once.fx.find((f) => f.track === 'Impact FX')?.bar).toBe(drop.start + 1);
    expect(once.rolls[0].bar).toBe(drop.start - once.rolls[0].bars + 1);
    const mutedSections = planSections({ sections: toggleSectionMute(nudgeSection(DEFAULT_BUILD_SECTIONS, 0, 1), DEFAULT_BUILD_SECTIONS.findIndex((s) => s.type === 'break'), 'vocal') });
    const twice = relayout({ ...replay, laid: once.sections }, mutedSections, once.project);
    const kept = twice.project.tracks.find((t) => t.id === vocalId)!.clips.find((c) => c.sampleId === 'vocal:paid')!;
    expect(kept.muted).toBe(true);
    expect(kept.sampleId).toBe('vocal:paid');
    const shrunk = moveVocalClips([{ start: 0, bars: 16 }], [{ start: 0, bars: 8 }], [{ id: 'c', sampleId: 'vocal:paid', start: 0, length: 16, offset: 0 }]);
    expect(shrunk[0].length).toBe(8);
  });
});

describe('sample picks', () => {
  it('takes a kick one-shot, never a loop', () => {
    expect(pickDrumShot(LIB, 'kick', 150)?.id).toBe('k1');
    expect(pickDrumShot([LIB[1]], 'kick', 150)).toBeUndefined();
  });

  it('takes a hat (an open one first), never a kick', () => {
    expect(pickDrumShot(LIB, 'hat', 150)?.id).toBe('h1');
    expect(pickDrumShot([sample('x', 'Kick OH Mix.wav', 'kick', { duration: 0.3 })], 'hat', 150)).toBeUndefined();
  });

  it('takes a synth one-shot for the sampler, no drums and no loops', () => {
    expect(pickSynthShot(LIB, 150)?.id).toBe('s1');
    expect(pickSynthShot([sample('a', 'Synth Loop 150.wav', 'synth', { bpm: 150 }), sample('b', 'Rave Kick Shot.wav', 'kick')], 150)).toBeUndefined();
  });
});

describe('buildSkeleton', () => {
  it('replaces the default project’s empty tracks in place and adds what is missing', () => {
    const { project, slots, added } = withSynths(true, () => buildSkeleton(base(), LIB, recipe(), { seed: 1 }));
    expect(project.tracks.map((t) => t.name)).toEqual(['Kick', 'Offbeat Hat', 'Hihat 16tel', 'Top Loop', 'Rave Synth', 'Vocals']);
    expect(added).toEqual(['Kick', 'Offbeat Hat', 'Hihat 16tel', 'Rave Synth']);
    // The kick is an empty audio track the arranger fills with a finished kick sample; there is no rumble or bass track.
    const kick = project.tracks.find((t) => t.id === slots.kick)!;
    expect(trackKind(kick)).toBe('audio');
    expect(kick.clips).toHaveLength(0);
    expect(roleOf(kick)).toBe('kickLoop');
    expect(project.tracks.some((t) => roleOf(t) === 'bass')).toBe(false);
    expect(project.tracks.find((t) => t.id === slots.hat)!.clips[0].sampleId).toBe('h1');
    expect(trackSynth(project.tracks.find((t) => t.id === slots.synth)!).preset).toBe('ht-rave-lead');
    expect(Object.keys(slots).sort()).toEqual(['hat', 'hat16', 'kick', 'synth', 'top', 'vocal']);
  });

  it('without a library: no synthetic kick (the track stays empty and says so), noise hat, a 909 groove without kick as the top loop', () => {
    const { project, slots, notes } = buildSkeleton(base(), [], recipe({ low: 'bass', vocal: 'none' }), { seed: 2, bass: 'reese' });
    const kick = project.tracks.find((t) => t.id === slots.kick)!;
    expect(trackKind(kick)).toBe('audio');
    expect(kick.clips).toHaveLength(0);
    expect(roleOf(kick)).toBe('kickLoop');
    expect(notes.some((n) => /Keine fertige Kick/.test(n))).toBe(true);
    expect(slots.low).toBeUndefined();
    expect(trackSynth(project.tracks.find((t) => t.id === slots.hat)!).wave).toBe('noise');
    const top = project.tracks.find((t) => t.id === slots.top)!;
    expect(trackSynth(top).wave).toBe('kit909');
    expect(roleOf(top)).toBe('topLoop');
    expect(top.clips[0].notes!.some((n) => n.pitch === 36)).toBe(false);
    expect(notes.length).toBeGreaterThan(0);
    expect(slots.vocal).toBeUndefined(); // "no vocal": no vocal slot (the default project's empty vocal track just stays)
  });

  it('with synths hidden and an empty library, the melody stays empty instead of a Rave Synth', () => {
    const { project, slots, notes } = withSynths(false, () => buildSkeleton(base(), [], recipe({ vocal: 'none' }), { seed: 2 }));
    expect(slots.synth).toBeUndefined();
    expect(project.tracks.some((t) => t.name === 'Rave Synth')).toBe(false);
    expect(project.tracks.some((t) => trackKind(t) === 'midi' && roleOf(t) === 'lead')).toBe(false);
    expect(notes.some((n) => /Melodie bleibt leer/.test(n))).toBe(true);
    // the drums still build without an oscillator stand-in
    expect(trackSynth(project.tracks.find((t) => t.id === slots.hat)!).wave).toBe('noise');
    expect(trackSynth(project.tracks.find((t) => t.id === slots.top)!).wave).toBe('kit909');
  });

  it('keeps tracks the user filled himself', () => {
    const p = base();
    p.tracks[0] = { ...p.tracks[0], name: 'My Kick', clips: [{ id: 'c', sampleId: 'kl', start: 0, length: 4, offset: 0 }] };
    const { project, slots } = buildSkeleton(p, LIB, recipe(), { seed: 3 });
    expect(slots.kick).toBe(p.tracks[0].id);
    expect(project.tracks[0].name).toBe('My Kick');
    expect(project.tracks.filter((t) => roleOf(t) === 'kickLoop')).toHaveLength(1);
  });

  it('building again rebuilds its own tracks in place and keeps the user’s', () => {
    const first = withSynths(true, () => buildSkeleton(base(), LIB, recipe(), { seed: 7 }));
    const sections = planSections({ sections: DEFAULT_BUILD_SECTIONS });
    const arranged = arrange(first.project, LIB, { seed: 7, addMissingTracks: false, sections, styles: { bass: 'rumble' } }).project;
    expect(arranged.tracks.find((t) => t.id === first.slots.synth)!.built).toBe('synth');
    const again = withSynths(true, () => buildSkeleton(arranged, LIB, recipe({ low: 'bass' }), { seed: 8, bass: 'reese' }));
    expect(again.project.tracks.map((t) => t.name)).toEqual(['Kick', 'Offbeat Hat', 'Hihat 16tel', 'Top Loop', 'Rave Synth', 'Vocals']);
    const synth = again.project.tracks.find((t) => t.id === again.slots.synth)!;
    expect(synth.id).not.toBe(first.slots.synth);
    expect(synth.clips).toHaveLength(0); // generated per section again, not the old clip repeated
    expect(again.slots.vocal).toBe(first.slots.vocal); // the vocal track is the user's (it may hold a paid AI vocal)
    expect(again.slots.top).toBe(first.slots.top);
  });

  it('a microphone take on the kick track is no kick: the track is rebuilt as the kick track', () => {
    const p = base();
    p.tracks[0] = { ...p.tracks[0], clips: [{ id: 'r', sampleId: 'rec:1', start: 0, length: 8, offset: 0 }] };
    const { project, slots } = buildSkeleton(p, LIB, recipe(), { seed: 9 });
    expect(project.tracks.filter((t) => roleOf(t) === 'kickLoop')).toHaveLength(1);
    expect(project.tracks.find((t) => t.id === slots.kick)!.clips).toHaveLength(0); // the arranger fills it with a library kick
  });

  it('a sampler synth plays a library one-shot and is arranged as the lead', () => {
    const { project, slots } = buildSkeleton(base(), LIB, recipe({ synth: 'sampler' }), { seed: 4 });
    const synth = project.tracks.find((t) => t.id === slots.synth)!;
    expect(trackSynth(synth).wave).toBe('sample');
    expect(trackSynth(synth).sampleId).toBe('s1');
    expect(roleOf(synth)).toBe('lead');
  });
});

describe('a synth loop as the melody', () => {
  const LOOPS: Sample[] = [...LIB, sample('sl', 'Synth Loop Fm 150.wav', 'synth', { bpm: 150, duration: 6.4, key: 'F minor' })];

  it('makes an audio Synth Loop track the arranger fills with the kit loop', () => {
    const { project, slots, notes } = buildSkeleton(base(), LOOPS, recipe({ synth: 'loop' }), { seed: 1 });
    const synth = project.tracks.find((t) => t.id === slots.synth)!;
    expect(trackKind(synth)).toBe('audio');
    // the empty default synth track carries the loop: one synth loop track, no MIDI lead next to it
    expect(project.tracks.filter((t) => roleOf(t) === 'synthLoop')).toHaveLength(1);
    expect(project.tracks.some((t) => roleOf(t) === 'lead')).toBe(false);
    expect(roleOf(synth)).toBe('synthLoop');
    expect(synth.clips).toHaveLength(0);
    expect(notes).toEqual([]);
  });

  it('keeps an own synth loop of the user', () => {
    const p = base();
    const own = p.tracks.find((t) => roleOf(t) === 'synthLoop')!;
    p.tracks = p.tracks.map((t) => (t.id === own.id ? { ...t, clips: [{ id: 'c', sampleId: 'sl', start: 0, length: 4, offset: 0 }] } : t));
    const { slots } = buildSkeleton(p, LOOPS, recipe({ synth: 'loop' }), { seed: 1 });
    expect(slots.synth).toBe(own.id);
  });

  it('plays a synth instead and says so when the library has no synth loop', () => {
    const { project, slots, notes } = withSynths(true, () => buildSkeleton(base(), LIB, recipe({ synth: 'loop' }), { seed: 1 }));
    expect(trackKind(project.tracks.find((t) => t.id === slots.synth)!)).toBe('midi');
    expect(notes.some((n) => /Kein Synth-Loop/.test(n))).toBe(true);
  });

  it('the arranged melody loop is pitched into the project key and the snare build lands before the drop', () => {
    const sk = buildSkeleton({ ...base(), key: 'E minor' }, LOOPS, recipe({ synth: 'loop' }), { seed: 1 });
    const sections = planSections({ sections: fitSections(DEFAULT_BUILD_SECTIONS, 128) });
    const loop = LOOPS.find((x) => x.id === 'sl')!;
    const snare = sample('sn', 'Hard Snare 01.wav', 'top', { duration: 0.3 });
    const rolls = snareRolls(sections, { id: 'sn', bars: 0.1 });
    const r = arrange(sk.project, [...LOOPS, snare], { seed: 1, addMissingTracks: false, sections, kit: { synth: loop }, rolls });
    const synth = r.project.tracks.find((t) => t.id === sk.slots.synth)!;
    expect(synth.clips.length).toBeGreaterThan(0);
    expect(synth.clips.every((c) => c.pitch === -1)).toBe(true); // F minor -> E minor
    const track = r.project.tracks.find((t) => t.name === 'Snare Build')!;
    const drop = sections.find((x) => x.id === 'drop')!;
    // the last roll hit is a 1/16 right before the drop, and nothing of the roll plays after it starts
    const last = track.clips.filter((c) => c.start < drop.start).sort((a, b) => b.start - a.start)[0];
    expect(last.start + 1 / 16).toBeCloseTo(drop.start, 6);
    expect(track.clips.some((c) => c.start >= drop.start && c.start < drop.start + 1)).toBe(false);
    expect(r.rolls).toHaveLength(2);
  });

  it('the genre picks the synth sound when the plan names none', () => {
    const { project, slots } = withSynths(true, () => buildSkeleton(base(), LIB, recipe({ genre: 'trance' }), { seed: 1 }));
    expect(trackSynth(project.tracks.find((t) => t.id === slots.synth)!).preset).toBe('tl-hard');
    const named = withSynths(true, () => buildSkeleton(base(), LIB, recipe({ genre: 'trance', sound: 'ht-hoover' }), { seed: 1 }));
    expect(trackSynth(named.project.tracks.find((t) => t.id === named.slots.synth)!).preset).toBe('ht-hoover');
  });
});

describe('the pickers use the whole library, not the first names in the alphabet', () => {
  const names = ['001_PSP_PYREZ', '002_PSP_PYREZ', '003_PSP_PYREZ', '004_PSP_PYREZ', '005_PSP_PYREZ', '006_PSP_PYREZ', 'RY_HADES', 'SSE', 'Zed'];
  const reach = (make: (i: number) => Sample, pickOne: (list: Sample[], rand: () => number) => Sample | undefined) => {
    const list = names.map((_, i) => make(i));
    const got = new Set(Array.from({ length: 90 }, (_, k) => pickOne(list, () => k / 90)?.id));
    return got.size;
  };

  it('every kick one-shot, hat, snare, synth one-shot, impact and riser can be picked', () => {
    expect(reach((i) => sample(`k${i}`, `${names[i]} Kick 01 One Shot.wav`, 'kick', { duration: 0.4 }), (l, r) => pickDrumShot(l, 'kick', 150, r))).toBe(names.length);
    expect(reach((i) => sample(`h${i}`, `${names[i]} Open Hat 01 One Shot.wav`, 'top', { duration: 0.3 }), (l, r) => pickDrumShot(l, 'hat', 150, r))).toBe(names.length);
    expect(reach((i) => sample(`s${i}`, `${names[i]} Snare 01 One Shot.wav`, 'top', { duration: 0.3 }), (l, r) => pickSnareShot(l, 150, r))).toBe(names.length);
    expect(reach((i) => sample(`y${i}`, `${names[i]} Rave Stab 01.wav`, 'synth', { duration: 0.8 }), (l, r) => pickSynthShot(l, 150, r))).toBe(names.length);
    expect(reach((i) => sample(`i${i}`, `${names[i]} FX Impact 01.wav`, 'other', { duration: 2 }), (l, r) => pickTransition(l, 'impact', r))).toBe(names.length);
    expect(reach((i) => sample(`r${i}`, `${names[i]} FX Uplifter 01.wav`, 'other', { duration: 6 }), (l, r) => pickTransition(l, 'riser', r))).toBe(names.length);
  });
});

describe('kick shots for the skeleton are finished kicks', () => {
  it('pickDrumShot takes no punch, rumble or bass as the kick', () => {
    const lib = [sample('p', 'Punch Kick 01 One Shot.wav', 'kick', { duration: 0.4 }), sample('r', 'Rumble 01 One Shot.wav', 'kick', { duration: 0.8 }), sample('f', 'Hard Kick 02 One Shot.wav', 'kick', { duration: 0.4 })];
    for (let i = 0; i < 10; i++) expect(pickDrumShot(lib, 'kick', 150, () => i / 10)?.id).toBe('f');
    expect(pickDrumShot(lib.slice(0, 2), 'kick', 150)).toBeUndefined();
  });

  it('says so when the library has only punches, rumbles and basses', () => {
    const lib = [sample('p', 'Punch Kick 150.wav', 'kick', { bpm: 150, duration: 3.2 }), sample('r', 'Rumble Loop 150.wav', 'kick', { bpm: 150, duration: 3.2 })];
    const { notes } = buildSkeleton(base(), lib, recipe({ vocal: 'none' }), { seed: 1 });
    expect(notes.some((n) => /Keine fertige Kick/.test(n))).toBe(true);
  });

  it('the sampler melody is no bass', () => {
    const lib = [sample('b', 'Sub Bass Stab One Shot.wav', 'synth', { duration: 0.5 }), sample('l', 'Rave Stab One Shot.wav', 'synth', { duration: 0.5 })];
    for (let i = 0; i < 10; i++) expect(pickSynthShot(lib, 150, () => i / 10)?.id).toBe('l');
  });
});

describe('snare shot for the snare build', () => {
  const lib = [
    sample('a', 'Hard Snare 01.wav', 'top', { duration: 0.3 }),
    sample('b', 'Snare Loop 150.wav', 'top', { bpm: 150, duration: 3.2 }),
    sample('c', 'Clap 02.wav', 'top', { duration: 0.2 }),
    sample('d', 'Snare Build 8 Bars.wav', 'top', { bpm: 150, duration: 12.8 }),
    sample('e', 'Snare One Shot.wav', 'kick', { duration: 0.25 }),
    sample('f', 'Snare Vox.wav', 'vocal', { duration: 0.3 }),
  ];

  it('takes a single snare hit: no loop, no ready-made build, no clap, no vocal', () => {
    // without the named one-shot 'e', the only snare hit left is 'a' (the loop, the ready-made build, the clap and the vocal are out)
    const rest = lib.filter((x) => x.id !== 'e');
    const picked = new Set(Array.from({ length: 12 }, (_, i) => pickSnareShot(rest, 150, () => i / 12)?.id));
    expect([...picked]).toEqual(['a']);
  });

  it('prefers a named one-shot and finds nothing without a snare', () => {
    expect(pickSnareShot(lib, 150)?.id).toBe('e');
    expect(pickSnareShot([lib[2], lib[1]], 150)).toBeUndefined();
  });
});

describe('a built tune', () => {
  const build = (r = recipe()) => withSynths(true, () => {
    const sk = buildSkeleton(base(), LIB, r, { seed: 5 });
    const sections = planSections({ sections: fitSections(DEFAULT_BUILD_SECTIONS, barsForMinutes(r.minutes, 150)) });
    const res = arrange(sk.project, LIB, { seed: 5, addMissingTracks: false, sections, styles: { bass: 'rumble', lead: 'rave' } });
    return { ...res, slots: sk.slots, sections };
  });

  it('fills the length, a finished kick loop (no bass track), no kick in the break, a melody in the drops', () => {
    const { project, slots, sections } = build();
    const end = Math.max(...project.tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)));
    expect(end).toBeLessThanOrEqual(128);
    expect(end).toBeGreaterThan(120);
    const kick = project.tracks.find((t) => t.id === slots.kick)!;
    expect(kick.clips.length).toBeGreaterThan(0);
    expect(kick.clips.every((c) => c.sampleId === 'kl')).toBe(true); // the kick LOOP (kick + rumble + bass in one), not the one-shot
    expect(project.tracks.some((t) => roleOf(t) === 'bass')).toBe(false);
    const brk = sections.find((s) => s.id === 'break')!;
    const inBreak = (t: Track) => t.clips.some((c) => c.start < brk.start + brk.bars && c.start + c.length > brk.start);
    expect(inBreak(kick)).toBe(false);
    const hat = project.tracks.find((t) => t.id === slots.hat)!;
    expect(hat.clips.some((c) => Math.abs((c.start % 1) - 0.125) < 1e-9)).toBe(true);
    const drop = sections.find((s) => s.id === 'drop')!;
    const synth = project.tracks.find((t) => t.id === slots.synth)!;
    expect(synth.clips.some((c) => c.start >= drop.start && c.start < drop.start + drop.bars && (c.notes?.length ?? 0) > 0)).toBe(true);
    expect(project.markers?.map((m) => m.name)).toContain('Break');
  });

  it('mix rules: low cut on everything but the kick, sends', () => {
    const { project, slots } = build();
    const mixed = withMixRules(project, slots);
    const t = (slot: keyof typeof slots) => mixed.tracks.find((x) => x.id === slots[slot])!;
    expect(t('kick').devices ?? []).toHaveLength(0);
    for (const slot of ['hat', 'top', 'synth', 'vocal'] as const) expect(t(slot).devices?.find((d) => d.type === 'eq')?.params.hp).toBeGreaterThanOrEqual(150);
    expect(t('vocal').fx?.reverb).toBeGreaterThan(0);
    // run twice: nothing doubles
    expect(withMixRules(mixed, slots).tracks.map((x) => x.devices?.length ?? 0)).toEqual(mixed.tracks.map((x) => x.devices?.length ?? 0));
  });
});

describe('mix levels', () => {
  it('sets every track against the kick and leaves the kick peak at -6 dBFS', () => {
    const f = autoFaders(
      [
        { id: 'k', volume: 0.9, lufs: -12, peakDb: -3, level: 0 },
        { id: 'b', volume: 0.8, lufs: -20, peakDb: -12, level: -3 },
        { id: 'h', volume: 0.5, lufs: -18, peakDb: -10, level: -13 },
        { id: 'silent', volume: 0.7, lufs: -Infinity, peakDb: -Infinity, level: -6 },
      ],
      'k',
    );
    expect(f.silent).toBeUndefined();
    const db = (v: number) => 20 * Math.log10(v);
    // the kick moves so its peak sits at -6
    expect(-3 + db(f.k / 0.9)).toBeCloseTo(-6, 0);
    // bass 3 LU under the kick, hat 13 LU under
    const kick = -12 + db(f.k / 0.9);
    expect(-20 + db(f.b / 0.8) - kick).toBeCloseTo(-3, 0);
    expect(-18 + db(f.h / 0.5) - kick).toBeCloseTo(-13, 0);
  });

  it('never needs a fader above 1.2', () => {
    const f = autoFaders([{ id: 'k', volume: 1, lufs: -30, peakDb: -24, level: 0 }, { id: 'v', volume: 0.2, lufs: -40, peakDb: -30, level: -5 }], 'k');
    expect(Math.max(...Object.values(f))).toBeLessThanOrEqual(1.2);
  });

  it('levelClass: slot first, else hats by name, else the role', () => {
    const hat = createTrack('top', 8, 'Closed Hats', 'audio');
    expect(levelClass(hat)).toBe('hat');
    expect(levelClass(createTrack('vocal', 8))).toBe('vocal');
    expect(levelClass(hat, { synth: hat.id })).toBe('synth');
  });

  it('busiestWindow finds where most tracks play; trackWindow falls back to the track’s own part', () => {
    const p = base();
    const clip = (start: number, length: number) => ({ id: `${start}`, sampleId: 'x', start, length, offset: 0 });
    p.tracks[0].clips = [clip(0, 64)];
    p.tracks[1].clips = [clip(16, 16)];
    p.tracks[2].clips = [clip(20, 8)];
    p.tracks[3].clips = [clip(48, 8)];
    expect(busiestWindow(p, 8)).toEqual({ from: 20, to: 28 });
    expect(busiestWindow(p)).toEqual({ from: 20, to: 24 });
    expect(trackWindow(p.tracks[3], { from: 20, to: 28 }, 8)).toEqual({ from: 48, to: 56 });
    expect(trackWindow(createTrack('kick', 8), { from: 20, to: 28 })).toBeNull();
  });

  it('busiestWindow prefers a drop and avoids a closed filter', () => {
    const p = base();
    const clip = (start: number, length: number) => ({ id: `${start}`, sampleId: 'x', start, length, offset: 0 });
    for (const t of p.tracks) t.clips = [clip(0, 32)];
    // all four play everywhere; bars 0..16 have the filter closed on two of them
    p.tracks[0].automation = [{ param: 'filter', points: [{ bar: 0, value: -0.85 }, { bar: 16, value: 0 }] }];
    p.tracks[1].automation = [{ param: 'filter', points: [{ bar: 0, value: -0.85 }, { bar: 16, value: 0 }] }];
    expect(busiestWindow(p).from).toBeGreaterThanOrEqual(16);
    p.markers = [{ id: 'a', bar: 0, name: 'Build' }, { id: 'b', bar: 24, name: 'Drop 1' }];
    expect(busiestWindow(p)).toEqual({ from: 24, to: 28 });
  });
});

describe('master', () => {
  it('chain: low cut, saturation, limiter under the safety knee, meter on the target', () => {
    const chain = masterChain('hard', 5);
    expect(chain.map((d) => d.type)).toEqual(['eq', 'sat', 'limiter', 'meter']);
    expect(chain[2].params).toEqual({ gain: 5, ceiling: -1 });
    expect(chain[3].params.target).toBe(2);
    expect(masterLimiter(withMasterChain(base(), 'club'))?.params.gain).toBe(4);
  });

  it('nextLimiterGain moves by the distance, in half dB, inside 0..18', () => {
    expect(nextLimiterGain(4, -9.3, -6.5)).toBe(7);
    expect(nextLimiterGain(1, -4, -8)).toBe(0);
    expect(nextLimiterGain(16, -20, -6.5)).toBe(18);
    expect(nextLimiterGain(3, -Infinity, -6.5)).toBe(3);
  });
});

describe('master loudness', () => {
  const tone = (amp: number) => Float32Array.from({ length: 44100 * 4 }, (_, i) => amp * Math.sin((2 * Math.PI * 997 * i) / 44100));

  it('limitAndMeasure follows the Limiter device’s curve', () => {
    const { peakDb } = limitAndMeasure([tone(0.3)], 44100, 6, -1);
    expect(peakDb).toBeCloseTo(20 * Math.log10(limitedLevel(0.3, 6, -1)), 1);
    // quiet enough: neither limiter changes the level
    expect(limitAndMeasure([tone(0.1)], 44100, 0, 0).lufs).toBeCloseTo(lufsOf([tone(0.1)], 44100), 1);
  });

  it('findLimiterGain reaches a reachable target and stops at 18 dB for an impossible one', () => {
    const quiet = [tone(0.05), tone(0.05)];
    const hit = findLimiterGain(quiet, 44100, -1, -12);
    expect(Math.abs(hit.lufs - -12)).toBeLessThan(0.4);
    expect(hit.peakDb).toBeLessThanOrEqual(-0.9);
    expect(findLimiterGain([tone(0.0001)], 44100, -1, -6).gain).toBe(18);
  });
});

describe('parsePlan scope track', () => {
  it('reads the build, keeps only a pad as an extra role, and always has a structure', () => {
    const p = parsePlan({ scope: 'track', sections: [], addRoles: ['drums', 'pad'], build: { minutes: 4, low: 'bass', vocal: 'none' }, styles: { lead: 'rave' } })!;
    expect(p.scope).toBe('track');
    expect(p.build).toMatchObject({ minutes: 4, low: 'bass', vocal: 'none' });
    expect(p.addRoles).toEqual(['pad']);
    expect(p.automation).toBe(false); // the app writes no automation
    expect(p.sections.map((s) => s.type)).toEqual(DEFAULT_BUILD_SECTIONS.map((s) => s.type));
    const own = parsePlan({ scope: 'track', sections: [{ type: 'intro', bars: 32 }, { type: 'drop', bars: 64 }, { type: 'outro', bars: 32 }] })!;
    expect(own.sections.map((s) => s.bars)).toEqual([32, 64, 32]);
    expect(own.build).toEqual(DEFAULT_RECIPE);
  });
});

describe('references and transitions', () => {
  it('scaleSections keeps a reference’s proportions at the new length', () => {
    const ref = [{ type: 'intro' as const, bars: 32 }, { type: 'drop' as const, bars: 64 }, { type: 'break' as const, bars: 32 }, { type: 'drop' as const, bars: 32 }, { type: 'outro' as const, bars: 32 }];
    const s = scaleSections(ref, 128);
    expect(total(s)).toBe(128);
    expect(s[1].bars).toBeGreaterThan(s[0].bars); // the long first drop stays the longest part
    expect(s.map((x) => x.type)).toEqual(ref.map((x) => x.type));
  });

  it('picks transitions by Karl’s names, whatever their category', () => {
    const lib = [
      sample('i', 'RY_HADES_FX_IMPACT_013.wav', 'vocal'),
      sample('u', 'SMPL_HBVC_160_FX_Uplifter_03.wav', 'other'),
      sample('s', 'Snare Build 160.wav', 'top'),
      sample('k', 'Kick Hit.wav', 'kick'),
    ];
    expect(pickTransition(lib, 'impact')?.id).toBe('i');
    expect(pickTransition(lib, 'riser')?.id).toBe('u');
    expect(pickTransition(lib, 'snare')?.id).toBe('s');
    expect(pickTransition([lib[3]], 'snare')).toBeUndefined();
  });

  it('impact on every drop after the first section, uplifter and snare build ending on the drop', () => {
    const sections = planSections({ sections: DEFAULT_BUILD_SECTIONS }); // drops at 32 and 88
    const hits = transitionHits(sections, { impact: { name: 'imp', bars: 1.5 }, riser: { name: 'up', bars: 12 }, snare: { name: 'sn', bars: 4 } });
    const at = (track: string) => hits.filter((h) => h.track === track).map((h) => [h.bar, h.length]);
    expect(at('Impact FX')).toEqual([[32, 1.5], [88, 1.5]]);
    expect(at('Uplifter FX')).toEqual([[24, 8], [80, 8]]);
    expect(at('Snare Build')).toEqual([[28, 4], [84, 4]]);
  });
});

describe('hat layers, percussion and rides (Karl: "the offbeat hat is an open hihat, closed hihat shots become a 16th layer")', () => {
  const lib: Sample[] = [
    sample('ch', 'Closed Hat 1.wav', 'top', { duration: 0.1 }),
    sample('oh', 'OH 05.wav', 'top', { duration: 0.4 }),
    sample('hx', 'Hat 7.wav', 'top', { duration: 0.2 }),
    sample('pc', 'Perc Shot 3.wav', 'top', { duration: 0.2 }),
    sample('rl', 'Ride Loop 150.wav', 'top', { bpm: 150, duration: 6.4 }),
    sample('t1', 'Top Loop Groove 150.wav', 'top', { bpm: 150, duration: 6.4 }),
  ];

  it('the offbeat hat takes an open hihat over any other hat', () => {
    for (let seed = 0; seed < 5; seed++) expect(pickDrumShot(lib, 'hat', 150, () => seed / 5)?.id).toBe('oh');
  });

  it('a closed hihat shot becomes a sampler track with 16ths under the open hat', () => {
    const { project, slots } = buildSkeleton(base(), lib, recipe(), { seed: 3 });
    const layer = project.tracks.find((t) => t.id === slots.hat16)!;
    expect([layer.name, trackKind(layer), trackSynth(layer).wave, trackSynth(layer).sampleId, layer.sampleType]).toEqual(['Hihat 16tel', 'midi', 'sample', 'ch', 'closedhat']);
    expect(layer.clips[0].notes!.map((n) => n.start)).toEqual(Array.from({ length: 16 }, (_, i) => i / 16));
    expect(roleOf(layer)).toBe('topLoop'); // it plays with the hats, from the intro on
  });

  it('percussion and ride become extra layers that only play in the drops', () => {
    const { project, slots } = buildSkeleton(base(), lib, recipe(), { seed: 3 });
    const perc = project.tracks.find((t) => t.id === slots.perc)!;
    const ride = project.tracks.find((t) => t.id === slots.ride)!;
    expect([perc.name, trackKind(perc), roleOf(perc)]).toEqual(['Percussions', 'midi', 'layer']);
    expect([ride.name, trackKind(ride), roleOf(ride), ride.clips[0].length]).toEqual(['Rides', 'audio', 'layer', 4]); // a 4-bar loop as an audio clip
    const sections = sectionsFor(64);
    const done = arrange(project, lib, { sections, seed: 3, addMissingTracks: false }).project;
    const drops = sections.filter((x) => x.id === 'drop' || x.id === 'drop2');
    const inDrop = (bar: number) => drops.some((d) => bar >= d.start && bar < d.start + d.bars);
    for (const id of [slots.perc, slots.ride]) {
      const clips = done.tracks.find((t) => t.id === id)!.clips;
      expect(clips.length).toBeGreaterThan(0);
      expect(clips.every((c) => inDrop(c.start))).toBe(true);
    }
  });

  it('no layer without a sample of its type', () => {
    const { slots } = buildSkeleton(base(), [lib[1], lib[5]], recipe(), { seed: 3 });
    expect([slots.hat16, slots.perc, slots.ride]).toEqual([undefined, undefined, undefined]);
  });

  it('a favourite wins among the samples of a layer', () => {
    const two = [sample('c1', 'Closed Hat 1.wav', 'top', { duration: 0.1 }), sample('c2', 'Closed Hat 2.wav', 'top', { duration: 0.1, favorite: true })];
    for (let seed = 0; seed < 5; seed++) expect(pickLayerSample(two, 'closedhat', 150, { shotOnly: true, rand: () => seed / 5 })?.id).toBe('c2');
  });
});
