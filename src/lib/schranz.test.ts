import { pitchClasses, reworkAnthem, schranzRiff, SCALES, type MelodyOpts } from './melody';
import { generatePattern } from './patterns';
import { seededRandom } from './patterns';
import { GENRES } from './genre';
import { parsePlan, planSections } from './arrangePlan';
import { SCHRANZ_BUILD_SECTIONS, sectionsForGenre } from './trackBuild';
import { arrange, roleOf } from './arranger';
import { applyPreset, presetById } from '../audio/presets';
import { createProject, createTrack } from './project';
import type { Sample } from '../types';

const opts = (seed: number, scale: MelodyOpts['scale'] = 'minor', bars = 8): MelodyOpts => ({ root: 5, scale, bars, rand: seededRandom(seed) });
const step = (start: number) => Math.round(start * 16);

describe('Schranz riff', () => {
  it('stays in key in every scale and never hits on the beat', () => {
    for (const sc of SCALES)
      for (let seed = 1; seed < 20; seed++) {
        const notes = schranzRiff(opts(seed, sc.id));
        const key = pitchClasses(5, sc.id);
        expect(notes.every((n) => key.has(((n.pitch % 12) + 12) % 12))).toBe(true);
        expect(notes.every((n) => step(n.start) % 4 !== 0)).toBe(true); // the kick is left alone
      }
  });
  it('repeats its rhythm every bar and drops the fourth bar an octave', () => {
    const notes = schranzRiff(opts(4));
    const bar = (b: number) => notes.filter((n) => Math.floor(n.start + 1e-9) === b);
    expect(bar(1).map((n) => step(n.start) - 16)).toEqual(bar(0).map((n) => step(n.start)));
    const lowest = (b: number) => Math.min(...bar(b).map((n) => n.pitch));
    expect(lowest(3)).toBe(lowest(0) - 12);
  });
  it('uses the flat second as tension in the Phrygian scale', () => {
    const notes = schranzRiff(opts(2, 'phrygian'));
    const pcs = new Set(notes.map((n) => (((n.pitch - 5) % 12) + 12) % 12));
    expect(pcs.has(1)).toBe(true);
  });
});

describe('rework anthem', () => {
  it('is in key, with long notes, and ends each 8-bar phrase on the root', () => {
    for (let seed = 1; seed < 20; seed++) {
      const notes = reworkAnthem(opts(seed));
      const key = pitchClasses(5, 'minor');
      expect(notes.every((n) => key.has(((n.pitch % 12) + 12) % 12))).toBe(true);
      expect(notes.every((n) => n.length >= 1 / 4 - 1e-9)).toBe(true);
      const last = notes.filter((n) => n.start < 8 - 1e-9).sort((a, b) => a.start - b.start).pop()!;
      expect((((last.pitch - 5) % 12) + 12) % 12).toBe(0);
    }
  });
});

describe('Schranz and Baile drums', () => {
  it('kit-schranz: kick on every beat, the clap only on beat 4 of every second bar, toks between', () => {
    const notes = generatePattern('kit-schranz', { root: 0, bars: 2, seed: 3 });
    expect(notes.filter((n) => n.pitch === 36).map((n) => step(n.start))).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
    expect(notes.filter((n) => n.pitch === 39).map((n) => step(n.start))).toEqual([28]);
    expect(notes.filter((n) => n.pitch === 37).every((n) => step(n.start) % 4 !== 0)).toBe(true);
  });
  it('kit-baile: the tamborzão on the toms over four-on-the-floor', () => {
    const notes = generatePattern('kit-baile', { root: 0, bars: 1, seed: 1 });
    expect(notes.filter((n) => n.pitch === 36)).toHaveLength(4);
    expect(notes.filter((n) => [41, 45, 48].includes(n.pitch)).map((n) => step(n.start))).toEqual([0, 3, 6, 10, 12]);
  });
});

describe('Schranz arrangement', () => {
  const sum = (xs: { bars: number }[]) => xs.reduce((n, s) => n + s.bars, 0);
  it('the template is 112 bars, every section a multiple of 8, with a short intro, an early drop and a hard short outro', () => {
    const s = SCHRANZ_BUILD_SECTIONS;
    expect(sum(s)).toBe(112);
    expect(s.every((x) => x.bars % 8 === 0)).toBe(true);
    expect(s[0]).toMatchObject({ type: 'intro', bars: 8 });
    const laid = planSections({ sections: s });
    expect(laid.find((x) => x.id === 'drop')!.start).toBe(16);
    const outro = s[s.length - 1];
    const hardOut = sectionsForGenre('hard-techno').at(-1)!;
    expect(outro).toMatchObject({ type: 'outro', bars: 8 });
    expect(hardOut.bars).toBe(16);
    expect(outro.mute ?? []).not.toContain('lead');
    expect(hardOut.mute).toContain('lead');
  });
  it('a 32-bar drop changes at bar 16, and the kick gap before it does not depend on the seed', () => {
    const sections = planSections({ sections: SCHRANZ_BUILD_SECTIONS });
    const project = createProject('S', 155, 'F minor');
    const drums = applyPreset(createTrack('kick', project.sceneCount, 'Drums', 'midi'), presetById('kit-909')!);
    const withDrums = { ...project, tracks: [...project.tracks, drums] };
    const kick: Sample = { id: 'k', name: 'Kick Loop 155.wav', category: 'kick', bpm: 155, addedAt: 1 };
    const top: Sample = { id: 't', name: 'Top Loop 155.wav', category: 'top', bpm: 155, addedAt: 1, duration: 3.2 };
    const run = (seed: number) => arrange(withDrums, [kick, top], { seed, addMissingTracks: false, sections, styles: { drums: 'kit-schranz', lead: 'schranz' } });
    const r = run(4);
    const drop = r.sections.find((s) => s.id === 'drop')!;
    expect(drop.start).toBe(16);
    expect(drop.bars).toBe(32);
    const drumTrack = r.project.tracks.find((t) => t.name === 'Drums')!;
    const first = drumTrack.clips.find((c) => c.start === drop.start)!;
    const second = drumTrack.clips.find((c) => c.start === drop.start + 16)!;
    expect([first.length, second.length]).toEqual([16, 16]);
    const claps = (c: { notes?: { pitch: number }[] }) => c.notes!.filter((n) => n.pitch === 39).length;
    expect(claps(second)).toBeGreaterThan(claps(first));
    const tops = r.project.tracks.find((t) => roleOf(t) === 'topLoop')!;
    const covers = (bar: number) => tops.clips.some((c) => c.start <= bar && c.start + c.length > bar + 1e-6);
    expect(covers(drop.start)).toBe(true);
    expect(covers(drop.start + 16)).toBe(false);
    const hole = (seed: number) => {
      const out = run(seed);
      const at = out.sections.find((s) => s.id === 'drop')!.start - 1;
      const kickTrack = out.project.tracks.find((t) => roleOf(t) === 'kickLoop')!;
      return kickTrack.clips.some((c) => c.start <= at && c.start + c.length > at + 1e-6);
    };
    expect(hole(4)).toBe(false);
    expect(hole(99)).toBe(false);
  });
});

describe('Schranz genre', () => {
  it('builds with the Schranz riff and drums, and the AI plan may name them', () => {
    expect(GENRES.schranz.lead).toBe('schranz');
    expect(GENRES.schranz.drums).toBe('kit-schranz');
    const plan = parsePlan({ scope: 'full', sections: [{ type: 'intro', bars: 16 }, { type: 'drop', bars: 32 }], styles: { lead: 'schranz', drums: 'kit-baile' } });
    expect(plan?.styles?.lead).toBe('schranz');
    expect(plan?.styles?.drums).toBe('kit-baile');
  });
});
