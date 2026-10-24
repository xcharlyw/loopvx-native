import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { engine } from '../audio/engine';
import { C } from '../constants/theme';
import { requestPlan } from '../lib/aiArrange';
import type { ArrangePlan } from '../lib/arrangePlan';
import { ownMaterial, roleOf } from '../lib/arranger';
import { trackKind } from '../lib/project';
import { fetchMissingFx, type FxSources } from '../lib/fxDrive';
import { errorText, getState, toast, useStore } from '../lib/store';
import { DEFAULT_RECIPE, LOUDNESS_LUFS, SLOT_LABEL, barsForMinutes, durationText, type BuildRecipe, type Slot } from '../lib/trackBuild';
import { addAiVocal, buildTune, mixAndMaster, type BuildOutcome, type MixReport } from '../lib/trackBuildRun';
import { confirmDestructive } from './confirm';
import { Btn, Chip, Section, Txt } from './kit';

// "Track bauen" in the Arrangement panel: the user picks the skeleton (kick + rumble or bass, synth or sampler, vocal, length,
// loudness), Gemini plans the structure, the styles, the synth sound and the vocal's text around it, and the app builds, mixes and
// masters the tune (trackBuild.ts / trackBuildRun.ts). "Mix & Master" alone works on any project.

type Picks = Pick<BuildRecipe, 'minutes' | 'low' | 'synth' | 'vocal' | 'loudness'>;
// Kept while the app runs, like the sound sources.
let chosen: Picks = { minutes: DEFAULT_RECIPE.minutes, low: DEFAULT_RECIPE.low, synth: DEFAULT_RECIPE.synth, vocal: DEFAULT_RECIPE.vocal, loudness: DEFAULT_RECIPE.loudness };

export interface BuildReport {
  plan: ArrangePlan;
  outcome?: BuildOutcome;
  vocal?: string;
  vocalError?: string;
  mix?: MixReport | null;
  mixError?: string;
  notes: string[];
}

/** Builds the tune of a 'track' plan: asks before replacing clips and before spending ElevenLabs credits, then builds, adds the vocal, mixes and masters. */
export async function runBuildFlow(plan: ArrangePlan, sources: FxSources): Promise<BuildReport | null> {
  const recipe = plan.build ?? DEFAULT_RECIPE;
  const { project } = getState();
  const bars = barsForMinutes(recipe.minutes, plan.bpm ?? project.bpm);
  const parts = ['Kick', recipe.low === 'rumble' ? 'Rumble' : 'Bass', 'Offbeat Hat', 'Top Loop', recipe.synth === 'sampler' ? 'Synth (Sampler)' : 'Synth', ...(recipe.vocal !== 'none' ? ['Vocals'] : [])];
  if (project.tracks.some((t) => t.clips.length > 0)) {
    const ok = await confirmDestructive(
      'Neuen Track bauen?',
      `${plan.summary ? `${plan.summary}\n\n` : ''}Die App legt ${parts.join(', ')} an, verteilt alles über ${bars} Takte (${durationText(bars, plan.bpm ?? project.bpm)}), mischt und mastert. Spuren aus einem früheren „Track bauen“ werden neu gebaut, deine eigenen Loops und Vocals bleiben und werden mitverteilt, die Master-Kette wird ersetzt. Mit „Rückgängig“ (↩) kommst du zurück.`,
      'Bauen',
    );
    if (!ok) return null;
  }
  // A vocal already on the vocal track (an earlier AI vocal, the user's own) is used again instead of paying for a new one.
  const hasVocal = getState().project.tracks.some((t) => roleOf(t) === 'vocal' && trackKind(t) === 'audio' && !!ownMaterial(t));
  const aiVocal = recipe.vocal === 'ai' && !hasVocal && (await confirmDestructive('AI-Vocal erzeugen?', 'Das Vocal kommt von ElevenLabs und kostet Credits. „Abbrechen“ baut den Track ohne AI-Vocal (die Vocal-Spur bleibt leer).', 'Erzeugen'));
  if (engine.playing) engine.stop();
  const got = await fetchMissingFx(plan.fx, getState().project, sources, (name) => confirmDestructive(`„${name}“ von Splice laden?`, 'Der erste Download eines Sounds kostet einen Splice-Credit, danach ist er kostenlos.', 'Laden'));
  const pool = sources.library ? getState().samples : got.pool;
  const report: BuildReport = { plan, notes: [...got.notes, ...(recipe.vocal === 'ai' && hasVocal ? ['Die Vocal-Spur hat schon ein Vocal: es wird wieder verwendet (für ein neues AI-Vocal die Clips der Vocal-Spur vorher löschen).'] : [])] };
  report.outcome = await buildTune(plan, pool);
  if (aiVocal) {
    toast('AI-Vocal wird generiert, das kann bis zu einer Minute dauern …');
    try {
      report.vocal = await addAiVocal(report.outcome);
    } catch (e) {
      report.vocalError = errorText(e);
    }
  }
  try {
    report.mix = await mixAndMaster(recipe.loudness, report.outcome.skeleton.slots);
  } catch (e) {
    report.mixError = errorText(e);
  }
  return report;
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
      {outcome.result.offKey.length > 0 && <Txt style={[s.note, { color: C.danger }]}>{`Passt nicht zur Tonart ${outcome.result.project.key}: ${outcome.result.offKey.join(', ')}. Das sind deine eigenen Loops, sie bleiben drin: tausch sie gegen einen Loop in passender Tonart oder lösch die Clips.`}</Txt>}
      {report.vocal ? <Txt style={s.note}>{`✓ AI-Vocal „${report.vocal}“ im Break${outcome.sections.some((x) => x.id === 'drop2') ? ' und am Anfang von Drop 2' : ''}.`}</Txt> : null}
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
export function TrackBuilder({ prompt, sources, busy, setBusy, onReport }: { prompt: string; sources: FxSources; busy: boolean; setBusy: (b: boolean) => void; onReport: (r: BuildReport) => void }) {
  const project = useStore((st) => st.project);
  const [picks, setPicks] = useState<Picks>(chosen);
  const set = (p: Partial<Picks>) => {
    chosen = { ...picks, ...p };
    setPicks(chosen);
  };
  const bars = barsForMinutes(picks.minutes, project.bpm);

  const build = async () => {
    setBusy(true);
    try {
      const plan = await requestPlan(prompt, getState().project, getState().samples, picks);
      const report = await runBuildFlow(plan, sources);
      if (!report) return;
      onReport(report);
      toast(report.mixError || report.vocalError ? 'Track gebaut, mit Hinweisen (siehe Ergebnis).' : `Track gebaut: ${durationText(report.outcome?.bars ?? bars, getState().project.bpm)}, gemischt und gemastert.${report.outcome?.keyNote ?? ''}`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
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
      <View style={s.row}>
        <Txt style={s.label}>Low End</Txt>
        {chip('low', 'rumble', 'Kick + Rumble')}
        {chip('low', 'bass', 'Kick + Bass')}
      </View>
      <View style={s.row}>
        <Txt style={s.label}>Melodie</Txt>
        {chip('synth', 'synth', 'Synth')}
        {chip('synth', 'sampler', 'Sampler')}
      </View>
      <View style={s.row}>
        <Txt style={s.label}>Vocal</Txt>
        {chip('vocal', 'ai', 'AI-Vocal')}
        {chip('vocal', 'library', 'Library')}
        {chip('vocal', 'none', 'Keins')}
      </View>
      <View style={s.row}>
        <Txt style={s.label}>Länge</Txt>
        {chip('minutes', 3, '3 min')}
        {chip('minutes', 3.5, '3,5 min')}
        {chip('minutes', 4, '4 min')}
        <Txt style={[s.note, { marginBottom: 0 }]}>{`${bars} Takte · ${durationText(bars, project.bpm)}`}</Txt>
      </View>
      <View style={s.row}>
        <Txt style={s.label}>Master</Txt>
        {chip('loudness', 'club', `Club ${LOUDNESS_LUFS.club} LUFS`)}
        {chip('loudness', 'hard', `Hard Techno ${String(LOUDNESS_LUFS.hard).replace('.', ',')} LUFS`)}
      </View>
      <View style={s.row}>
        <Btn kind="primary" disabled={busy} accessibilityLabel="Track bauen" onPress={() => void build()}>
          {busy ? <ActivityIndicator size="small" color={C.accentInk} /> : null}
          {busy ? 'Arbeitet …' : 'Track bauen'}
        </Btn>
        <Btn disabled={busy} accessibilityLabel="Mix und Master" onPress={() => void master()}>
          Mix & Master
        </Btn>
      </View>
      <Txt style={[s.note, { color: C.dim }]}>„Mix & Master“ geht auch allein: misst jede Spur, stellt die Fader (Kick als Bezug) und bringt den Master auf das Ziel.</Txt>
    </Section>
  );
}

const s = StyleSheet.create({
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 },
  label: { color: C.dim, fontSize: 12, width: 64 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' },
});
