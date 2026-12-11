import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { engine } from '../audio/engine';
import { C } from '../constants/theme';
import { requestPlan } from '../lib/aiArrange';
import { browserCostText, costText, stemEngine, stemModeFor } from '../lib/stemTexts';
import { localEnv } from '../lib/stemsBrowser';
import type { ArrangePlan } from '../lib/arrangePlan';
import { ownMaterial, roleOf } from '../lib/arranger';
import { trackKind } from '../lib/project';
import { fetchMissingFx, type FxSources } from '../lib/fxDrive';
import { discardLastHistory, errorText, getState, recordHistory, toast, useStore } from '../lib/store';
import { BUILD_GENRES, DEFAULT_GENRE, GENRES, TEMPO, buildTempo, type BuildGenre } from '../lib/genre';
import { FEATURES } from '../lib/features';
import { DEFAULT_RECIPE, LOUDNESS_LUFS, SLOT_LABEL, barsForMinutes, durationText, type BuildRecipe, type Slot } from '../lib/trackBuild';
import { beginArrangeRun, arrangeCancelled, finishArrangeRun, isArrangeCancelled, STEP_LABEL, throwIfCancelled, type ArrangeStep } from '../lib/arrangeRun';
import { addAiVocal, buildTune, loadVocalSource, mixAndMaster, type BuildOutcome, type MixReport } from '../lib/trackBuildRun';
import { lyricParts, type VocalSource } from '../lib/vocalArrange';
import { loadVoices, type Voice } from '../lib/voices';
import { readReference, type RefAnalysis } from '../lib/refRun';
import { withReferenceStyle } from '../lib/refStems';
import { refStructureText } from '../lib/refTunes';
import type { PlanSectionType } from '../lib/arrangePlan';
import { loadAbletonTemplates, templatePlanSections, type AbletonTemplate } from '../lib/abletonTemplates';
import { confirmDestructive } from './confirm';
import { Fader } from './Fader';
import { Btn, Chip, Section, Txt } from './kit';
import { SamplePicker } from './SamplePicker';

// "Track bauen" in the Arrangement panel: the user picks the skeleton (kick sample, synth or sampler, vocal, length,
// loudness), Gemini plans the structure, the styles, the synth sound and the vocal's text around it, and the app builds, mixes and
// masters the tune (trackBuild.ts / trackBuildRun.ts). "Mix & Master" alone works on any project.

type Picks = Pick<BuildRecipe, 'minutes' | 'low' | 'synth' | 'vocal' | 'loudness'> & { genre: BuildGenre; bpm: number };
// Kept while the app runs, like the sound sources. No tempo chosen yet = the project's tempo brought into 150..160.
let chosen: Omit<Picks, 'bpm'> & { bpm?: number } = { minutes: DEFAULT_RECIPE.minutes, low: DEFAULT_RECIPE.low, synth: FEATURES.synths ? DEFAULT_RECIPE.synth : DEFAULT_RECIPE.synth === 'synth' ? 'loop' : DEFAULT_RECIPE.synth, vocal: DEFAULT_RECIPE.vocal, loudness: DEFAULT_RECIPE.loudness, genre: DEFAULT_GENRE };
// The reference tunes and which one is followed exactly (null = Gemini blends them); kept while the app runs.
let chosenRefs: RefAnalysis[] = [];
let chosenFollow: number | null = null;
// Build with the synth sound and melody style the references' synth stems suggest (default on).
let chosenUseStyle = true;
const MAX_REFS = 3;
/** The Ableton template (SAMPLEVX Bridge) the tune follows, null = none; kept while the app runs. */
let chosenTemplate: AbletonTemplate | null = null;
/** A voice picked in this builder. Unset means the tune sings; the voice remembered by AI Vocals is not used. */
let chosenVoice: { id: string; name: string } | null = null;

/** The chosen references, for a free-text request in the panel ("bau mir einen Track …"). */
export const currentRefs = () => ({ refs: chosenRefs, follow: chosenFollow });

export interface BuildReport {
  plan: ArrangePlan;
  outcome?: BuildOutcome;
  vocal?: string;
  vocalError?: string;
  mix?: MixReport | null;
  mixError?: string;
  notes: string[];
}

/** Builds the tune of a 'track' plan: asks before replacing clips and before spending ElevenLabs credits, then builds, adds the vocal, mixes and masters. The whole run is one undo step. */
export async function runBuildFlow(planIn: ArrangePlan, sources: FxSources, refs: RefAnalysis[] = [], follow: number | null = null, template: AbletonTemplate | null = chosenTemplate, onStep?: (step: ArrangeStep) => void, voice?: { id: string; name: string } | null): Promise<BuildReport | null> {
  // The synth sound and the melody style of the reference (measured on its synth stem) take the place of the plan's own pick.
  const { plan, from } = withReferenceStyle(planIn, refs, follow, chosenUseStyle);
  const recipe = plan.build ?? DEFAULT_RECIPE;
  const { project } = getState();
  const tempo = buildTempo(plan.bpm, recipe.bpm, project.bpm);
  const bars = barsForMinutes(recipe.minutes, tempo);
  const parts = ['Kick (fertiges Kick-Sample)', 'Offbeat Hat', 'Top Loop', recipe.synth === 'sampler' ? 'Synth (Sampler)' : recipe.synth === 'loop' ? 'Synth-Loop' : 'Synth', ...(recipe.vocal !== 'none' ? ['Vocals'] : [])];
  if (project.tracks.some((t) => t.clips.length > 0)) {
    const ok = await confirmDestructive(
      'Neuen Track bauen?',
      `${plan.summary ? `${plan.summary}\n\n` : ''}Die App legt ${parts.join(', ')} an, verteilt alles über ${bars} Takte bei ${tempo} BPM (${durationText(bars, tempo)}), mischt und mastert. ${template ? `Der Aufbau folgt deiner Ableton-Vorlage „${template.name}“. ` : refs.length ? `Der Aufbau folgt ${follow !== null && refs[follow] ? `„${refs[follow].name}“` : `deinen ${refs.length} Referenzen`}, sie liegen stumm oben zum Vergleichen. ` : ''}Spuren aus einem früheren „Track bauen“ werden neu gebaut, deine eigenen Loops und Vocals bleiben und werden mitverteilt, die Master-Kette wird ersetzt. Mit „Rückgängig“ (↩) kommst du zurück.`,
      'Bauen',
    );
    if (!ok) return null;
  }
  // A vocal already on the vocal track (an earlier AI vocal, the user's own) is used again instead of paying for a new one.
  const hasVocal = getState().project.tracks.some((t) => roleOf(t) === 'vocal' && trackKind(t) === 'audio' && !!ownMaterial(t));
  const sung: VocalSource = recipe.vocal === 'ai' ? await loadVocalSource().catch(() => ({})) : {};
  const partCount = lyricParts(sung.text ?? recipe.lyrics ?? '').length;
  const spoken = !!voice && recipe.vocal === 'ai';
  const vocalAsk = spoken
    ? `„${voice.name}“ spricht ${Math.max(1, partCount)} ${partCount === 1 ? 'Teil' : 'Teile'}, jeder Teil kostet Credits. „Abbrechen“ baut den Track ohne AI-Vocal (die Vocal-Spur bleibt leer).`
    : 'Das Vocal singt den Text (ElevenLabs) und kostet Credits. „Abbrechen“ baut den Track ohne AI-Vocal (die Vocal-Spur bleibt leer).';
  const aiVocal = recipe.vocal === 'ai' && !hasVocal && (await confirmDestructive('AI-Vocal erzeugen?', vocalAsk, 'Erzeugen'));
  throwIfCancelled();
  if (engine.playing) engine.stop();
  const got = await fetchMissingFx(plan.fx, getState().project, sources, (name) => confirmDestructive(`„${name}“ von Splice laden?`, 'Der erste Download eines Sounds kostet einen Splice-Credit, danach ist er kostenlos.', 'Laden'));
  throwIfCancelled();
  const pool = sources.library ? getState().samples : got.pool;
  const report: BuildReport = { plan, notes: [...(from ? [`Synth und Melodie nach „${from.name}“: ${from.hint.label} (${from.hint.why}).`] : []), ...got.notes, ...(recipe.vocal === 'ai' && hasVocal ? ['Die Vocal-Spur hat schon ein Vocal: es wird wieder verwendet (für ein neues AI-Vocal die Clips der Vocal-Spur vorher löschen).'] : [])] };
  // One undo for the clips, the vocal and the mix together. Later steps record nothing of their own.
  recordHistory();
  let wrote = false;
  try {
    onStep?.('clips');
    report.outcome = await buildTune(plan, pool, refs, follow, template ? templatePlanSections(template) : undefined, { record: false });
    wrote = true;
    throwIfCancelled();
    if (aiVocal) {
      onStep?.('vocal');
      toast('AI-Vocal wird generiert, das kann bis zu einer Minute dauern …');
      try {
        const made = await addAiVocal(report.outcome, { record: false, voice });
        report.vocal = made.name;
        report.notes.push(...made.warnings);
      } catch (e) {
        if (isArrangeCancelled(e)) throw e;
        report.vocalError = errorText(e);
      }
      throwIfCancelled();
    }
    onStep?.('mix');
    try {
      report.mix = await mixAndMaster(recipe.loudness, report.outcome.skeleton.slots, { record: false });
    } catch (e) {
      if (isArrangeCancelled(e)) throw e;
      report.mixError = errorText(e);
    }
    return report;
  } catch (e) {
    if (!wrote) discardLastHistory();
    if (isArrangeCancelled(e)) return wrote ? report : null;
    throw e;
  }
}

/** What a build did, under the panel's buttons. */
export function BuildReportView({ report }: { report: BuildReport }) {
  const { outcome, mix } = report;
  const bpm = useStore((st) => st.project.bpm);
  if (!outcome) return null;
  const slots = Object.entries(outcome.skeleton.slots) as [Slot, string][];
  const names = slots.map(([slot, id]) => `${SLOT_LABEL[slot]}: ${outcome.result.project.tracks.find((t) => t.id === id)?.name ?? '?'}`);
  return (
    <>
      <Txt style={[s.note, { color: C.text }]}>{`${outcome.bars} Takte = ${durationText(outcome.bars, bpm)} · ${outcome.sections.map((x) => `${x.label} ${x.bars}`).join(' · ')}`}</Txt>
      <Txt style={s.note}>{`Spuren: ${names.join(' · ')}`}</Txt>
      {outcome.skeleton.notes.map((n) => (
        <Txt key={n} style={[s.note, { color: C.muted }]}>{n}</Txt>
      ))}
      {outcome.result.missingSamples.length > 0 && <Txt style={[s.note, { color: C.muted }]}>{`Ohne passende Library-Samples geblieben: ${outcome.result.missingSamples.join(', ')}.`}</Txt>}
      {outcome.result.pitched.length > 0 && <Txt style={s.note}>{`In die Tonart ${outcome.result.project.key} gepitcht: ${outcome.result.pitched.join(', ')}.`}</Txt>}
      {outcome.result.rolls.length > 0 && <Txt style={s.note}>{`Snare-Build aus „${outcome.result.rolls[0].sample}“ (1/2 → 1/4 → 1/8 → 1/16) bei Takt ${outcome.result.rolls.map((r) => r.bar).join(', ')}.`}</Txt>}
      {outcome.result.offKey.length > 0 && <Txt style={[s.note, { color: C.danger }]}>{`Passt nicht zur Tonart ${outcome.result.project.key}: ${outcome.result.offKey.join(', ')}. Das sind deine eigenen Loops, sie bleiben drin: tausch sie gegen einen Loop in passender Tonart oder lösch die Clips.`}</Txt>}
      {outcome.result.fx.length > 0 && <Txt style={s.note}>{`Übergänge: ${[...new Set(outcome.result.fx.map((f) => f.track))].map((t) => `${t} bei Takt ${outcome.result.fx.filter((f) => f.track === t).map((f) => f.bar).join(', ')}`).join(' · ')}`}</Txt>}
      {outcome.refs.length > 0 && <Txt style={s.note}>{`Referenzen: ${outcome.refs.map((r) => r.name).join(', ')} (stumm oben, zum Vergleichen einschalten).`}</Txt>}
      {report.vocal ? <Txt style={s.note}>{`✓ AI-Vocal „${report.vocal}“.`}</Txt> : null}
      {report.vocalError ? <Txt style={[s.note, { color: C.danger }]}>{`AI-Vocal fehlgeschlagen: ${report.vocalError}`}</Txt> : null}
      {mix ? (
        <>
          <Txt style={s.note}>{`Mix: ${mix.faders.map((f) => `${f.name} ${f.db > 0 ? '+' : ''}${f.db} dB`).join(' · ')}`}</Txt>
          <Txt style={s.note}>{`Master: ${mix.lufs.toFixed(1)} LUFS im lautesten Teil (Ziel ${mix.target}), Peak ${mix.peakDb.toFixed(1)} dBFS, Limiter +${mix.limiterGain} dB.`}</Txt>
        </>
      ) : null}
      {report.mixError ? <Txt style={[s.note, { color: C.danger }]}>{`Mix & Master fehlgeschlagen: ${report.mixError}`}</Txt> : null}
    </>
  );
}

/** The "Track bauen" form: skeleton choices, then Gemini plans and the app builds. */
export function TrackBuilder({ prompt, sources, busy, setBusy, onReport, onStep, step }: { prompt: string; sources: FxSources; busy: boolean; setBusy: (b: boolean) => void; onReport: (r: BuildReport) => void; onStep?: (step: ArrangeStep) => void; step?: ArrangeStep | null }) {
  const project = useStore((st) => st.project);
  const [picks, setPicks] = useState<Picks>(() => ({ ...chosen, bpm: buildTempo(chosen.bpm, getState().project.bpm) }));
  const set = (p: Partial<Picks>) => {
    const next: Picks = { ...picks, ...p, bpm: p.bpm ?? picks.bpm };
    chosen = next;
    setPicks(next);
  };
  const bars = barsForMinutes(picks.minutes, picks.bpm);
  const samples = useStore((st) => st.samples);
  const [refs, setRefsState] = useState<RefAnalysis[]>(chosenRefs);
  const [follow, setFollowState] = useState<number | null>(chosenFollow);
  const [picking, setPicking] = useState(false);
  const [readingText, setReadingText] = useState<string | null>(null);
  const reading = readingText !== null;
  const [useStyle, setUseStyleState] = useState(chosenUseStyle);
  const [templates, setTemplates] = useState<AbletonTemplate[] | null>(null);
  const [template, setTemplateState] = useState<AbletonTemplate | null>(chosenTemplate);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voice, setVoiceState] = useState(chosenVoice);
  const setVoice = (v: { id: string; name: string } | null) => {
    chosenVoice = v;
    setVoiceState(v);
  };
  useEffect(() => {
    void loadVoices().then(setVoices).catch(() => setVoices([]));
  }, []);
  const setTemplate = (t: AbletonTemplate | null) => {
    chosenTemplate = t;
    setTemplateState(t);
  };
  useEffect(() => {
    // The Bridge's templates (only there once a template was saved in Ableton with a plugin key); without a sign-in the block stays hidden.
    loadAbletonTemplates().then(setTemplates, () => setTemplates([]));
  }, []);
  const setRefs = (next: RefAnalysis[], f: number | null) => {
    chosenRefs = next;
    chosenFollow = f !== null && f < next.length ? f : null;
    setRefsState(next);
    setFollowState(chosenFollow);
  };
  const addRef = async (id: string) => {
    const sample = getState().samples.find((x) => x.id === id);
    if (!sample || refs.some((r) => r.sampleId === id)) return;
    setPicking(false);
    setReadingText('Liest den Aufbau …');
    try {
      const { analysis, note } = await readReference(sample, {
        askSeparate: async (tune) =>
          confirmDestructive(
            `„${tune}“ in Stems trennen?`,
            `Mit den Stems misst die App den Aufbau genau, auch wo Synth und Vocal spielen, und findet Synth und Melodie, die zum Stil passen. ${stemModeFor(getState().stemMode, localEnv()) === 'browser' ? browserCostText() : costText(await stemEngine())} Tune und Stems liegen danach in Google Drive unter LOOPVX/Stems Export. „Abbrechen“ liest den Tune ohne Stems per Signalverarbeitung (gratis, weniger genau: Synth und Vocal sind dann angenommen).`,
            'Trennen',
          ),
        onStep: setReadingText,
      });
      setRefs([...chosenRefs, analysis].slice(0, MAX_REFS), chosenFollow);
      if (note) toast(note);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setReadingText(null);
    }
  };

  const build = async () => {
    const signal = beginArrangeRun();
    setBusy(true);
    try {
      onStep?.('plan');
      const plan = await requestPlan(prompt, getState().project, getState().samples, picks, refs, signal);
      throwIfCancelled();
      const report = await runBuildFlow(plan, sources, refs, follow, template, onStep, chosenVoice);
      if (!report) {
        if (arrangeCancelled()) toast('Abgebrochen.');
        return;
      }
      onReport(report);
      const stopped = arrangeCancelled();
      const note = report.mixError || report.vocalError ? 'Track gebaut, mit Hinweisen (siehe Ergebnis).' : `Track gebaut: ${durationText(report.outcome?.bars ?? bars, getState().project.bpm)}, gemischt und gemastert.${report.outcome?.keyNote ?? ''}`;
      toast(stopped ? 'Abgebrochen.' : note);
    } catch (e) {
      if (isArrangeCancelled(e)) toast('Abgebrochen.');
      else toast(errorText(e), 'error');
    } finally {
      finishArrangeRun();
      setBusy(false);
    }
  };

  const master = async () => {
    setBusy(true);
    try {
      if (getState().project.master?.devices?.length && !getState().project.master?.devices?.some((d) => d.type === 'limiter')) {
        const ok = await confirmDestructive('Master-Kette ergänzen?', 'Dein Master hat keinen Limiter: EQ, Saturator, Limiter und Meter kommen hinten dazu.', 'Weiter');
        if (!ok) return;
      }
      if (engine.playing) engine.stop();
      const mix = await mixAndMaster(picks.loudness);
      if (!mix) toast('Nichts zu mischen – lege zuerst Clips ins Arrangement.');
      else onReport({ plan: { scope: 'full', sections: [], styles: {}, addRoles: [], automation: false, fx: [] }, mix, notes: [] });
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const chip = <K extends keyof Picks>(key: K, value: Picks[K], label: string) => (
    <Chip key={String(value)} variant={picks[key] === value ? 'on' : 'ghost'} onPress={() => set({ [key]: value } as Partial<Picks>)} accessibilityLabel={label}>
      {label}
    </Chip>
  );

  return (
    <Section title="Track bauen" style={{ marginTop: 4, marginBottom: 12 }}>
      <Txt style={s.note}>Die KI plant Aufbau, Melodie-Sound und Vocal-Text, die App baut die Spuren, verteilt sie, mischt und mastert. Das Textfeld unten ist dein Stil (z. B. „dunkel, Raveyard, Neo Rave“).</Txt>
      {templates && templates.length > 0 && (
        <>
          <Txt style={s.head}>Aufbau aus deiner Ableton-Vorlage</Txt>
          <Txt style={s.note}>Deine Aufbau-Vorlagen aus der SAMPLEVX Bridge in Ableton: der Track bekommt dieselben Abschnitte (auf die gewählte Länge gestreckt), und in jedem Abschnitt spielt nur, was in der Vorlage dort spielte. Geht vor den Referenz-Tunes.</Txt>
          <View style={s.row}>
            <Chip variant={template === null ? 'on' : 'ghost'} onPress={() => setTemplate(null)} accessibilityLabel="Keine Ableton-Vorlage">
              Keine
            </Chip>
            {templates.map((t) => (
              <Chip key={t.name} variant={template?.name === t.name ? 'on' : 'ghost'} onPress={() => setTemplate(t)} accessibilityLabel={`Ableton-Vorlage ${t.name}`}>
                {`${t.name} · ${t.bars} Takte`}
              </Chip>
            ))}
          </View>
          {template && (
            <>
              <StructureStrip sections={templatePlanSections(template)} />
              <Txt style={[s.note, { marginTop: 4 }]}>{templatePlanSections(template).map((x) => `${x.name ?? x.type} ${x.bars}`).join(' · ')}</Txt>
            </>
          )}
        </>
      )}
      <Txt style={s.head}>Referenz-Tunes</Txt>
      <Txt style={s.note}>{`Wie in Ableton: 1–${MAX_REFS} fertige Tunes aus deiner Library als Vorlage. Die App liest ihren Aufbau (wo die Kick aussetzt, Intro, Breaks, Drops) und legt sie stumm oben ins Projekt zum Vergleichen.`}</Txt>
      {refs.map((r, i) => (
        <View key={r.sampleId} style={s.ref}>
          <View style={s.refHead}>
            <Txt style={s.refName} numberOfLines={1}>{r.name}</Txt>
            <Chip variant="ghost" onPress={() => setRefs(refs.filter((x) => x !== r), follow === i ? null : follow !== null && follow > i ? follow - 1 : follow)} accessibilityLabel={`Referenz ${r.name} entfernen`}>
              ✕
            </Chip>
          </View>
          <Txt style={[s.note, { marginBottom: 4 }]}>{`${r.bpm} BPM · ${r.bars} Takte · ${durationText(r.bars, r.bpm)}`}</Txt>
          <StructureStrip sections={r.sections} />
          <Txt style={[s.note, { marginTop: 4 }]}>{refStructureText(r.sections, 'de', r.source === 'stems')}</Txt>
          <Txt style={[s.note, { marginBottom: 4, color: C.dim }]}>{r.source === 'stems' ? 'Gelesen aus den Stems: Kick, Bass, Hats, Synth und Vocal sind gemessen.' : 'Gelesen aus dem fertigen Mix: Kick, Bass und Hats sind gemessen, Synth und Vocal sind angenommen (mit Stems wird es genau).'}</Txt>
          {r.style && (
            <>
              <Txt style={[s.note, { color: C.text, marginBottom: 4 }]}>{`Passender Stil: ${r.style.hint.label}${r.style.hint.rough ? ' (grobe Schätzung)' : ''}`}</Txt>
              <Txt style={[s.note, { marginBottom: 4 }]}>{`Gemessen am Synth-Stem: ${r.style.hint.why}.`}</Txt>
            </>
          )}
          <View style={[s.row, { marginBottom: 0 }]}>
            <Chip variant={follow === i ? 'on' : 'ghost'} onPress={() => setRefs(refs, follow === i ? null : i)} accessibilityLabel={`Aufbau genau wie ${r.name}`}>
              Aufbau genau so
            </Chip>
          </View>
        </View>
      ))}
      {refs.length > 1 && (
        <View style={s.row}>
          <Chip variant={follow === null ? 'on' : 'ghost'} onPress={() => setRefs(refs, null)} accessibilityLabel="KI mischt die Referenzen">
            KI mischt die Referenzen
          </Chip>
        </View>
      )}
      {refs.some((r) => r.style) && (
        <View style={s.row}>
          <Chip
            variant={useStyle ? 'on' : 'ghost'}
            onPress={() => {
              chosenUseStyle = !useStyle;
              setUseStyleState(chosenUseStyle);
            }}
            accessibilityLabel="Synth und Melodie der Referenz verwenden"
          >
            Synth und Melodie der Referenz verwenden
          </Chip>
        </View>
      )}
      <View style={s.row}>
        {refs.length < MAX_REFS && (
          <Btn disabled={busy || reading} accessibilityLabel="Referenz-Tune wählen" onPress={() => setPicking(!picking)}>
            {reading ? <ActivityIndicator size="small" color={C.text} /> : null}
            {readingText ?? (picking ? 'Auswahl schließen' : '＋ Referenz-Tune')}
          </Btn>
        )}
      </View>
      {picking && <SamplePicker samples={samples} value={null} onChange={(id) => void addRef(id)} />}
      <View style={s.row}>
        <Txt style={s.label}>Melodie</Txt>
        {FEATURES.synths && chip('synth', 'synth', 'Synth')}
        {chip('synth', 'loop', 'Sample-Loop')}
        {chip('synth', 'sampler', 'Sampler')}
      </View>
      <View style={s.slider}>
        <Txt style={s.label}>Tempo</Txt>
        <Fader value={picks.bpm} min={TEMPO.min} max={TEMPO.max} onChange={(v) => set({ bpm: buildTempo(Math.round(v)) })} />
        <Txt style={s.bpm}>{`${picks.bpm} BPM`}</Txt>
      </View>
      <View style={s.row}>
        <Txt style={s.label}>Genre</Txt>
        {BUILD_GENRES.map((g) => (
          <Chip key={g} variant={picks.genre === g ? 'on' : 'ghost'} onPress={() => set({ genre: g })} accessibilityLabel={GENRES[g].label}>
            {GENRES[g].label}
          </Chip>
        ))}
      </View>
      <Txt style={s.note}>{`Der Track wird bei ${TEMPO.min}–${TEMPO.max} BPM gebaut, nie bei einem anderen Tempo (das Projekt-Tempo wird ersetzt). Alle Spuren werden in die Tonart gebracht (ein Sample in anderer Tonart wird gepitcht). Vor jedem Drop kommt ein fertiger Snare-Build aus der Library, sonst baut ihn die App aus einem Snare-Sample (1/2, 1/4, 1/8, 1/16, zum Drop hin schneller).`}</Txt>
      <View style={s.row}>
        <Txt style={s.label}>Vocal</Txt>
        {chip('vocal', 'ai', 'AI-Vocal')}
        {chip('vocal', 'library', 'Library')}
        {chip('vocal', 'none', 'Keins')}
      </View>
      <View style={s.row}>
        <Txt style={s.label}>Stimme</Txt>
        <Chip variant={voice ? 'ghost' : 'on'} onPress={() => setVoice(null)} accessibilityLabel="Gesang">
          Gesang
        </Chip>
        {voices.map((v) => (
          <Chip key={v.id} variant={voice?.id === v.id ? 'on' : 'ghost'} onPress={() => setVoice({ id: v.id, name: v.name })} accessibilityLabel={`Stimme ${v.name}`}>
            {v.name}
          </Chip>
        ))}
      </View>
      <Txt style={s.note}>{voice ? `„${voice.name}“ spricht jeden Teil einzeln, gestreckt auf den Abschnitt.` : 'Ohne Auswahl singt die KI den Text in der Länge der Abschnitte. Eine Stimme wird nur verwendet, wenn du sie hier wählst.'}</Txt>
      <View style={s.row}>
        <Txt style={s.label}>Länge</Txt>
        {chip('minutes', 3, '3 min')}
        {chip('minutes', 3.5, '3,5 min')}
        {chip('minutes', 4, '4 min')}
        <Txt style={[s.note, { marginBottom: 0 }]}>{`${bars} Takte · ${durationText(bars, picks.bpm)}`}</Txt>
      </View>
      <View style={s.row}>
        <Txt style={s.label}>Master</Txt>
        {chip('loudness', 'club', `Club ${LOUDNESS_LUFS.club} LUFS`)}
        {chip('loudness', 'hard', `Hard Techno ${String(LOUDNESS_LUFS.hard).replace('.', ',')} LUFS`)}
      </View>
      <View style={s.row}>
        <Btn kind="primary" disabled={busy} accessibilityLabel="Track bauen" onPress={() => void build()}>
          {busy ? <ActivityIndicator size="small" color={C.accentInk} /> : null}
          {busy ? `${STEP_LABEL[step ?? 'plan']} …` : 'Track bauen'}
        </Btn>
        <Btn disabled={busy} accessibilityLabel="Mix und Master" onPress={() => void master()}>
          Mix & Master
        </Btn>
      </View>
      <Txt style={[s.note, { color: C.dim }]}>„Mix & Master“ geht auch allein: misst jede Spur, stellt die Fader (Kick als Bezug) und bringt den Master auf das Ziel.</Txt>
    </Section>
  );
}

const SECTION_COLOR: Record<PlanSectionType, string> = { intro: '#5a5f66', build: '#ff9f43', drop: C.accent, break: '#4cc9f0', outro: '#5a5f66' };

/** A reference's sections as one bar, each section as wide as its bars (like the arrangement overview in Ableton). */
function StructureStrip({ sections }: { sections: RefAnalysis['sections'] }) {
  return (
    <View style={s.strip}>
      {sections.map((x, i) => (
        <View key={i} style={{ flex: x.bars, backgroundColor: SECTION_COLOR[x.type], opacity: x.mute?.includes('kickLoop') ? 0.55 : 1 }} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  head: { color: C.text, fontSize: 13, marginBottom: 4 },
  ref: { borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 8, marginBottom: 8, gap: 2 },
  refHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  refName: { color: C.text, fontSize: 13, flex: 1 },
  strip: { flexDirection: 'row', height: 10, borderRadius: 3, overflow: 'hidden', gap: 1 },
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 },
  label: { color: C.dim, fontSize: 12, width: 64 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' },
  slider: { flexDirection: 'row', gap: 8, marginBottom: 8, alignItems: 'center' },
  bpm: { color: C.text, fontSize: 13, width: 72, textAlign: 'right' },
});
