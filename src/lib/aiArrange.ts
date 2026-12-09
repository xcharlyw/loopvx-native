import { ARRANGE_ENDPOINT } from '../config';
import type { Project, Sample } from '../types';
import { candidates, ownMaterial, roleOf } from './arranger';
import { keepNamedSamples, keyFromPrompt, parsePlan, withPromptKey, withUserWords, type ArrangePlan } from './arrangePlan';
import { buildTempo } from './genre';
import { getSession } from './supabase';
import { barsForMinutes, type BuildRecipe } from './trackBuild';
import { loadVocalSource } from './trackBuildRun';
import { lyricParts, lyricPlan, type VocalSource } from './vocalArrange';
import type { RefAnalysis } from './refRun';
import { refStructureText } from './refTunes';
import { serverErrorText } from './driveError';
import { profileText } from './styleProfile';
import { activeProfile } from './styleRun';

/**
 * Asks Gemini (through api/arrange) for a plan that fits the text; the answer is checked by `parsePlan`. With `build` ("Track bauen")
 * the model plans a new tune around the user's choices, which also win over whatever the model answers.
 */
export async function requestPlan(prompt: string, project: Project, samples: Sample[], build?: Omit<BuildRecipe, 'sound' | 'vocalPrompt' | 'lyrics'>, references: RefAnalysis[] = [], signal?: AbortSignal): Promise<ArrangePlan> {
  const session = await getSession();
  if (!session) throw new Error('Bitte zuerst anmelden (Projekte → Mit Google anmelden).');
  // The model picks effect sounds by name, so it sees the sample names (effect-like ones first, at most 120).
  const FX_LIKE = /fx|impact|hit|crash|riser|rise|sweep|uplift|downlift|boom|slam|noise|cymbal|reverse|transition|swell|texture|atmos/i;
  const names = samples.map((x) => ({ name: x.name.replace(/\.[a-z0-9]{2,5}$/i, ''), category: x.category, bpm: x.bpm }));
  // Names with the user's own words first (so "impact" shows the impact samples), then effect-like ones, then the rest.
  const words = prompt.toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 4);
  const said = (x: { name: string }) => words.some((w) => x.name.toLowerCase().includes(w));
  const sampleList = [...names.filter(said), ...names.filter((x) => !said(x) && FX_LIKE.test(x.name)), ...names.filter((x) => !said(x) && !FX_LIKE.test(x.name))].slice(0, 120);
  const library = Object.fromEntries((['kick', 'top', 'synth', 'vocal'] as const).map((c) => [c, candidates(samples, c, project).length]));
  // "Track bauen" always builds at one tempo from 150 to 160 BPM (the user's choice, else the project's, brought into the range).
  const tempo = build ? buildTempo(build.bpm, project.bpm) : undefined;
  // The learned style of the user's favourite tunes ("Stil lernen"), when he lets the AI use it.
  const learned = await activeProfile().then((p) => (p ? profileText(p) : '')).catch(() => '');
  // The user's song text (current lyrics, else the newest saved one): the planner hears how many parts it has to make room for.
  const sung = await loadVocalSource().catch(() => ({}) as VocalSource);
  const lyrics = lyricPlan(lyricParts(sung.text ?? ''));
  const res = await fetch(ARRANGE_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    signal,
    body: JSON.stringify({ prompt, bpm: tempo ?? project.bpm, key: project.key, ...(lyrics ? { lyrics } : {}), tracks: project.tracks.map((t) => {
      // What is on the track: the arranger repeats the user's own loop / notes, so the model plans around them.
      const own = ownMaterial(t);
      const material = !own ? 'empty' : own.notes ? 'own MIDI pattern' : `own loop "${samples.find((x) => x.id === own.sampleId)?.name.replace(/\.[a-z0-9]{2,5}$/i, '') ?? 'sample'}"`;
      return { name: t.name, role: roleOf(t) ?? 'other', material };
    }), library, samples: sampleList, ...(learned ? { style: learned } : {}), ...(build ? { build: { ...build, bars: barsForMinutes(build.minutes, tempo ?? project.bpm) } } : {}), ...(references.length ? { references: references.map((r) => ({ name: r.name, bpm: r.bpm, bars: r.bars, structure: refStructureText(r.sections, 'en', r.source === 'stems') })) } : {}) }),
  });
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text().catch(() => ''), 'KI-Planung fehlgeschlagen'));
  const answer = (await res.json()) as { plan?: unknown; model?: string };
  // "Track bauen" always builds, even when the model chose another scope: its structure and styles are used, the choices are the user's.
  const raw = build && answer.plan && typeof answer.plan === 'object' ? { ...(answer.plan as Record<string, unknown>), scope: 'track' } : answer.plan;
  const parsed = parsePlan(raw);
  if (!parsed) throw new Error('Die KI hat keinen brauchbaren Plan geliefert, bitte nochmal versuchen.');
  // Tempo and key change only when the text asks for them: a model likes to "suggest" a key, and that put the generated parts out of the
  // key of the user's own loops (they decide the key, `prepareArrange`).
  const asked = { key: !!keyFromPrompt(prompt) || /\b(tonart|key)\b/i.test(prompt), bpm: /\b(bpm|tempo)\b|\d\s*bpm\b/i.test(prompt) };
  // The tempo the user chose in "Track bauen" (150..160) wins over everything else.
  const kept = { ...parsed, key: asked.key ? parsed.key : undefined, bpm: tempo ?? (asked.bpm ? parsed.bpm : undefined) };
  const plan = build && kept.build ? { ...kept, build: { ...kept.build, ...build } } : kept;
  return { ...plan, fx: withPromptKey(withUserWords(keepNamedSamples(plan.fx, prompt), prompt, samples), prompt), ...(typeof answer.model === 'string' ? { model: answer.model } : {}) };
}
