import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { engine } from '../audio/engine';
import { C, font, mono } from '../constants/theme';
import { formatBarPosition } from '../audio/timing';
import { stretchClipToBars } from '../lib/actions';
import { findClip, uid } from '../lib/project';
import { errorText, getState, setState, toast, useStore } from '../lib/store';
import { db } from '../storage/db';
import { GENRES, improveLengthWarning, improveLyrics, prepareTake, shownVersions, undoAfterDraft, undoAfterEdit, undoAfterImprove, undoDrop, undoRestore, type Genre, type LyricUndo, type TextVersion } from '../lib/lyrics';
import { getSession } from '../lib/supabase';
import { MAX_CALM } from '../lib/vocalCalm';
import { VOCAL_BAR_KEY, cleanVocalBar } from '../lib/vocalBar';
import { VOCAL, vocalPlaced } from '../lib/vocalCopy';
import { fitBpm, vocalFit } from '../lib/vocalFit';
import { spokenClip, takeAt } from '../lib/vocalTake';
import { MAX_SPEAK_CHARS, generateVocal, isVocalAbort, openVocalFxChops } from '../lib/vocals';
import { newVocalName, vocalTarget } from '../lib/vocalTarget';
import { VocalFxChip } from './TrackPanel';
import { SamplePicker } from './SamplePicker';
import { FACTORY_PRESETS, presetVoice, removePreset, upsertPreset, type VocalPreset } from '../lib/vocalPresets';
import { stockChoices } from '../lib/stockVoices';
import { addStockVoice, cloneVoice, listStockVoices, loadVoices, removeVoice, type StockVoice, type Voice } from '../lib/voices';
import { useAppDims, useBarInset, useSmall } from './hooks';
import { ArrowUp, Close, Sparkle, Wave } from './icons';
import { ImproveVersions } from './ImproveVersions';
import { Btn, Chip, IconBtn, Spacer, Txt } from './kit';
import { RecordButton } from './RecordButton';
import { Knob, KnobRow } from './synth/Knob';

const LENGTHS = [4, 8, 16, 32];

/** Suno-style floating prompt box for AI vocals, same layout as the original web app. */
type Section = 'style' | 'voice';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'style', label: 'Stil & Sprache' },
  { id: 'voice', label: VOCAL.voice },
];

function GeneratingStrip({ onCancel }: { onCancel: () => void }) {
  return (
    <View style={s.progress}>
      <ActivityIndicator size="small" color={C.accent} />
      <Txt style={s.progressText}>{VOCAL.generating}</Txt>
      <Chip accessibilityLabel={VOCAL.cancel} onPress={onCancel}>
        {VOCAL.cancel}
      </Chip>
    </View>
  );
}

export function PromptBar() {
  const project = useStore((st) => st.project);
  const cursor = useStore((st) => st.cursor);
  const selectedTrackId = useStore((st) => st.selectedTrackId);
  // where the vocal lands: the selected audio track, else a vocal track
  const target = vocalTarget(project, selectedTrackId);
  const targetName = target ? target.name : `neue Spur „${newVocalName(project)}“`;
  const { width, height } = useAppDims();
  const small = useSmall();
  // The phone's frosted bottom bar floats over the content: stay above it, not under it.
  const inset = useBarInset();
  const panelOpen = useStore((st) => st.panel !== 'none');
  const open = useStore((st) => st.vocalsOpen);
  const setOpen = (v: boolean) => setState({ vocalsOpen: v });
  // One extra section at a time below the essentials (prompt, text, length, preset): a phone sees no chip wall.
  const [section, setSection] = useState<Section | null>(null);
  const [prompt, setPrompt] = useState('');
  const [lyrics, setLyrics] = useState('');
  // "Text verbessern" (issue #122): Gemini's best version goes into the field, the text before it can come back
  const [improveBusy, setImproveBusy] = useState(false);
  const [beforeImprove, setBeforeImprove] = useState<string | null>(null);
  // A clearly shorter Gemini version stays here until "Trotzdem übernehmen". The field keeps the song.
  const [pendingShort, setPendingShort] = useState<{ source: string; lines: string[]; warning: string; note: string } | null>(null);
  // The snapshot is only for the text the improvement replaced. An edit, a draft or a preset moves these
  // refs at once, so a late answer cannot write the old snapshot back over the newer text.
  const lyricsRef = useRef(lyrics);
  const beforeRef = useRef(beforeImprove);
  const improveGen = useRef(0);
  lyricsRef.current = lyrics;
  beforeRef.current = beforeImprove;
  const writeLyrics = (state: LyricUndo) => {
    if (state.lyrics !== lyricsRef.current) improveGen.current += 1;
    lyricsRef.current = state.lyrics;
    beforeRef.current = state.snapshot;
    setLyrics(state.lyrics);
    setBeforeImprove(state.snapshot);
    setPendingShort(null);
  };
  const [bars, setBars] = useState(8);
  const [vocalsOnly, setVocalsOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [madeOnce, setMadeOnce] = useState(false);
  const [placed, setPlaced] = useState<{ sampleId: string; clipId: string; trackId: string; spoken: boolean } | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const samples = useStore((st) => st.samples);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [stock, setStock] = useState<StockVoice[] | null>(null);
  const [stockBusy, setStockBusy] = useState(false);
  const [gender, setGender] = useState<'male' | 'female' | null>(null);
  const [style, setStyle] = useState<'rap' | 'spoken' | 'sing' | null>('rap');
  const [language, setLanguage] = useState<'de' | 'es' | 'en' | 'pt' | null>('de');
  const [genre, setGenre] = useState<Genre | null>(null);
  const [menu, setMenu] = useState(false);
  const [speed, setSpeed] = useState(1.1);
  const [expression, setExpression] = useState(0.6);
  const [stability, setStability] = useState(0.35);
  const [similarity, setSimilarity] = useState(0.9);
  const [seed, setSeed] = useState<number | null>(null);
  const [denoise, setDenoise] = useState(false);
  const [presets, setPresets] = useState<VocalPreset[]>([]);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [cloning, setCloning] = useState(false);
  const [cloneFrom, setCloneFrom] = useState<string | null>(null);
  const [cloneName, setCloneName] = useState('');
  const [consent, setConsent] = useState(false);
  const [cloneBusy, setCloneBusy] = useState(false);
  useEffect(() => {
    void db.getKv<VocalPreset[]>('vocalPresets').then((p) => setPresets(p ?? []));
  }, []);
  useEffect(() => {
    // the chosen voice is remembered, otherwise every restart goes back to the AI voice
    void Promise.all([loadVoices(), db.getKv<string>('voiceId')]).then(([list, chosen]) => {
      setVoices(list);
      if (chosen && list.some((v) => v.id === chosen)) setVoiceId(chosen);
    });
  }, []);
  const storePresets = (list: VocalPreset[]) => {
    setPresets(list);
    void db.setKv('vocalPresets', list);
  };
  const savePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    const preset: VocalPreset = { id: uid(), name, prompt, lyrics, bars, vocalsOnly, gender, style, language, genre, speed, expression, stability, similarity, voiceId };
    const list = upsertPreset(presets, preset);
    storePresets(list);
    setPresetId(list.find((p) => p.name.toLowerCase() === name.toLowerCase())?.id ?? null);
    setSaving(false);
    setPresetName('');
    toast(`Preset „${name}“ gespeichert.`);
  };
  const loadPreset = (p: VocalPreset) => {
    setPresetId(p.id);
    setPrompt(p.prompt);
    writeLyrics(undoDrop({ lyrics: lyricsRef.current, snapshot: beforeRef.current }, p.lyrics));
    setBars(p.bars);
    setVocalsOnly(p.vocalsOnly);
    setGender(p.gender);
    setStyle(p.style);
    setLanguage(p.language);
    setGenre(p.genre ?? null);
    setSpeed(p.speed);
    setExpression(p.expression);
    setStability(p.stability);
    setSimilarity(p.similarity ?? 0.9);
    pickVoice(presetVoice(p, voices.map((v) => v.id)));
  };
  // the style chips are a quick pick for the voice knobs: rap = faster, livelier, less calm; speaking = natural
  const pickStyle = (st: 'rap' | 'spoken') => {
    if (style === st) return setStyle(null);
    setStyle(st);
    setSpeed(st === 'rap' ? 1.1 : 1);
    setExpression(st === 'rap' ? 0.6 : 0);
    setStability(st === 'rap' ? 0.35 : 0.5);
  };
  const pickVoice = (id: string | null) => {
    setVoiceId(id);
    void db.setKv('voiceId', id);
  };
  // The prompt, the lyrics and the chips survive a reload. A song text handed over in the same moment wins (the effect below).
  useEffect(() => {
    const incoming = getState().vocalDraft;
    let live = true;
    void db.getKv<unknown>(VOCAL_BAR_KEY).then((raw) => {
      if (!live) return;
      const saved = cleanVocalBar(raw);
      if (saved && !incoming) {
        setPrompt(saved.prompt);
        lyricsRef.current = saved.lyrics;
        beforeRef.current = null;
        setLyrics(saved.lyrics);
        setBeforeImprove(null);
        setPendingShort(null);
        setBars(saved.bars);
        setVocalsOnly(saved.vocalsOnly);
        setGender(saved.gender);
        setStyle(saved.style);
        setLanguage(saved.language);
        setGenre(saved.genre);
        if (saved.style === 'rap') {
          setSpeed(1.1);
          setExpression(0.6);
          setStability(0.35);
        } else if (saved.style === 'spoken') {
          setSpeed(1);
          setExpression(0);
          setStability(0.5);
        }
      }
      setHydrated(true);
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    const t = setTimeout(() => {
      void db.setKv(VOCAL_BAR_KEY, { prompt, lyrics, bars, vocalsOnly, gender, style, language, genre });
    }, 250);
    return () => clearTimeout(t);
  }, [hydrated, prompt, lyrics, bars, vocalsOnly, gender, style, language, genre]);
  // Up to three "Text verbessern" versions. The field stays until one is taken.
  const [offer, setOffer] = useState<TextVersion[]>([]);
  const [offerArm, setOfferArm] = useState<number | null>(null);
  // the AI Songtext tool sent a text ("In AI Vocals"): into the fields, the style prompt only for the AI voice.
  // The lyrics that were here stay on "Original".
  const draft = useStore((st) => st.vocalDraft);
  useEffect(() => {
    if (!draft) return;
    const state = undoAfterDraft({ lyrics: lyricsRef.current, snapshot: beforeRef.current }, draft.lyrics);
    if (state.lyrics !== lyricsRef.current) improveGen.current += 1;
    lyricsRef.current = state.lyrics;
    beforeRef.current = state.snapshot;
    setLyrics(state.lyrics);
    setBeforeImprove(state.snapshot);
    setPendingShort(null);
    setOffer([]);
    setOfferArm(null);
    if (draft.prompt && voiceId === null) setPrompt(draft.prompt);
    if (draft.language) setLanguage(draft.language);
    if (draft.genre) setGenre(draft.genre);
    if (draft.gender) setGender(draft.gender);
    if (draft.style) setStyle(draft.style);
    if (draft.bars && draft.bars > 0) setBars(draft.bars);
    setState({ vocalDraft: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  const improveText = async () => {
    const source = lyricsRef.current;
    if (improveBusy || !source.trim()) return;
    const tooLong = improveLengthWarning(source);
    if (tooLong) {
      toast(tooLong, 'error');
      return;
    }
    const ticket = improveGen.current;
    setPendingShort(null);
    setImproveBusy(true);
    try {
      const versions = shownVersions(await improveLyrics(source, { ...(language ? { language } : {}), ...(style ? { style } : {}), genre }));
      // Edited or a draft loaded while Gemini worked: keep that text, and do not touch a newer snapshot.
      if (ticket !== improveGen.current || lyricsRef.current !== source) return;
      setOfferArm(null);
      setOffer(versions);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setImproveBusy(false);
    }
  };
  const takeOffer = (v: TextVersion, confirmed: boolean) => {
    const source = lyricsRef.current;
    const take = prepareTake(source, v.lines, confirmed);
    if (!take.ok) {
      if (!take.confirm) toast(take.warning, 'error');
      return;
    }
    writeLyrics(undoAfterImprove({ lyrics: source, snapshot: beforeRef.current }, take.text));
    setOffer((list) => list.filter((x) => x !== v));
    setOfferArm(null);
    toast(v.note ? `Verbessert: ${v.note}` : 'Text verbessert.');
  };
  const acceptPending = () => {
    const pending = pendingShort;
    if (!pending || lyricsRef.current !== pending.source) {
      setPendingShort(null);
      return;
    }
    const take = prepareTake(pending.source, pending.lines, true);
    if (!take.ok) {
      toast(take.warning, 'error');
      return;
    }
    writeLyrics(undoAfterImprove({ lyrics: pending.source, snapshot: beforeRef.current }, take.text));
    toast(pending.note ? `Verbessert: ${pending.note}` : 'Text verbessert.');
  };
  const openSongtext = () => setState({ panel: 'songtext', ...(small ? { vocalsOpen: false } : {}) });
  const cancel = () => abortRef.current?.abort();
  const submit = async () => {
    if (busy || (!prompt.trim() && !lyrics.trim())) return;
    if (!(await getSession())) {
      toast('Bitte zuerst mit Google anmelden.');
      setState({ panel: 'projects' });
      return;
    }
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    try {
      const made = await generateVocal(
        {
          prompt,
          lyrics,
          bars,
          vocalsOnly,
          ...(language ? { language } : {}),
          ...(genre ? { genre } : {}),
          ...(voiceId
            ? { voiceId, voiceName: voices.find((v) => v.id === voiceId)?.name, ...(style && style !== 'sing' ? { style } : {}), speed, expression, stability, similarity, ...(seed !== null ? { seed } : {}) }
            : { ...(gender ? { gender } : {}), ...(style ? { style } : {}) }),
        },
        { signal: ac.signal },
      );
      if (ac.signal.aborted) return;
      setMadeOnce(true);
      setPlaced({ sampleId: made.sample.id, clipId: made.clipId, trackId: made.trackId, spoken: made.spoken });
      const voiceName = voiceId ? voices.find((v) => v.id === voiceId)?.name : undefined;
      toast(vocalPlaced(made.sample.name, made.trackName, made.bar, voiceName), 'info', {
        label: VOCAL.fxChops,
        run: () => openVocalFxChops(made.trackId, made.clipId),
      });
    } catch (e) {
      if (isVocalAbort(e)) return;
      toast(errorText(e), 'error');
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  };
  const fitSpoken = async (sampleId: string, clipId: string) => {
    const sample = getState().samples.find((x) => x.id === sampleId);
    const found = findClip(getState().project, clipId);
    if (!sample || !found) return;
    const duration = sample.duration ?? engine.getBuffer(sample.id)?.duration;
    if (!duration) {
      toast('Die Länge des Takes ist noch nicht bekannt.');
      return;
    }
    try {
      await stretchClipToBars({ ...sample, warp: 'stretch' }, clipId, bars, fitBpm(bars, duration), found.clip.length);
      toast(`Auf ${bars} ${bars === 1 ? 'Takt' : 'Takte'} eingepasst (${VOCAL.undo}).`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  if (!open) {
    // A phone with a panel open (e.g. the docked mixer) keeps its small arrangement free of floating buttons.
    if (small && panelOpen && !busy) return null;
    // On a phone the buttons stay round and small: wide pills covered the tracks and the session rows.
    return small ? (
      <View style={[s.fab, { bottom: 10 + inset, alignItems: 'flex-end' }]}>
        {busy && <GeneratingStrip onCancel={cancel} />}
        {!panelOpen && (
          <View style={s.fabSm}>
            <Pressable accessibilityRole="button" accessibilityLabel="AI Arranger" onPress={() => setState({ panel: 'arranger' })} style={s.fabRound}>
              <Sparkle size={18} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="AI Songtext" onPress={openSongtext} style={s.fabRound}>
              <Txt style={[font(700), { color: C.text, fontSize: 16 }]}>✎</Txt>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={VOCAL.title} onPress={() => setOpen(true)} style={[s.fabRound, s.fabMain]}>
              <Sparkle size={16} color={C.accentInk} />
              <Txt style={[font(700), { color: C.accentInk, fontSize: 13 }]}>Vocals</Txt>
            </Pressable>
          </View>
        )}
      </View>
    ) : (
      <View style={[s.fab, { alignItems: 'flex-end', gap: 8 }]}>
        {busy && <GeneratingStrip onCancel={cancel} />}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn accessibilityLabel="AI Arranger" onPress={() => setState({ panel: 'arranger' })}>
            <Sparkle size={16} />
            AI Arranger
          </Btn>
          <Btn accessibilityLabel="AI Songtext" onPress={openSongtext}>
            ✎ AI Songtext
          </Btn>
          <Btn kind="primary" accessibilityLabel={VOCAL.title} onPress={() => setOpen(true)}>
            <Sparkle size={16} color={C.accentInk} />
            {VOCAL.title}
          </Btn>
        </View>
      </View>
    );
  }

  const clone = async () => {
    if (!cloneFrom || cloneBusy) return;
    setCloneBusy(true);
    try {
      const v = await cloneVoice(cloneFrom, cloneName, consent, denoise);
      setVoices((x) => [...x, v]);
      pickVoice(v.id);
      setCloning(false);
      setCloneName('');
      setConsent(false);
      toast(`Stimme „${v.name}“ ist geklont und für die nächsten Vocals ausgewählt.`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setCloneBusy(false);
    }
  };
  const loadStock = async () => {
    if (stockBusy) return;
    setStockBusy(true);
    try {
      setStock(await listStockVoices());
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setStockBusy(false);
    }
  };
  const useStock = async (v: StockVoice) => {
    try {
      setVoices(await addStockVoice(v));
      pickVoice(v.id);
      toast(`ElevenLabs-Stimme „${v.name}“ ist für die nächsten Vocals ausgewählt.`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const dropVoice = async (v: Voice) => {
    try {
      await removeVoice(v.id);
      setVoices((x) => x.filter((y) => y.id !== v.id));
      if (voiceId === v.id) pickVoice(null);
      toast(v.kind === 'stock' ? `Stimme „${v.name}“ entfernt (bei ElevenLabs bleibt sie).` : `Stimme „${v.name}“ gelöscht.`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const styleCount = voiceId === null && gender ? 1 : 0;
  const boxW = Math.min(600, width - 24);
  const atBar = Math.floor(cursor);
  const existingTake = target ? takeAt(project, samples, target.id, atBar) : null;
  const spokenHere = voiceId && target ? (placed?.spoken && placed.trackId === target.id ? placed : spokenClip(project, samples, target.id, atBar)) : null;
  const fit = vocalFit(lyrics, bars, project.bpm);

  return (
    <View style={[s.wrap, { width: boxW, left: (width - boxW) / 2, bottom: (small ? 8 : 12) + inset }]}>
      <View style={s.prompt}>
        <View style={s.top}>
          <Chip variant="solid">
            <Wave size={14} color="#111" />
            {`Spur: ${targetName}`}
          </Chip>
          <Chip textStyle={[mono(), { fontSize: 12 }]}>{`ab ${formatBarPosition(Math.floor(cursor))}`}</Chip>
          {target && <VocalFxChip track={target} compact />}
          <View style={s.badge}>
            <Txt style={s.badgeText}>BETA</Txt>
          </View>
          <Spacer />
          <IconBtn onPress={() => setOpen(false)} accessibilityLabel="Schließen">
            <Close size={16} />
          </IconBtn>
        </View>
        {busy && <GeneratingStrip onCancel={cancel} />}
        <ScrollView style={{ maxHeight: Math.round(Math.min(height * 0.66, height - inset - 200)) }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        <View style={s.promptRow}>
          <TextInput
            style={[s.input, s.textarea]}
            multiline
            placeholder={`Beschreibe die Vocals, z. B. „dunkle Frauenstimme, Rave-Hook, hallig“`}
            placeholderTextColor={C.dim}
            value={prompt}
            onChangeText={setPrompt}
          />
          {(madeOnce || existingTake) && !busy && (
            <Chip variant="solid" accessibilityLabel={VOCAL.again} onPress={() => void submit()}>
              {VOCAL.again}
            </Chip>
          )}
          <Pressable accessibilityRole="button" style={[s.send, busy && { opacity: 0.4 }]} onPress={() => void submit()} disabled={busy} accessibilityLabel={VOCAL.generate}>
            {busy ? <ActivityIndicator size="small" color={C.accentInk} /> : <ArrowUp size={18} color={C.accentInk} />}
          </Pressable>
        </View>
        <View style={s.lyrics}>
          <TextInput
            style={[s.input, s.textInput, { minHeight: textHeight(lyrics), maxHeight: 280, textAlignVertical: 'top' }]}
            multiline
            placeholder={voiceId ? 'Text, den deine Stimme sprechen soll' : 'Text, der gesungen werden soll (optional)'}
            placeholderTextColor={C.dim}
            value={lyrics}
            onChangeText={(next) => writeLyrics(undoAfterEdit({ lyrics: lyricsRef.current, snapshot: beforeRef.current }, next))}
          />
          <View style={[s.row, { marginTop: 6 }]}>
            {lyrics.trim() !== '' && (
              <Chip variant="solid" accessibilityLabel="Text verbessern" onPress={() => void improveText()}>
                {improveBusy ? 'verbessert …' : '✦ Text verbessern'}
              </Chip>
            )}
            {beforeImprove !== null && (
              <Chip
                accessibilityLabel="Original"
                onPress={() => writeLyrics(undoRestore({ lyrics: lyricsRef.current, snapshot: beforeRef.current }))}
              >
                Original
              </Chip>
            )}
            {pendingShort && pendingShort.source === lyrics && (
              <Chip variant="solid" accessibilityLabel="Trotzdem übernehmen" onPress={acceptPending}>
                Trotzdem übernehmen
              </Chip>
            )}
            <Chip variant="ghost" onPress={openSongtext}>
              ✎ AI Songtext: Ideen, Text aus Vocals, Lyrics laden
            </Chip>
          </View>
          {improveLengthWarning(lyrics) && <Txt style={[s.small, { color: C.danger }]}>{improveLengthWarning(lyrics)}</Txt>}
          {pendingShort && pendingShort.source === lyrics && <Txt style={[s.small, { color: C.danger }]}>{pendingShort.warning}</Txt>}
          <ImproveVersions source={lyrics} versions={offer} arm={offerArm} onArm={setOfferArm} onTake={takeOffer} onDismiss={(v) => { setOfferArm(null); setOffer((list) => list.filter((x) => x !== v)); }} />
          {voiceId !== null && (lyrics.trim() || prompt.trim()).length > MAX_SPEAK_CHARS * 0.8 && (
            <Txt style={[s.small, (lyrics.trim() || prompt.trim()).length > MAX_SPEAK_CHARS && { color: C.danger }]}>
              {(lyrics.trim() || prompt.trim()).length > MAX_SPEAK_CHARS
                ? `Zu lang: ${(lyrics.trim() || prompt.trim()).length} von höchstens ${MAX_SPEAK_CHARS} Zeichen. Teile den Text in zwei Teile (die Stimme bleibt dieselbe).`
                : `${(lyrics.trim() || prompt.trim()).length} von ${MAX_SPEAK_CHARS} Zeichen`}
            </Txt>
          )}
          <Txt style={[s.small, { marginTop: 6 }, fit.tooLong && { color: C.danger }]}>{fit.hint}</Txt>
          {fit.warning && <Txt style={[s.small, { color: C.danger }]}>{fit.warning}</Txt>}
          {spokenHere && (
            <View style={s.row}>
              <Chip variant="solid" accessibilityLabel={VOCAL.fitIn} onPress={() => void fitSpoken(spokenHere.sampleId, spokenHere.clipId)}>
                {VOCAL.fitIn}
              </Chip>
            </View>
          )}
        </View>
        <View style={s.row}>
          {LENGTHS.map((l) => (
            <Chip key={l} variant={bars === l ? 'on' : 'ghost'} onPress={() => setBars(l)}>
              {`${l} Takte`}
            </Chip>
          ))}
          <Chip variant={vocalsOnly ? 'on' : 'ghost'} onPress={() => setVocalsOnly(!vocalsOnly)}>
            Nur Vocals
          </Chip>
        </View>
        <View style={s.row}>
          <Txt style={s.small}>Sprache:</Txt>
          <Chip variant={language === 'de' ? 'on' : 'ghost'} onPress={() => setLanguage(language === 'de' ? null : 'de')}>
            Deutsch
          </Chip>
          <Chip variant={language === 'es' ? 'on' : 'ghost'} onPress={() => setLanguage(language === 'es' ? null : 'es')}>
            Spanisch
          </Chip>
          <Chip variant={language === 'en' ? 'on' : 'ghost'} onPress={() => setLanguage(language === 'en' ? null : 'en')}>
            Englisch
          </Chip>
          <Chip variant={language === 'pt' ? 'on' : 'ghost'} onPress={() => setLanguage(language === 'pt' ? null : 'pt')}>
            Portugiesisch
          </Chip>
          <Chip variant={style === 'rap' ? 'on' : 'ghost'} onPress={() => pickStyle('rap')}>
            Rap
          </Chip>
          <Chip variant={style === 'spoken' ? 'on' : 'ghost'} onPress={() => pickStyle('spoken')}>
            Sprechen
          </Chip>
          {voiceId === null && (
            <Chip variant={style === 'sing' ? 'on' : 'ghost'} onPress={() => setStyle(style === 'sing' ? null : 'sing')}>
              Gesang
            </Chip>
          )}
        </View>
        <View style={s.row}>
          <Txt style={s.small}>Genre:</Txt>
          {GENRES.map((g) => (
            <Chip key={g.id} variant={genre === g.id ? 'on' : 'ghost'} onPress={() => setGenre(genre === g.id ? null : g.id)}>
              {g.label}
            </Chip>
          ))}
        </View>
        <View style={s.row}>
          <Txt style={s.small}>{`${VOCAL.voice}:`}</Txt>
          <Chip variant={voiceId === null ? 'on' : 'ghost'} onPress={() => pickVoice(null)}>
            {VOCAL.voiceAi}
          </Chip>
          {voices.map((v) => (
            <Chip key={v.id} variant={voiceId === v.id ? 'on' : 'ghost'} onPress={() => pickVoice(v.id)}>
              {v.name}
            </Chip>
          ))}
        </View>
        <View style={s.row}>
          <Txt style={s.small}>Preset:</Txt>
          <Pressable style={s.drop} onPress={() => setMenu(!menu)} accessibilityLabel="Preset wählen">
            <Txt style={s.dropText} numberOfLines={1}>
              {[...FACTORY_PRESETS, ...presets].find((p) => p.id === presetId)?.name ?? 'Preset wählen'}
            </Txt>
            <Txt style={s.dropArrow}>{menu ? '▴' : '▾'}</Txt>
          </Pressable>
          <Chip variant={saving ? 'on' : 'ghost'} onPress={() => setSaving(!saving)}>
            ＋ Speichern
          </Chip>
        </View>
        {menu && (
          <View style={s.menu}>
            <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled>
              <Txt style={s.menuHead}>Vorlagen</Txt>
              {FACTORY_PRESETS.map((p) => (
                <Pressable
                  key={p.id}
                  style={[s.menuItem, presetId === p.id && s.menuItemOn]}
                  onPress={() => {
                    loadPreset(p);
                    setMenu(false);
                  }}
                >
                  <Txt style={[s.menuText, presetId === p.id && { color: C.accentInk }]}>{p.name}</Txt>
                </Pressable>
              ))}
              <Txt style={s.menuHead}>Meine Presets</Txt>
              {presets.length === 0 && <Txt style={[s.small, { paddingHorizontal: 12, paddingVertical: 6 }]}>noch keine gespeichert: stell alles ein und tippe auf „＋ Speichern“</Txt>}
              {presets.map((p) => (
                <View key={p.id} style={[s.menuItem, { flexDirection: 'row', alignItems: 'center' }, presetId === p.id && s.menuItemOn]}>
                  <Pressable
                    style={{ flex: 1 }}
                    onPress={() => {
                      loadPreset(p);
                      setMenu(false);
                    }}
                  >
                    <Txt style={[s.menuText, presetId === p.id && { color: C.accentInk }]}>{p.name}</Txt>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Preset ${p.name} löschen`}
                    onPress={() => {
                      storePresets(removePreset(presets, p.id));
                      if (presetId === p.id) setPresetId(null);
                    }}
                  >
                    <Txt style={[s.menuText, { paddingLeft: 12 }]}>✕</Txt>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          </View>
        )}
        {saving && (
          <View style={s.row}>
            <TextInput style={[s.input, s.textInput]} placeholder="Name des Presets, z. B. Rave-Hook deutsch" placeholderTextColor={C.dim} value={presetName} onChangeText={setPresetName} onSubmitEditing={savePreset} />
            <Btn kind="primary" onPress={savePreset} disabled={!presetName.trim()}>
              Speichern
            </Btn>
          </View>
        )}
        <View style={s.tabs}>
          {SECTIONS.map((x) => (
            <Pressable
              key={x.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: section === x.id }}
              onPress={() => setSection(section === x.id ? null : x.id)}
              style={[s.tab, section === x.id && s.tabOn]}
            >
              <Txt numberOfLines={1} style={[s.tabText, section === x.id && { color: C.accentInk }]}>
                {x.id === 'voice' ? (voiceId ? voices.find((v) => v.id === voiceId)?.name ?? x.label : x.label) : x.label}
              </Txt>
              {x.id === 'style' && styleCount > 0 && <Txt style={[s.tabCount, section === x.id && { color: C.accentInk }]}>{styleCount}</Txt>}
              <Txt style={[s.tabText, section === x.id && { color: C.accentInk }]}>{section === x.id ? '▴' : '▾'}</Txt>
            </Pressable>
          ))}
        </View>
        {section === 'style' && voiceId === null && (
          <View style={s.row}>
            <Txt style={s.small}>Art:</Txt>
            <Chip variant={gender === 'male' ? 'on' : 'ghost'} onPress={() => setGender(gender === 'male' ? null : 'male')}>
              Männlich
            </Chip>
            <Chip variant={gender === 'female' ? 'on' : 'ghost'} onPress={() => setGender(gender === 'female' ? null : 'female')}>
              Weiblich
            </Chip>
          </View>
        )}
        {section === 'voice' && (
          <>
            <View style={s.row}>
              <Chip variant={cloning ? 'on' : 'ghost'} onPress={() => setCloning(!cloning)}>
                ＋ Stimme klonen
              </Chip>
              <Chip variant={stock ? 'on' : 'ghost'} onPress={() => (stock ? setStock(null) : void loadStock())}>
                {stockBusy ? 'lädt …' : 'ElevenLabs-Stimmen'}
              </Chip>
              {voiceId !== null && (
                <Chip onPress={() => void dropVoice(voices.find((v) => v.id === voiceId)!)}>{voices.find((v) => v.id === voiceId)?.kind === 'stock' ? 'Stimme entfernen' : 'Stimme löschen'}</Chip>
              )}
            </View>
            {stock && (
              <View style={s.row}>
                {stockChoices(stock, voices).length === 0 && <Txt style={s.small}>Keine weiteren ElevenLabs-Stimmen gefunden.</Txt>}
                {stockChoices(stock, voices).map((v) => (
                  <Chip key={v.id} onPress={() => void useStock(v)}>
                    {v.info ? `${v.name} · ${v.info}` : v.name}
                  </Chip>
                ))}
              </View>
            )}
            {voiceId !== null && (
              <View style={s.row}>
                <Txt style={s.small}>{VOCAL.voiceHint}</Txt>
              </View>
            )}
            {voiceId !== null && (
              <KnobRow>
                <Knob label="Tempo" value={speed} min={0.7} max={1.2} step={0.05} reset={1} format={(v) => `${v.toFixed(2)}x`} onChange={setSpeed} />
                <Knob label="Ausdruck" value={expression} min={0} max={1} step={0.05} reset={0} format={(v) => `${Math.round(v * 100)} %`} onChange={setExpression} />
                <Knob label="Ähnlichkeit" value={similarity} min={0} max={1} step={0.05} reset={0.9} format={(v) => `${Math.round(v * 100)} %`} onChange={setSimilarity} />
                <Knob label="Ruhe" value={stability} min={0} max={MAX_CALM} step={0.05} reset={0.5} format={(v) => `${Math.round(v * 100)} %`} onChange={setStability} />
              </KnobRow>
            )}
            {voiceId !== null && (
              <View style={s.row}>
                <Chip variant={seed !== null ? 'on' : 'ghost'} onPress={() => setSeed(seed === null ? Math.floor(Math.random() * 1_000_000) : null)}>
                  {seed !== null ? `Take fixiert (#${seed})` : 'Take fixieren'}
                </Chip>
                {seed !== null && <Chip onPress={() => setSeed(Math.floor(Math.random() * 1_000_000))}>Neuer Take</Chip>}
                <Txt style={s.small}>Gleicher Text und gleiche Regler ergeben mit fixiertem Take dieselbe Sprechweise.</Txt>
              </View>
            )}
            {cloning && (
              <View style={s.lyrics}>
                <Txt style={s.small}>Wähle eine Aufnahme aus der Library: eine eigene Aufnahme, ein hochgeladenes iPhone-Sprachmemo oder eine mp3 (egal in welcher Kategorie, die neuesten stehen oben, mit dem Suchfeld findest du den Rest). Je mehr saubere Stimme, desto besser: am besten eine bis zwei Minuten, es werden höchstens die ersten 80 Sekunden verwendet.</Txt>
                <Txt style={[s.small, { marginTop: 8 }]}>Oder jetzt direkt aufnehmen: sprich oder sing etwa eine Minute klar ins Mikrofon (ruhiger Raum, nicht zu nah, ohne Musik im Hintergrund). Die Aufnahme wird gleich als Quelle ausgewählt.</Txt>
                <View style={s.row}>
                  <RecordButton
                    hidePlace
                    onSaved={(x) => {
                      setCloneFrom(x.id);
                      if (!cloneName.trim()) setCloneName('Meine Stimme');
                    }}
                  />
                </View>
                <SamplePicker samples={samples} value={cloneFrom} onChange={setCloneFrom} />
                <TextInput style={[s.input, s.textInput, { marginTop: 8 }]} placeholder="Name der Stimme" placeholderTextColor={C.dim} value={cloneName} onChangeText={setCloneName} />
                <View style={s.row}>
                  <Chip variant={consent ? 'on' : 'ghost'} onPress={() => setConsent(!consent)}>
                    {consent ? '✓ ' : ''}Ich darf diese Stimme verwenden (meine eigene oder mit Erlaubnis)
                  </Chip>
                </View>
                <View style={s.row}>
                  <Chip variant={denoise ? 'on' : 'ghost'} onPress={() => setDenoise(!denoise)}>
                    {denoise ? '✓ ' : ''}Hintergrundrauschen entfernen (nur bei verrauschter Aufnahme)
                  </Chip>
                </View>
                <View style={s.row}>
                  <Btn kind="primary" onPress={() => void clone()} disabled={!cloneFrom || !cloneName.trim() || !consent || cloneBusy}>
                    {cloneBusy ? 'klont …' : 'Stimme klonen'}
                  </Btn>
                </View>
              </View>
            )}
          </>
        )}
        </ScrollView>
      </View>
    </View>
  );
}

/** A multiline field shows every line of its text: about 20 px per line (min 3 lines), grown with the text. */
const textHeight = (text: string) => Math.max(3, text.split('\n').length) * 20 + 8;

const s = StyleSheet.create({
  fab: { position: 'absolute', right: 14, bottom: 14, zIndex: 6 },
  fabSm: { right: 10, bottom: 10, flexDirection: 'row', gap: 8, alignItems: 'center' },
  fabRound: {
    height: 44,
    minWidth: 44,
    borderRadius: 22,
    paddingHorizontal: 12,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(31,31,35,0.94)',
    borderWidth: 1,
    borderColor: '#34343a',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 12,
  },
  fabMain: { backgroundColor: C.accent, borderColor: C.accent },
  wrap: { position: 'absolute', zIndex: 6 },
  prompt: {
    backgroundColor: 'rgba(24,24,27,0.96)',
    borderWidth: 1,
    borderColor: '#34343a',
    borderRadius: 18,
    paddingTop: 10,
    paddingHorizontal: 12,
    paddingBottom: 12,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 25,
    shadowOffset: { width: 0, height: 20 },
    elevation: 12,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  badge: { borderWidth: 1, borderColor: '#ff4d7d', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  badgeText: { fontSize: 10, ...font(700), color: '#ff4d7d' },
  promptRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, color: C.text, ...font(400), fontSize: 14, padding: 0, outlineWidth: 0 },
  // Browser defaults the original inherits: textarea padding 2px, rows=2; input padding 1px 2px.
  textarea: { height: 38, padding: 2, lineHeight: 17 },
  textInput: { paddingVertical: 1, paddingHorizontal: 2 },
  send: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  lyrics: { borderTopWidth: 1, borderTopColor: C.line, marginTop: 8, paddingTop: 8 },
  idea: { borderTopWidth: 1, borderTopColor: C.line, marginTop: 8, paddingTop: 8 },
  ideaTitle: { color: C.accent, fontSize: 12, ...font(700) },
  ideaLines: { color: C.text, fontSize: 13, lineHeight: 18, marginTop: 2 },
  drop: { flex: 1, minWidth: 180, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#1d1d22', borderWidth: 1, borderColor: '#34343a', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  dropText: { color: C.text, fontSize: 13, ...font(600), flexShrink: 1 },
  dropArrow: { color: C.accent, fontSize: 12, marginLeft: 8 },
  menu: { backgroundColor: '#1d1d22', borderWidth: 1, borderColor: '#34343a', borderRadius: 12, marginTop: 6, overflow: 'hidden' },
  menuHead: { color: C.muted, fontSize: 10, ...font(700), textTransform: 'uppercase', letterSpacing: 1, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 2 },
  menuItem: { paddingHorizontal: 12, paddingVertical: 9 },
  menuItemOn: { backgroundColor: C.accent },
  menuText: { color: C.text, fontSize: 13 },
  tabs: { flexDirection: 'row', gap: 6, marginTop: 10 },
  tab: { flex: 1, minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 8, borderRadius: 10, backgroundColor: '#1d1d22', borderWidth: 1, borderColor: '#34343a' },
  tabOn: { backgroundColor: C.accent, borderColor: C.accent },
  tabText: { color: C.text, fontSize: 12, ...font(600), flexShrink: 1 },
  tabCount: { color: C.accent, fontSize: 11, ...font(700) },
  small: { color: C.muted, fontSize: 11, lineHeight: 15 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 },
  progress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#1d1d22',
    borderWidth: 1,
    borderColor: C.accent,
    minWidth: 260,
  },
  progressText: { color: C.text, flex: 1, fontSize: 13, ...font(600) },
});
