import { createDevice, deviceParams } from '../audio/devices';
import { engine } from '../audio/engine';
import { sampleLengthBars } from '../audio/timing';
import { lufsOf, peakDbOf } from '../audio/lufs';
import type { Device, Project, Sample } from '../types';
import { setCursor } from './actions';
import { arrange, ownMaterial, type ArrangeReplay, type ArrangeResult, type ArrangeStyles, type FxHit, type Section } from './arranger';
import { FEATURES } from './features';
import { buildTempo, genreOf } from './genre';
import { planSections, type PlanSection, type ArrangePlan } from './arrangePlan';
import { prepareArrange } from './arrangePrep';
import { startProgress } from './exportProgressRun';
import { trackKind, uid } from './project';
import type { RefAnalysis } from './refRun';
import { isMaterial, kitKey, type Kit } from './kit';
import { prepareKit } from './kitRun';
import { referenceTrack, withReferenceTracks, withoutReferences } from './refTunes';
import { seededRandom } from './patterns';
import { discardLastHistory, getState, recordHistory, setState, updateProject, upsertSample } from './store';
import {
  DEFAULT_RECIPE,
  LOUDNESS_LUFS,
  MIX_LEVEL,
  autoFaders,
  barsForMinutes,
  buildSkeleton,
  busiestWindow,
  findLimiterGain,
  fitSections,
  leadStyleFor,
  levelClass,
  masterChain,
  masterLimiter,
  nextLimiterGain,
  pickSnareShot,
  pickTransition,
  scaleSections,
  TRANSITIONS,
  trackWindow,
  transitionHits,
  type TransitionKind,
  withMasterChain,
  withMixRules,
  type BuildRecipe,
  type LoudnessTarget,
  type Measured,
  type Skeleton,
  pickSynthShot,
} from './trackBuild';
import { snareRolls, type SnareRoll } from './snareRoll';
import { throwIfCancelled } from './arrangeRun';
import { db } from '../storage/db';
import type { SongText } from './songTexts';
import { isVocalLanguage, limitSpeakText, lyricParts, sliceTake, stretchBpm, sungRequestBars, vocalFields, vocalPlacements, type VocalSource } from './vocalArrange';
import { generateVocal } from './vocals';

// "Track bauen", the part that needs the engine: build the skeleton and the arrangement, an AI vocal on request, then
// the mix and the master by measuring offline renders. `runBuildFlow` records one undo step for the whole run; "Mix & Master"
// alone is its own step. The rules are in trackBuild.ts.

export interface BuildOutcome {
  result: ArrangeResult;
  skeleton: Skeleton;
  sections: Section[];
  bars: number;
  recipe: BuildRecipe;
  /** Where the project key came from when the builder changed it (German, for the toast). */
  keyNote: string;
  /** The reference tunes it was built from. */
  refs: RefAnalysis[];
  /** Enough to lay the same sounds out again when the section list changes. */
  replay: ArrangeReplay;
}

/**
 * The lyrics the user already has: the text open in AI Vocals, else the newest saved song text, and its language.
 * A voice is not included. Track bauen sings unless the builder was explicitly given one. Never throws.
 */
export async function loadVocalSource(): Promise<VocalSource> {
  const draft = getState().vocalDraft;
  if (draft?.lyrics?.trim()) return { text: draft.lyrics.trim(), ...(draft.language ? { language: draft.language } : {}) };
  const saved = (await db.getKv<SongText[]>('songTexts').catch(() => undefined)) ?? [];
  const newest = [...saved].filter((t) => t.text?.trim()).sort((a, b) => b.addedAt - a.addedAt)[0];
  if (!newest) return {};
  const language = isVocalLanguage(newest.language) ? newest.language : undefined;
  return { text: newest.text.trim(), ...(language ? { language } : {}) };
}

export { relayout } from './trackBuild';

/** The bass style a recipe plays: "rumble" for kick + rumble, else what the plan chose (offbeat when it chose rumble or nothing). */
export function bassStyle(recipe: BuildRecipe, styles: ArrangeStyles): NonNullable<ArrangeStyles['bass']> {
  if (recipe.low === 'rumble') return 'rumble';
  return styles.bass && styles.bass !== 'rumble' ? styles.bass : 'offbeat';
}

/**
 * Impact on every drop, uplifter and snare build into it (Karl's sets), from the library's material by name (impacts may be filed as
 * vocals). The samples' lengths are measured so the risers end exactly on the drop. Used by "Track bauen" and by "Ausführen".
 */
export async function transitionFx(sections: Section[], material: Sample[], bpm: number, seed: number, skip: FxHit['kind'][] = []): Promise<{ hits: FxHit[]; picked: Sample[]; rolls: SnareRoll[]; picks: Partial<Record<TransitionKind, { name: string; bars: number }>>; snareShot?: { id: string; bars: number } }> {
  const rand = seededRandom(seed + 3);
  const picks: Partial<Record<TransitionKind, { name: string; bars: number }>> = {};
  const picked: Sample[] = [];
  for (const kind of Object.keys(TRANSITIONS) as TransitionKind[]) {
    if (skip.includes(TRANSITIONS[kind].kind)) continue;
    const s = pickTransition(material, kind, rand);
    if (!s) continue;
    let seconds = s.duration;
    if (!seconds) seconds = await engine.loadBuffer(s.id).then((b) => b.duration).catch(() => undefined);
    if (!seconds) continue; // no audio on this device
    picks[kind] = { name: s.name, bars: sampleLengthBars(seconds, bpm, s.bpm) };
    picked.push(s);
  }
  // No ready-made snare build in the library: build it from a snare sample, 1/2 notes speeding up to 1/16 into every drop (snareRoll.ts).
  let rolls: SnareRoll[] = [];
  if (!picks.snare && !skip.includes(TRANSITIONS.snare.kind)) {
    const shot = pickSnareShot(material, bpm, rand);
    const seconds = shot ? (shot.duration ?? (await engine.loadBuffer(shot.id).then((b) => b.duration).catch(() => undefined))) : undefined;
    if (shot && seconds) {
      rolls = snareRolls(sections, { id: shot.id, bars: sampleLengthBars(seconds, bpm, shot.bpm) });
      if (rolls.length) picked.push(shot);
    }
  }
  const snareShot = !picks.snare && rolls[0] ? { id: rolls[0].sampleId, bars: rolls[0].hitBars ?? 0.25 } : undefined;
  return { hits: transitionHits(sections, picks), picked, rolls, picks, snareShot };
}

/**
 * Builds the tune of `plan` on the open project and puts it in place (one undo step). The AI vocal and the mix come after. With
 * reference tunes the structure keeps their proportions (`follow` = take one reference's sections as they are, else the plan's,
 * which Gemini made from the references), and the references sit muted on top of the project.
 */
export async function buildTune(plan: ArrangePlan, pool: Sample[], refs: RefAnalysis[] = [], follow: number | null = null, template?: PlanSection[], opts?: { record?: boolean }): Promise<BuildOutcome> {
  const recipe = plan.build ?? DEFAULT_RECIPE;
  const profile = genreOf(recipe.genre);
  const current = getState().project;
  // A tune is built at 150..160 BPM, never at another tempo: the chosen one, else the plan's, else the project's, brought into the range.
  const bpm = buildTempo(recipe.bpm, plan.bpm, current.bpm);
  const seed = Math.floor(Math.random() * 2 ** 31);
  // Library vocals only when they were asked for: an AI vocal is made afterwards, "none" means none.
  // Only real pack material (no stems, renders, takes or generated voices: kit.ts).
  const material = pool.filter(isMaterial);
  const usable = recipe.vocal === 'library' ? material : material.filter((s) => s.category !== 'vocal');
  // The genre's melody and drum style where the plan names none (a screech or stab sound keeps its own style).
  const sound = recipe.sound ?? profile.sound;
  const soundLead = leadStyleFor(recipe.synth === 'synth' ? sound : undefined);
  const styles: ArrangeStyles = { ...plan.styles, bass: bassStyle(recipe, plan.styles), lead: plan.styles.lead ?? (soundLead !== 'hook' ? soundLead : profile.lead), drums: plan.styles.drums ?? profile.drums };
  const base: Project = { ...current, bpm, ...(plan.key && plan.key !== current.key ? { key: plan.key, scale: undefined } : {}) };
  let skeleton = buildSkeleton(base, usable, recipe, { seed, bass: styles.bass });
  // Lengths of the one-shots (they are placed hit by hit) and, without a key from the plan, the key of the user's own synth loop.
  let prep = await prepareArrange(skeleton.project, usable, !plan.key);
  let keyNote = '';
  let source = skeleton.project;
  const keyFromLoops = () => {
    source = skeleton.project;
    keyNote = '';
    if (!plan.key && prep.key && prep.key !== base.key) {
      source = { ...source, key: prep.key, scale: undefined };
      keyNote = ` Tonart ${prep.key} ${prep.keyFrom === 'name' ? 'aus dem Namen deines Synth-Loops' : 'aus deinem Synth-Loop erkannt'}.`;
    }
  };
  keyFromLoops();
  // The top loop and the vocal come from one kit; without a key from the text or the user's loops, the kit's synth loop sets it
  // (the generated rumble and melody then play in it, and the vocal fits it).
  const kitRes = await prepareKit(prep.samples, { bpm, key: plan.key ?? prep.key, seed, style: profile.words, techno: profile.techno });
  // The kick track is an empty audio track the kit's finished kick fills (without it the arranger, which takes only kit samples
  // when it has a kit, left the kick empty). With a synth loop as the melody, the kit's synth loop plays it (the melody track is audio then).
  let synthTrack = skeleton.project.tracks.find((t) => t.id === skeleton.slots.synth);
  let loopMelody = !!synthTrack && trackKind(synthTrack) === 'audio';
  // A synth loop was wanted but every candidate failed the kit's checks (empty bars, wrong key): the built-in synth plays the melody
  // instead of leaving the melody track empty.
  if (loopMelody && !kitRes.kit.synth && !ownMaterial(synthTrack!)) {
    // A synth one-shot of the user's packs (a rendered sound) before the browser synth. No oscillator while synths are hidden.
    const shot = pickSynthShot(usable, bpm);
    const fallback = shot ? 'sampler' : FEATURES.synths ? 'synth' : undefined;
    if (fallback) {
      skeleton = buildSkeleton(base, usable, { ...recipe, synth: fallback }, { seed, bass: styles.bass });
      skeleton.notes.push(shot ? 'Kein brauchbarer Synth-Loop in der Library: die Melodie spielt ein Sampler mit deinem One-Shot.' : 'Kein brauchbarer Synth-Loop in der Library: die Melodie spielt ein Synth.');
      prep = await prepareArrange(skeleton.project, usable, !plan.key);
      keyFromLoops();
      synthTrack = skeleton.project.tracks.find((t) => t.id === skeleton.slots.synth);
      loopMelody = false;
    } else skeleton.notes.push('Kein brauchbarer Synth-Loop in der Library: die Melodie bleibt leer.');
  }
  const kit: Kit = { ...(kitRes.kit.kick ? { kick: kitRes.kit.kick } : {}), ...(kitRes.kit.top ? { top: kitRes.kit.top } : {}), ...(kitRes.kit.vocal ? { vocal: kitRes.kit.vocal } : {}), ...(loopMelody && kitRes.kit.synth ? { synth: kitRes.kit.synth } : {}) };
  const kitK = !plan.key && !prep.key ? kitKey(kitRes.kit, source) : undefined;
  if (kitK) {
    source = { ...source, key: kitK, scale: undefined };
    keyNote = ` Tonart ${kitK} passend zu den Loops aus deiner Library.`;
  }
  const bars = barsForMinutes(recipe.minutes, bpm);
  // An Ableton template (the LOOPVX Bridge's Aufbau-Vorlagen) wins over the references and the plan: its shape, scaled to the length.
  const shape = template?.length ? template : follow !== null && refs[follow] ? refs[follow].sections : plan.sections;
  const sections = planSections({ sections: refs.length || template?.length ? scaleSections(shape, bars) : fitSections(shape, bars) });
  // Transitions like in Karl's sets: impact on the drop, uplifter and snare build into it (from the whole library: impacts were imported as vocals).
  const { hits, picked, rolls, picks, snareShot } = await transitionFx(sections, material, bpm, seed);
  const fx = [...plan.fx, ...hits];
  const arrangeSamples = [...kitRes.samples, ...picked.filter((s) => !kitRes.samples.some((x) => x.id === s.id))];
  throwIfCancelled();
  // The user's song text (or the model's hook lines, when they have none) decides where the vocal plays.
  const sung = await loadVocalSource().catch(() => ({} as VocalSource));
  const parts = lyricParts(sung.text || recipe.lyrics || '');
  const arranged = arrange(source, arrangeSamples, { seed, addMissingTracks: plan.addRoles.includes('pad'), addRoles: ['pad'], sections, styles, fx, kit, rolls, ...(parts.length ? { lyricParts: parts } : {}) });
  // Transition tracks belong to this build: building again replaces them.
  const fxTracks = new Set(Object.values(TRANSITIONS).map((t) => t.track));
  const result = { ...arranged, project: { ...arranged.project, tracks: arranged.project.tracks.map((t) => (fxTracks.has(t.name) && trackKind(t) === 'audio' && !t.built ? { ...t, built: 'fx' as const } : t)) } };
  const vocalId = skeleton.slots.vocal;
  // The vocal track waits for its AI vocal: not a missing library sample.
  const missing = recipe.vocal === 'library' ? result.missingSamples : result.missingSamples.filter((name) => name !== result.project.tracks.find((t) => t.id === vocalId)?.name);
  const mixed = withMixRules(result.project, skeleton.slots);
  const refTracks = refs.flatMap((r) => {
    const sample = getState().samples.find((x) => x.id === r.sampleId);
    return sample ? [referenceTrack(sample, r, mixed.sceneCount)] : [];
  });
  const mastered = withMasterChain(mixed, recipe.loudness);
  const project = refTracks.length ? withReferenceTracks(mastered, refTracks) : mastered;
  updateProject(() => project, { record: opts?.record !== false });
  setCursor(0);
  const replay: ArrangeReplay = {
    source,
    samples: arrangeSamples,
    seed,
    styles,
    kit,
    fx: plan.fx,
    transitions: picks,
    ...(snareShot ? { snareShot } : {}),
    laid: sections,
    vocalTrackId: skeleton.slots.vocal,
    addMissingTracks: plan.addRoles.includes('pad'),
    addRoles: ['pad'],
    ...(parts.length ? { lyricParts: parts } : {}),
    keepMix: true,
  };
  return { result: { ...result, project, missingSamples: missing }, skeleton, sections, bars, recipe, keyNote, refs, replay };
}

export interface VocalMake {
  name: string;
  warnings: string[];
}

/**
 * An AI vocal on the tune's vocal track. Costs credits: the caller asks first.
 * Without a voice the music model sings one take, and each lyric part gets its own slice of that take.
 * With a voice chosen in the builder, each part is spoken on its own, cut to the length limit, and stretched to the section.
 */
export async function addAiVocal(outcome: BuildOutcome, opts?: { record?: boolean; voice?: { id: string; name: string } | null }): Promise<VocalMake> {
  const { recipe, sections, skeleton } = outcome;
  const trackId = skeleton.slots.vocal;
  if (!trackId) return { name: '', warnings: [] };
  throwIfCancelled();
  const source = await loadVocalSource();
  const text = source.text?.trim() || recipe.lyrics || '';
  const parts = lyricParts(text);
  const places = vocalPlacements(sections, parts.length ? parts : text ? [{ lines: 4 }] : []);
  const fallback = sections.find((s) => s.id === 'break') ?? sections.find((s) => s.id === 'drop');
  const targets = places.length ? places : fallback ? [{ index: -1, start: fallback.start, bars: Math.max(4, Math.min(16, fallback.bars)) }] : [];
  if (!targets.length) return { name: '', warnings: [] };
  setState({ selectedTrackId: trackId });
  const warnings: string[] = [];
  const voice = opts?.voice ?? null;
  if (voice) {
    let name = '';
    for (const [i, place] of targets.entries()) {
      throwIfCancelled();
      const raw = parts[i]?.text || (i === 0 ? text : '');
      if (!raw.trim()) continue;
      const limited = limitSpeakText(raw);
      if (limited.warning && !warnings.includes(limited.warning)) warnings.push(limited.warning);
      setCursor(place.start);
      const made = await generateVocal(vocalFields(recipe, { text: limited.text, language: source.language }, place.bars, { voiceId: voice.id, voiceName: voice.name }));
      if (opts?.record === false) discardLastHistory();
      name = made.sample.name;
      const buffer = await engine.loadBuffer(made.sample.id);
      const bpm = stretchBpm(buffer.duration, place.bars);
      const stored = getState().samples.find((s) => s.id === made.sample.id) ?? made.sample;
      await upsertSample({ ...stored, bpm, warp: 'stretch' });
      updateProject((p) => ({
        ...p,
        tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.sampleId === made.sample.id ? { ...c, start: place.start, length: place.bars, offset: 0, pitch: 0 } : c)) })),
      }), { record: false });
    }
    setCursor(0);
    return { name, warnings };
  }
  setCursor(targets[0].start);
  const made = await generateVocal(vocalFields(recipe, { text, language: source.language }, sungRequestBars(targets)));
  // generateVocal records its own undo step. Inside a build that step is dropped, so the whole run stays one undo.
  if (opts?.record === false) discardLastHistory();
  updateProject((p) => ({
    ...p,
    tracks: p.tracks.map((t) => {
      if (t.id !== trackId) return t;
      const proto = t.clips.find((c) => c.sampleId === made.sample.id);
      if (!proto) return t;
      const slices = sliceTake(proto.length, targets);
      const rest = t.clips.filter((c) => c.sampleId !== made.sample.id);
      return { ...t, clips: [...rest, ...slices.map((s, i) => ({ ...proto, id: i === 0 ? proto.id : uid(), start: s.start, offset: s.offset, length: s.length }))] };
    }),
  }), { record: false });
  setCursor(0);
  return { name: made.sample.name, warnings };
}

export interface MixReport {
  /** New fader levels (dB) per track name. */
  faders: { name: string; db: number }[];
  /** Loudness and peak of the master in the busiest bars, and the limiter gain that got it there. */
  lufs: number;
  peakDb: number;
  limiterGain: number;
  target: number;
}

/** Headroom of the pre-limiter render (dB). */
const PAD_DB = 12;
const channelsOf = (b: { numberOfChannels: number; getChannelData: (c: number) => Float32Array }) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
const dbOf = (v: number) => Math.round(20 * Math.log10(Math.max(v, 1e-4)) * 10) / 10;

/**
 * Mix and master by measuring: every track that plays is rendered alone in its busiest bars, its loudness (LUFS) sets its fader
 * against the kick (MIX_LEVEL); then the mix is rendered once in front of the master limiter (added with the builder's chain when the
 * master has none) and the limiter gain that meets the loudness target is computed on it. One undo step; null when nothing plays.
 */
export async function mixAndMaster(target: LoudnessTarget, slots: Skeleton['slots'] = {}, opts?: { record?: boolean }): Promise<MixReport | null> {
  const start = getState().project;
  const tracks = start.tracks.filter((t) => trackKind(t) !== 'group' && !t.reference && !t.muted && t.volume > 0 && t.clips.some((c) => !c.muted));
  if (!tracks.length) return null;
  const busiest = busiestWindow(withoutReferences(start));
  const bar = startProgress('Mix & Master', tracks.length + 4);
  try {
    const measured: Measured[] = [];
    for (const [i, t] of tracks.entries()) {
      throwIfCancelled();
      await bar.step(`Spur ${i + 1} von ${tracks.length} messen: ${t.name}`);
      const window = trackWindow(t, busiest);
      if (window) {
        // Alone, without its group: its own level, sends included.
        const buffer = await engine.render({ ...start, tracks: [{ ...t, solo: false, muted: false, groupId: undefined }], master: undefined }, window);
        const ch = channelsOf(buffer);
        measured.push({ id: t.id, volume: t.volume, lufs: lufsOf(ch, buffer.sampleRate), peakDb: peakDbOf(ch), level: MIX_LEVEL[levelClass(t, slots)] });
      }
      bar.advance(1);
    }
    const ref = slots.kick ?? tracks.find((t) => levelClass(t, slots) === 'kick')?.id;
    const faders = autoFaders(measured, ref);
    const withFaders = (p: Project): Project => ({ ...p, tracks: p.tracks.map((t) => (faders[t.id] !== undefined ? { ...t, volume: faders[t.id] } : t)) });

    // The master: its own limiter if it has one, else the builder's chain.
    // A reference switched on to compare must not count into the master's loudness.
    let mastered = withoutReferences(withFaders(start));
    if (!masterLimiter(mastered)) mastered = { ...mastered, master: { ...mastered.master, devices: [...(mastered.master?.devices ?? []).filter((d) => d.type !== 'meter'), ...masterChain(target)] } };
    const goal = LOUDNESS_LUFS[target];
    const limiter = masterLimiter(mastered)!;
    const ceiling = deviceParams(limiter).ceiling;
    let gain = deviceParams(limiter).gain;
    let lufs = -Infinity;
    let peakDb = -Infinity;
    const setGain = (p: Project, g: number): Project => ({ ...p, master: { ...p.master, devices: (p.master?.devices ?? []).map((d): Device => (d.id === limiter.id ? { ...d, on: true, params: { ...d.params, gain: g } } : d)) } });
    const chain = mastered.master?.devices ?? [];
    const at = chain.findIndex((d) => d.id === limiter.id);
    if (chain.slice(at + 1).every((d) => d.type === 'meter' || !d.on)) {
      // One render of the mix in front of the limiter (12 dB down, so the safety limiter never touches it), the limiter is computed.
      await bar.step(`Master auf ${goal} LUFS`);
      const pad = { ...createDevice('utility', uid()), params: { gain: -PAD_DB } };
      const buffer = await engine.render({ ...mastered, master: { ...mastered.master, devices: [...chain.slice(0, at), pad] } }, busiest);
      const up = Math.pow(10, PAD_DB / 20);
      const ch = channelsOf(buffer).map((c) => c.map((v) => v * up));
      ({ gain, lufs, peakDb } = findLimiterGain(ch, buffer.sampleRate, ceiling, goal));
      bar.advance(4);
    } else {
      // Devices after the limiter: measure the whole chain and move the gain until it fits.
      for (let round = 0; round < 4; round++) {
        await bar.step(`Master auf ${goal} LUFS (Durchgang ${round + 1})`);
        const buffer = await engine.render(setGain(mastered, gain), busiest);
        const ch = channelsOf(buffer);
        lufs = lufsOf(ch, buffer.sampleRate);
        peakDb = peakDbOf(ch);
        bar.advance(1);
        const next = nextLimiterGain(gain, lufs, goal);
        if (Math.abs(lufs - goal) < 0.5 || next === gain) break;
        gain = next;
      }
    }
    mastered = setGain(mastered, gain);
    // Onto the project as it is now (the renders took a while): only the faders and the master chain change.
    throwIfCancelled();
    updateProject((p) => ({ ...withFaders(p), master: mastered.master }), { record: opts?.record !== false });
    bar.finish(`Fertig: ${Number.isFinite(lufs) ? `${lufs.toFixed(1)} LUFS` : 'gemessen'}`);
    return {
      faders: start.tracks.filter((t) => faders[t.id] !== undefined).map((t) => ({ name: t.name, db: dbOf(faders[t.id]) })),
      lufs,
      peakDb,
      limiterGain: gain,
      target: goal,
    };
  } catch (e) {
    bar.fail();
    throw e;
  }
}
