import { createProject, createTrack } from './project';
import type { Clip, Sample } from '../types';
import { VOCAL, chopsSet } from './vocalCopy';
import { cleanVocalBar } from './vocalBar';
import { AI_VOCALS_FOLDER, planVocalTake, projectUsesSample, samplesUndoRestores, spokenClip, takeAt } from './vocalTake';

const clip = (id: string, sampleId: string, start: number, length = 8): Clip => ({ id, sampleId, start, length, offset: 0 });

const sample = (id: string, folder: string | undefined = AI_VOCALS_FOLDER): Sample => ({
  id,
  name: `${id}.mp3`,
  category: 'vocal',
  folder,
  addedAt: 1,
});

describe('vocal copy', () => {
  it('uses Rückgängig, Erzeugen and Stimme, and the brand word AI', () => {
    expect(VOCAL.undo).toBe('Rückgängig');
    expect(VOCAL.generate).toBe('Erzeugen');
    expect(VOCAL.generating).toBe('Erzeugt …');
    expect(VOCAL.voice).toBe('Stimme');
    expect(VOCAL.title.startsWith('AI')).toBe(true);
    expect(VOCAL.title.includes('KI')).toBe(false);
    expect(VOCAL.voiceAi.includes('KI')).toBe(false);
    expect(chopsSet(4)).toBe('4 Chops gesetzt (Rückgängig).');
  });
});

describe('planVocalTake', () => {
  const project = createProject('Test');
  const vocal = project.tracks.find((t) => t.category === 'vocal')!;

  it('replaces the AI vocal on the same track and bar in one project', () => {
    const old = clip('old', 'vocal:old', 4);
    const withTake = { ...project, tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [old] } : t)) };
    const next = clip('new', 'vocal:new', 4, 8);
    const plan = planVocalTake(withTake, [sample('vocal:old'), sample('vocal:new')], vocal.id, next);
    const clips = plan.project.tracks.find((t) => t.id === vocal.id)!.clips;
    expect(plan.replacedClipId).toBe('old');
    expect(clips.map((c) => c.id)).toEqual(['new']);
    expect(plan.dropSampleId).toBe('vocal:old');
    expect(projectUsesSample(plan.project, 'vocal:old')).toBe(false);
  });

  it('keeps the sample when another clip, a slot or another folder still has it', () => {
    const old = clip('old', 'vocal:old', 4);
    const kept = clip('kept', 'vocal:old', 20);
    const withBoth = { ...project, tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [old, kept] } : t)) };
    const plan = planVocalTake(withBoth, [sample('vocal:old')], vocal.id, clip('new', 'vocal:new', 4));
    expect(plan.dropSampleId).toBeNull();
    expect(plan.project.tracks.find((t) => t.id === vocal.id)!.clips.map((c) => c.id)).toEqual(['kept', 'new']);

    const slotted = {
      ...project,
      tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [old], slots: [{ sampleId: 'vocal:old' }, ...t.slots.slice(1)] } : t)),
    };
    expect(planVocalTake(slotted, [sample('vocal:old')], vocal.id, clip('new', 'vocal:new', 4)).dropSampleId).toBeNull();

    const moved = planVocalTake(
      { ...project, tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [old] } : t)) },
      [sample('vocal:old', 'Hooks')],
      vocal.id,
      clip('new', 'vocal:new', 4),
    );
    expect(moved.replacedClipId).toBe('old');
    expect(moved.dropSampleId).toBeNull();
  });

  it('keeps a sample another project still plays', () => {
    const old = clip('old', 'vocal:old', 0);
    const withTake = { ...project, tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [old] } : t)) };
    const plan = planVocalTake(withTake, [sample('vocal:old')], vocal.id, clip('new', 'vocal:new', 0), new Set(['vocal:old']));
    expect(plan.dropSampleId).toBeNull();
  });

  it('does not replace a different bar, a different track or a sample that is not an AI vocal', () => {
    const own = clip('own', 'local:loop', 4);
    const elsewhere = clip('else', 'vocal:else', 12);
    const withClips = { ...project, tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [own, elsewhere] } : t)) };
    const plan = planVocalTake(withClips, [sample('vocal:else'), sample('local:loop', 'Loops')], vocal.id, clip('new', 'vocal:new', 4));
    const ids = plan.project.tracks.find((t) => t.id === vocal.id)!.clips.map((c) => c.id);
    expect(plan.replacedClipId).toBeNull();
    expect(plan.dropSampleId).toBeNull();
    expect(ids).toEqual(['own', 'else', 'new']);

    const other = createTrack('other', project.sceneCount, 'Extra');
    const two = { ...withClips, tracks: [...withClips.tracks, { ...other, clips: [clip('there', 'vocal:there', 4)] }] };
    const onVocal = planVocalTake(two, [sample('vocal:there')], vocal.id, clip('new', 'vocal:new', 4));
    expect(onVocal.replacedClipId).toBeNull();
    expect(takeAt(two, [sample('vocal:there')], other.id, 4)?.id).toBe('there');
  });

  it('treats a fractional start on the same bar as the same take', () => {
    const old = clip('old', 'vocal:old', 4.5);
    const withTake = { ...project, tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [old] } : t)) };
    const plan = planVocalTake(withTake, [sample('vocal:old')], vocal.id, clip('new', 'vocal:new', 4));
    expect(plan.replacedClipId).toBe('old');
  });

  it('finds a spoken take by the missing tempo, and a sung one by its bpm', () => {
    const old = clip('old', 'vocal:old', 2);
    const withTake = { ...project, tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [old] } : t)) };
    expect(spokenClip(withTake, [sample('vocal:old')], vocal.id, 2)).toEqual({ sampleId: 'vocal:old', clipId: 'old' });
    expect(spokenClip(withTake, [{ ...sample('vocal:old'), bpm: 155 }], vocal.id, 2)).toBeNull();
  });
});

describe('samplesUndoRestores', () => {
  it('brings back a dropped sample the undone project still plays', () => {
    const project = createProject('Test');
    const vocal = project.tracks.find((t) => t.category === 'vocal')!;
    const kept = sample('vocal:old');
    const restored = {
      ...project,
      tracks: project.tracks.map((t) => (t.id === vocal.id ? { ...t, clips: [clip('old', 'vocal:old', 0)] } : t)),
    };
    const back = samplesUndoRestores([kept, sample('vocal:new')], [sample('vocal:new')], restored);
    expect(back.map((s) => s.id)).toEqual(['vocal:old']);
    expect(samplesUndoRestores([kept], [kept], restored)).toEqual([]);
  });
});

describe('cleanVocalBar', () => {
  it('keeps the prompt, the lyrics and the chips, and falls back to Deutsch when the language is missing', () => {
    expect(cleanVocalBar(null)).toBeNull();
    expect(
      cleanVocalBar({
        prompt: 'dunkle Stimme',
        lyrics: 'Nacht\nfür Nacht',
        bars: 16,
        vocalsOnly: false,
        gender: 'female',
        style: 'rap',
        language: 'en',
        genre: 'hard-techno',
      }),
    ).toMatchObject({ prompt: 'dunkle Stimme', lyrics: 'Nacht\nfür Nacht', bars: 16, vocalsOnly: false, language: 'en', style: 'rap', genre: 'hard-techno' });
    expect(cleanVocalBar({ prompt: '', lyrics: 'x', language: null, style: null })?.language).toBeNull();
    expect(cleanVocalBar({ lyrics: 'x' })?.language).toBe('de');
    expect(cleanVocalBar({ lyrics: 'x', bars: 3 })?.bars).toBe(8);
  });
});
