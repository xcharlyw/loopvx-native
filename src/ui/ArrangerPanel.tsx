import { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TextInput, View } from 'react-native';
import { engine } from '../audio/engine';
import { C, font } from '../constants/theme';
import { setCursor, togglePlay } from '../lib/actions';
import { requestPlan } from '../lib/aiArrange';
import { STEP_LABEL, beginArrangeRun, arrangeCancelled, finishArrangeRun, isArrangeCancelled, throwIfCancelled, type ArrangeStep } from '../lib/arrangeRun';
import { asPlanSections, planSections, userSearchWords, type ArrangePlan, type PlanSection } from '../lib/arrangePlan';
import { prepareArrange } from '../lib/arrangePrep';
import { arrange, type ArrangeReplay, type ArrangeResult } from '../lib/arranger';
import { fetchMissingFx, type FxSources } from '../lib/fxDrive';
import { spliceAvailable } from '../lib/splice';
import { lyricParts } from '../lib/vocalArrange';
import { KIT_LABEL, KIT_ROLES, chooseKit, isMaterial, kitKey, kitText, swapOptions, type Kit, type KitOptions, type KitRole } from '../lib/kit';
import { prepareKit } from '../lib/kitRun';
import type { SnareRoll } from '../lib/snareRoll';
import { loadVocalSource, relayout, transitionFx } from '../lib/trackBuildRun';
import type { Project } from '../types';
import { errorText, getState, setState, toast, updateProject, useStore } from '../lib/store';
import { confirmDestructive } from './confirm';
import { Btn, Chip, Section, Txt } from './kit';
import { ReferenceRebuild } from './ReferenceRebuild';
import { StyleBrain } from './StyleBrain';
import { Sheet } from './Sheet';
import { BuildReportView, TrackBuilder, currentRefs, runBuildFlow, type BuildReport } from './TrackBuilder';
import { ArrangeSteps } from './ArrangeSteps';
import { SectionEditor } from './SectionEditor';

// Where the AI may take sounds from; kept while the app runs. Splice is off by default (the first download costs a credit).
let chosenSources: FxSources = { library: true, drive: false, splice: false };

/**
 * One step: the text goes to Gemini, which answers with a plan (`requestPlan`), and the app applies it right away. A request for
 * single additions ("Impact FX bei Takt 65") only places those; a request for an arrangement lays out the whole track from the
 * project's tracks and the library (rule based, "Anderes Ergebnis" rolls another variation). Everything is one undo step.
 */
export function ArrangerPanel() {
  const project = useStore((st) => st.project);
  const [last, setLast] = useState<ArrangeResult | null>(null);
  const [prompt, setPrompt] = useState('');
  const [plan, setPlan] = useState<ArrangePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<ArrangeStep | null>(null);
  const [layout, setLayout] = useState<PlanSection[] | null>(null);
  const [sources, setSources] = useState<FxSources>(chosenSources);
  const [notes, setNotes] = useState<string[]>([]);
  const [built, setBuilt] = useState<BuildReport | null>(null);
  // The sound kit of the last arrangement and how it was chosen (for "… tauschen"), and the project as it was before the AI laid it out:
  // another result or a swapped part starts from there, not from the clips of the last result (they would count as own material).
  const [kit, setKit] = useState<{ kit: Kit; rejected: string[]; opts: KitOptions } | null>(null);
  const base = useRef<Project | null>(null);
  const replay = useRef<ArrangeReplay | null>(null);
  const toggle = (k: keyof FxSources) => {
    const next = { ...sources, [k]: !sources[k] };
    if (!next.library && !next.drive && !next.splice) return; // at least one source
    chosenSources = next;
    setSources(next);
  };

  const apply = async (p: ArrangePlan, from?: Project, kitWith?: Partial<KitOptions>) => {
    const fxOnly = p.scope === 'fx_only';
    if (engine.playing) engine.stop();
    // Sounds that are not in the library yet are looked up in the user's Drive and imported first.
    const got = await fetchMissingFx(p.fx, getState().project, sources, (name) => confirmDestructive(`„${name}“ von Splice laden?`, 'Der erste Download eines Sounds kostet einen Splice-Credit, danach ist er kostenlos.', 'Laden'));
    setNotes(got.notes);
    const fromDrive = got.loaded;
    let pool = sources.library ? getState().samples : got.pool;
    // A full plan may set tempo and key; they change with the arrangement (one undo step). Without a key from the plan the generated
    // MIDI parts take the key of the user's own synth loop (its name, else measured), so they do not clash with it.
    const current = from ?? getState().project;
    if (!fxOnly) base.current = current;
    let key = p.key;
    let keyNote = '';
    let chosen: { kit: Kit; rejected: string[]; opts: KitOptions } | null = null;
    if (!fxOnly) {
      const prep = await prepareArrange(current, pool, !p.key);
      pool = prep.samples;
      if (!key && prep.key && prep.key !== current.key) {
        key = prep.key;
        keyNote = ` Tonart ${prep.key} ${prep.keyFrom === 'name' ? 'aus dem Namen deines Synth-Loops' : 'aus deinem Synth-Loop erkannt'}.`;
      }
      // One kit that belongs together (kit.ts): the key is the one asked for or of the user's own loops, else the kit's synth loop decides it.
      const opts: KitOptions = { bpm: p.bpm ?? current.bpm, key: p.key ?? prep.key, seed: Math.floor(Math.random() * 2 ** 31), style: userSearchWords(prompt, pool), ...kitWith };
      const res = await prepareKit(pool, opts);
      pool = res.samples;
      // A swap that found nothing usable keeps the part it was to replace.
      const prev = kit?.kit;
      const kept = kitWith?.keep && prev ? KIT_ROLES.filter((r) => prev[r] && !res.kit[r]) : [];
      for (const r of kept) res.kit[r] = prev![r];
      if (kept.length) toast(`Kein anderer brauchbarer ${kept.map((r) => KIT_LABEL[r]).join(', ')}-Loop: der bisherige bleibt.`);
      chosen = { kit: res.kit, rejected: [...(kitWith?.keep ? (kit?.rejected ?? []) : []), ...res.rejected], opts: { ...opts, skip: new Set([...(opts.skip ?? []), ...res.skipped]) } };
      const fromKit = !key ? kitKey(res.kit, current) : undefined;
      if (fromKit) {
        key = fromKit;
        keyNote = ` Tonart ${fromKit} vom Synth-Loop des Kits.`;
      }
    }
    setKit(chosen);
    const source = fxOnly ? current : { ...current, bpm: p.bpm ?? current.bpm, key: key ?? current.key, ...(key && key !== current.key ? { scale: undefined } : {}) };
    // Impact, uplifter and snare build into every drop (what the plan already places itself is left to the plan).
    let fx = p.fx;
    let rolls: SnareRoll[] = [];
    let transitionPicks: ArrangeReplay['transitions'];
    let snareShot: ArrangeReplay['snareShot'];
    if (!fxOnly) {
      const sections = planSections(p);
      const trans = await transitionFx(sections, pool.filter(isMaterial), source.bpm, Math.floor(Math.random() * 2 ** 31), p.fx.map((h) => h.kind));
      fx = [...p.fx, ...trans.hits];
      rolls = trans.rolls;
      transitionPicks = trans.picks;
      snareShot = trans.snareShot;
      pool = [...pool, ...trans.picked.filter((x) => !pool.some((y) => y.id === x.id))];
    }
    throwIfCancelled();
    const sung = fxOnly ? {} : await loadVocalSource().catch(() => ({}));
    const parts = lyricParts(sung.text ?? '');
    const seed = Math.floor(Math.random() * 2 ** 31);
    const laid = planSections(p);
    const result = arrange(source, pool, {
      seed,
      addMissingTracks: true,
      sections: laid,
      styles: p.styles,
      addRoles: p.addRoles,
      fx,
      fxOnly,
      rolls,
      ...(chosen ? { kit: chosen.kit } : {}),
      ...(parts.length ? { lyricParts: parts } : {}),
    });
    updateProject(() => result.project);
    setLast(result);
    if (!fxOnly) {
      setCursor(0);
      setLayout(p.sections);
      replay.current = { source, samples: pool, seed, styles: p.styles, kit: chosen?.kit, fx: p.fx, transitions: transitionPicks, ...(snareShot ? { snareShot } : {}), laid, addMissingTracks: true, addRoles: p.addRoles, ...(parts.length ? { lyricParts: parts } : {}), keepMix: false };
    } else {
      setLayout(null);
      replay.current = null;
    }
    const lacking = [...result.missingSamples, ...result.fxMissing];
    const offKey = result.offKey.length ? ` Nicht in ${result.project.key}: ${result.offKey.join(', ')}.` : '';
    const pitchNote = result.pitched.length ? ` In die Tonart gepitcht: ${result.pitched.join(', ')}.` : '';
    const rollNote = result.rolls.length ? ` Snare-Build aus „${result.rolls[0].sample}“ vor ${result.rolls.length} Drop${result.rolls.length > 1 ? 's' : ''} gebaut.` : '';
    toast((lacking.length ? `Fertig. Keine passenden Samples für: ${lacking.join(', ')}.` : fromDrive.length ? `Fertig, neu geladen: ${fromDrive.map((x) => x.name).join(', ')}.` : 'Fertig.') + keyNote + pitchNote + rollNote + offKey);
  };

  const go = async () => {
    const signal = beginArrangeRun();
    setStep('plan');
    setBusy(true);
    try {
      const { refs, follow } = currentRefs();
      const next = await requestPlan(prompt, getState().project, getState().samples, undefined, refs, signal);
      throwIfCancelled();
      setPlan(next);
      setLast(null);
      setBuilt(null);
      setLayout(null);
      setKit(null);
      base.current = null;
      replay.current = null;
      // The text asked for a whole new tune: the builder makes it (tracks, arrangement, mix, master).
      if (next.scope === 'track') {
        const report = await runBuildFlow(next, sources, refs, follow, undefined, setStep);
        if (report?.outcome) {
          setBuilt(report);
          setLayout(asPlanSections(report.outcome.sections));
          replay.current = report.outcome.replay;
          setPlan(report.plan.sections.length ? report.plan : next);
        }
        if (arrangeCancelled()) toast('Abgebrochen.');
        return;
      }
      setStep('clips');
      // Only a whole new arrangement replaces clips: ask first (after the AI has said what it would do).
      if (next.scope === 'full' && getState().project.tracks.some((t) => t.clips.length > 0)) {
        const ok = await confirmDestructive('Arrangement neu verteilen?', `${next.summary ?? 'Die KI plant ein neues Arrangement.'}\n\nDeine eigenen Loops und Noten bleiben: sie werden über die Abschnitte verteilt. Nur leere Spuren bekommen Samples aus der Library oder generierte Muster. Mit „Rückgängig“ (↩) bekommst du dein altes Arrangement zurück.`, 'Arrangieren');
        if (!ok) return;
      }
      throwIfCancelled();
      await apply(next);
    } catch (e) {
      if (isArrangeCancelled(e)) toast('Abgebrochen.');
      else toast(errorText(e), 'error');
    } finally {
      finishArrangeRun();
      setStep(null);
      setBusy(false);
    }
  };

  /** ±8 bars or a mute chip: the same sounds, the new sections, one undo step. "Anderes Ergebnis" keeps rolling from here. */
  const editLayout = (next: PlanSection[]) => {
    const stored = replay.current;
    if (!stored || next === layout) return;
    const laid = planSections({ sections: next });
    const result = relayout(stored, laid, stored.keepMix ? getState().project : undefined);
    replay.current = { ...stored, laid: result.sections };
    updateProject(() => result.project);
    setLayout(next);
    setPlan((p) => (p ? { ...p, sections: next } : p));
    setLast(stored.keepMix ? null : result);
    setBuilt((b) => (b?.outcome ? { ...b, plan: { ...b.plan, sections: next }, outcome: { ...b.outcome, sections: result.sections, bars: laid.reduce((n, s) => n + s.bars, 0), result: { ...b.outcome.result, ...result } } } : b));
  };

  const again = async () => {
    if (!plan || plan.scope === 'track') return;
    try {
      await apply(plan, plan.scope === 'fx_only' ? undefined : (base.current ?? undefined));
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  /** Another sample for one part of the kit, the rest kept (same plan, no AI call). */
  const swap = async (role: KitRole) => {
    if (!plan || !kit || !base.current) return;
    const opts = swapOptions(kit.kit, role, kit.opts);
    if (!chooseKit(getState().samples, opts)[role]) {
      toast(`Kein anderer passender ${KIT_LABEL[role]}-Loop in deiner Library${kit.kit.key ? ` (${kit.kit.key})` : ''}.`);
      return;
    }
    setBusy(true);
    try {
      await apply(plan, base.current, opts);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const listen = () => {
    setState({ panel: 'none' });
    setCursor(0);
    void togglePlay();
  };

  const fxOnly = plan?.scope === 'fx_only';
  return (
    <Sheet title="AI Arranger">
      <Txt style={s.note}>
        {`Schreib, was die KI machen soll (${project.bpm} BPM, ${project.key}). Sie setzt es sofort um, z. B. „Impact FX bei Takt 65 auf neuer Spur“, „baue ein 128-Takte-Arrangement mit langem Break“ oder „bau mir einen Track mit Rave-Synth und Vocals“. Mit „Rückgängig“ (↩) nimmst du alles zurück.`}
      </Txt>

      <TrackBuilder
        prompt={prompt}
        sources={sources}
        busy={busy}
        setBusy={setBusy}
        step={step}
        onStep={setStep}
        onReport={(r) => {
          setBuilt(r);
          setPlan(r.plan.sections.length ? r.plan : null);
          setLast(null);
          if (r.outcome) {
            setLayout(asPlanSections(r.outcome.sections));
            replay.current = r.outcome.replay;
          }
        }}
      />

      <View style={s.chips}>
        <Txt style={[s.note, { marginBottom: 0 }]}>Sounds aus:</Txt>
        <Chip variant={sources.library ? 'on' : 'ghost'} onPress={() => toggle('library')} accessibilityLabel="Quelle Library">
          Library
        </Chip>
        <Chip variant={sources.drive ? 'on' : 'ghost'} onPress={() => toggle('drive')} accessibilityLabel="Quelle Google Drive">
          Google Drive
        </Chip>
        {spliceAvailable() && (
          <Chip variant={sources.splice ? 'on' : 'ghost'} onPress={() => toggle('splice')} accessibilityLabel="Quelle Splice">
            Splice
          </Chip>
        )}
      </View>
        {sources.drive && (
          <Txt style={s.note}>Google Drive: die Suche im ganzen Drive gibt es nicht mehr. Sounds kommen aus der Library (der Ordner LOOPVX wird dorthin synchronisiert).</Txt>
        )}
        {sources.splice && <Txt style={s.note}>Splice: der erste Download eines Sounds kostet einen Credit, die App fragt vorher.</Txt>}

      <View style={s.promptBox}>
        <TextInput
          style={s.input}
          multiline
          placeholder="Was soll die KI machen?"
          placeholderTextColor={C.dim}
          value={prompt}
          onChangeText={setPrompt}
          accessibilityLabel="Beschreibung für die KI"
        />
      </View>
      {busy && <ArrangeSteps step={step} />}
      <View style={s.chips}>
        <Btn kind="primary" disabled={busy || !prompt.trim()} accessibilityLabel="KI ausführen" onPress={() => void go()}>
          {busy ? <ActivityIndicator size="small" color={C.accentInk} /> : null}
          {busy ? `${STEP_LABEL[step ?? 'plan']} …` : 'Ausführen'}
        </Btn>
        {last && plan?.scope !== 'track' && (
          <Btn accessibilityLabel={fxOnly ? 'Anderes Sample' : 'Anderes Ergebnis'} disabled={busy} onPress={() => void again()}>
            {fxOnly ? 'Anderes Sample' : 'Anderes Ergebnis'}
          </Btn>
        )}
        {(built?.outcome || (last && !fxOnly)) && (
          <Btn accessibilityLabel="Arrangement anhören" onPress={listen}>
            Anhören
          </Btn>
        )}
      </View>

      {layout && !fxOnly && (last || built?.outcome) && <SectionEditor sections={layout} onChange={editLayout} />}
      {built && (
        <Section title="Track" style={{ marginTop: 12 }}>
          {built.plan.summary ? <Txt style={[s.note, { color: C.text }]}>{built.plan.summary}</Txt> : null}
          <BuildReportView report={built} />
          {built.notes.map((n) => (
            <Txt key={n} style={[s.note, { color: C.muted }]}>{n}</Txt>
          ))}
          {built.plan.notes?.map((n) => (
            <Txt key={n} style={[s.note, { color: C.muted }]}>{`Nicht umgesetzt: ${n}`}</Txt>
          ))}
          {built.plan.model ? <Txt style={[s.note, { color: C.dim }]}>{`Geplant mit ${built.plan.model}.`}</Txt> : null}
        </Section>
      )}
      {plan && !built && (
        <Section title="Ergebnis" style={{ marginTop: 12 }}>
          {/* For single additions only what the app really did counts (the model's own summary may promise more). */}
          {plan.summary && !fxOnly ? <Txt style={[s.note, { color: C.text }]}>{plan.summary}</Txt> : null}
          {last?.fx.map((f) => (
            <Txt key={`${f.track}${f.bar}`} style={s.note}>{`✓ ${f.track}: „${f.sample}“ ab Takt ${f.bar}${f.bars > 4 ? `, ${f.bars} Takte` : ''}`}</Txt>
          ))}
          {last && !fxOnly && last.added.length > 0 && <Txt style={s.note}>{`Neue Spuren: ${last.added.join(', ')}.`}</Txt>}
          {kit && !fxOnly && (
            <>
              <Txt style={[s.note, { color: C.text }]}>{`Sound-Kit${kit.kit.key ? ` in ${kit.kit.key}` : ''}: ${kitText(kit.kit) || 'nichts Passendes in der Library'}`}</Txt>
              {kit.rejected.length > 0 && <Txt style={[s.note, { color: C.muted }]}>{`Aussortiert: ${kit.rejected.join(', ')}.`}</Txt>}
              <View style={s.chips}>
                {KIT_ROLES.filter((r) => kit.kit[r]).map((r) => (
                  <Chip key={r} variant="ghost" onPress={() => void swap(r)} accessibilityLabel={`${KIT_LABEL[r]} tauschen`}>
                    {`${KIT_LABEL[r]} tauschen`}
                  </Chip>
                ))}
              </View>
            </>
          )}
          {last && last.fxMissing.length > 0 && (
            <Txt style={[s.note, { color: C.danger }]}>{`Kein Sample in deiner Library gefunden für: ${last.fxMissing.join(', ')}. Probier ein anderes Wort (z. B. „Boom“ statt „Impact“) oder schreib den Sample-Namen in die Anfrage.`}</Txt>
          )}
          {last && !fxOnly && last.missingSamples.length > 0 && <Txt style={[s.note, { color: C.muted }]}>{`Ohne passende Library-Samples geblieben: ${last.missingSamples.join(', ')}.`}</Txt>}
          {last && last.offKey.length > 0 && <Txt style={[s.note, { color: C.danger }]}>{`Passt nicht zur Tonart ${last.project.key}: ${last.offKey.join(', ')}. Das sind deine eigenen Loops, sie bleiben drin: tausch sie gegen einen Loop in passender Tonart oder lösch die Clips.`}</Txt>}
          {notes.map((n) => (
            <Txt key={n} style={[s.note, { color: C.muted }]}>{n}</Txt>
          ))}
          {plan.notes?.map((n) => (
            <Txt key={n} style={[s.note, { color: C.muted }]}>{`Nicht umgesetzt: ${n}`}</Txt>
          ))}
          {plan.model ? <Txt style={[s.note, { color: C.dim }]}>{`Geplant mit ${plan.model}${/lite/i.test(plan.model) ? ' (Leichtmodell, weil das große gerade ausgelastet war: nochmal „Ausführen“ versucht es erneut)' : ''}.`}</Txt> : null}
        </Section>
      )}
      <StyleBrain />
      <ReferenceRebuild />
    </Sheet>
  );
}

const s = StyleSheet.create({
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' },
  promptBox: { borderWidth: 1, borderColor: C.line, borderRadius: 10, backgroundColor: C.bg2, padding: 10, marginBottom: 8 },
  input: { color: C.text, ...font(400), fontSize: 14, minHeight: 54, padding: 0, outlineWidth: 0, textAlignVertical: 'top' },
});
