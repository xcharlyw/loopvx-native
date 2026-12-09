import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { C, font } from '../constants/theme';
import { uid } from '../lib/project';
import { errorText, setState, toast, useStore } from '../lib/store';
import { db } from '../storage/db';
import { GENRES, improveLengthWarning, improveLyrics, prepareTake, requestLyrics, undoAfterEdit, undoAfterImprove, undoRestore, type Genre, type LyricIdea, type TextVersion } from '../lib/lyrics';
import { MAX_TRAINING, inspirationOf, lyricsFromFile, removeSongText, titleFromText, upsertSongText, type SongText } from '../lib/songTexts';
import {
  SONGTEXT_DRAFT_KEY,
  appendWork,
  buildVocalDraft,
  confirmOverwrite,
  hasBefore,
  ideaPart,
  ideasPerRound,
  lineCount,
  replaceWork,
  restoreBefore,
  sanitizeDraft,
  songtextDraft,
  structureCount,
  type Lang,
  type WorkBefore,
  type WorkState,
} from '../lib/songtext';
import { extendPart, lyricLines, parseParts, replacePart } from '../lib/songParts';
import { pickFile } from '../lib/samples';
import { listSongTextFiles, readSongTextFile, saveSongTextToDrive } from '../lib/songFiles';
import type { DriveFile } from '../lib/drive';
import { transcribeSample } from '../lib/transcribe';
import { syncSongTexts } from '../lib/songTextSync';
import { getSession } from '../lib/supabase';
import { confirmDestructive } from './confirm';
import { useSmall } from './hooks';
import { ImproveVersions } from './ImproveVersions';
import { Btn, Chip, Section, Txt } from './kit';
import { RecordButton } from './RecordButton';
import { SamplePicker } from './SamplePicker';
import { Sheet } from './Sheet';

const LANGS: { id: Lang; label: string }[] = [
  { id: 'de', label: 'Deutsch' },
  { id: 'en', label: 'Englisch' },
  { id: 'es', label: 'Spanisch' },
  { id: 'pt', label: 'Portugiesisch' },
];

type Source = 'vocals' | 'file' | null;

/** What the tool holds while it is closed (the panel unmounts): reopening it shows the same text and ideas. */
const memo = {
  text: '',
  title: '',
  theme: '',
  language: 'de' as Lang,
  genre: null as Genre | null,
  gender: null as 'male' | 'female' | null,
  style: null as 'rap' | 'spoken' | 'sing' | null,
  vocalsOnly: true,
  lines: 4 as 4 | 8 | 16,
  ideas: [] as LyricIdea[],
  versions: [] as TextVersion[],
  /** The working text before the first "Übernehmen" of a version ("Original" brings it back). */
  original: null as string | null,
  /** Style prompt of the idea last written into the text. Not guessed from a line. */
  ideaPrompt: null as string | null,
  /** The text before the last overwrite ("Davor"). One step. */
  before: null as WorkBefore | null,
  /** Songaufbau: ideas come back as [Strophe] / [Hook] / [Break]. */
  structure: false,
};

/** Set once the kv draft has been read, so a reload does not save the empty memo over it. */
let draftReady = false;
/** The user edited before that read finished. */
let draftDirty = false;
/** Applying the saved draft must not count as an edit. */
let applyingSaved = false;

function useMemo<K extends keyof typeof memo>(key: K): [(typeof memo)[K], (v: (typeof memo)[K]) => void] {
  const [v, setV] = useState(memo[key]);
  return [
    v,
    (x) => {
      memo[key] = x;
      if (!applyingSaved) draftDirty = true;
      setV(x);
    },
  ];
}

/**
 * AI Songtext (Karl: "split it out of AI Vocals, better for the overview"): write the song text here, then send it to AI Vocals.
 * One working text with a title; Gemini's hook ideas (Übernehmen = replace, Anhängen = add as the next part), text from a recorded
 * or library vocal (Gemini transcription), a text file or Google Drive (LOOPVX/Songtexte), and the saved song texts with the
 * inspiration switch for the ideas.
 */
export function SongtextPanel() {
  const small = useSmall();
  const samples = useStore((st) => st.samples);
  const [text, setText] = useMemo('text');
  const [title, setTitle] = useMemo('title');
  const [theme, setTheme] = useMemo('theme');
  const [language, setLanguage] = useMemo('language');
  const [genre, setGenre] = useMemo('genre');
  const [gender, setGender] = useMemo('gender');
  const [style, setStyle] = useMemo('style');
  const [vocalsOnly, setVocalsOnly] = useMemo('vocalsOnly');
  const [lines, setLines] = useMemo('lines');
  const [ideas, setIdeas] = useMemo('ideas');
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [versions, setVersions] = useMemo('versions');
  const [original, setOriginal] = useMemo('original');
  const [ideaPrompt, setIdeaPrompt] = useMemo('ideaPrompt');
  const [before, setBefore] = useMemo('before');
  const [structure, setStructure] = useMemo('structure');
  const [improveBusy, setImproveBusy] = useState(false);
  const [partBusy, setPartBusy] = useState<number | null>(null);
  const [hydrated, setHydrated] = useState(draftReady);
  const live = useRef<WorkState>({ text, title, prompt: ideaPrompt, before });
  live.current = { text, title, prompt: ideaPrompt, before };
  // Index of the shorter version whose "Übernehmen" is armed ("Trotzdem übernehmen").
  const [arm, setArm] = useState<number | null>(null);
  const [songTexts, setSongTexts] = useState<SongText[]>([]);
  const [inspo, setInspo] = useState<string[]>([]);
  const [source, setSource] = useState<Source>(null);
  const [tSource, setTSource] = useState<string | null>(null);
  const [tBusy, setTBusy] = useState(false);
  const [driveTexts, setDriveTexts] = useState<DriveFile[] | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);

  useEffect(() => {
    if (draftReady) {
      setHydrated(true);
      return;
    }
    let cancel = false;
    void db.getKv<unknown>(SONGTEXT_DRAFT_KEY).then((raw) => {
      if (cancel) return;
      const saved = sanitizeDraft(raw);
      if (!draftDirty && saved) {
        applyingSaved = true;
        setText(saved.text);
        setTitle(saved.title);
        setIdeaPrompt(saved.prompt);
        setBefore(saved.before);
        applyingSaved = false;
      }
      draftReady = true;
      setHydrated(true);
    });
    return () => {
      cancel = true;
    };
    // once per mount: the setters above are the ones from this render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    void db.setKv(SONGTEXT_DRAFT_KEY, songtextDraft({ text, title, prompt: ideaPrompt, before }));
  }, [hydrated, text, title, ideaPrompt, before]);

  useEffect(() => {
    void Promise.all([db.getKv<SongText[]>('songTexts'), db.getKv<string[]>('inspoIds')]).then(([list, ids]) => {
      setSongTexts(list ?? []);
      setInspo((ids ?? []).filter((id) => (list ?? []).some((t) => t.id === id)));
      // the texts saved in the Ableton Bridge come in too
      void syncSongTexts(list ?? [], [], ids ?? []).then((merged) => {
        if (merged.length === (list ?? []).length) return;
        setSongTexts(merged);
        void db.setKv('songTexts', merged);
      });
    });
  }, []);

  const storeTexts = (list: SongText[], ids: string[]) => {
    const removed = songTexts.filter((t) => !list.some((x) => x.id === t.id)).map((t) => t.id);
    void syncSongTexts(list, removed, ids);
    setSongTexts(list);
    setInspo(ids);
    void db.setKv('songTexts', list);
    void db.setKv('inspoIds', ids);
  };
  const toggleInspo = (id: string) => storeTexts(songTexts, inspo.includes(id) ? inspo.filter((x) => x !== id) : [...inspo, id]);
  /** A new working text. Versions and "Original" belonged to the text it replaced. */
  const commit = (next: WorkState) => {
    setText(next.text);
    setTitle(next.title);
    setIdeaPrompt(next.prompt);
    setBefore(next.before);
    setVersions([]);
    setOriginal(null);
    setArm(null);
  };
  /** Leeren and every overwrite ask first. "Davor" keeps the text this replaced. */
  const replace = async (next: { text: string; title?: string; prompt?: string | null }) => {
    const cur = live.current;
    if (confirmOverwrite(cur.text, next.text)) {
      const emptying = !next.text.trim();
      const ok = await confirmDestructive(emptying ? 'Songtext leeren?' : 'Songtext ersetzen?', 'Der jetzige Text bleibt über „Davor“ erreichbar.', emptying ? 'Leeren' : 'Ersetzen');
      if (!ok) return false;
    }
    const latest = live.current;
    const applied = replaceWork(latest, next);
    if (applied !== latest) commit(applied);
    return true;
  };

  // endless ideas: every round asks for new ones and tells Gemini which titles it already showed
  const moreIdeas = async (fresh: boolean) => {
    if (ideasBusy) return;
    if (!(await getSession())) {
      toast('Bitte zuerst mit Google anmelden.');
      setState({ panel: 'projects' });
      return;
    }
    setIdeasBusy(true);
    try {
      const list = await requestLyrics({
        theme,
        language,
        ...(gender ? { gender } : {}),
        ...(style ? { style } : {}),
        ...(genre ? { genre } : {}),
        ...(inspo.length ? { inspiration: inspirationOf(songTexts, inspo) } : {}),
        vocalsOnly,
        lines,
        count: structure ? structureCount(lines) : ideasPerRound(lines),
        ...(structure ? { structure: true } : {}),
        avoid: (fresh ? [] : ideas).map((i) => i.title),
      });
      setIdeas(fresh ? list : [...ideas, ...list]);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setIdeasBusy(false);
    }
  };
  // issue #122: three better rhymed, tighter versions of the working text (same meaning, language and parts)
  const improve = async () => {
    if (improveBusy || !text.trim()) return;
    setImproveBusy(true);
    try {
      const list = await improveLyrics(text, { language, ...(style ? { style } : {}), genre, ...(inspo.length ? { inspiration: inspirationOf(songTexts, inspo) } : {}) });
      setArm(null);
      setVersions(list);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setImproveBusy(false);
    }
  };
  /** Nochmal replaces one part (after a confirm); Verlängern appends four lines. Both land on "Davor". */
  const redoPart = async (index: number, extend: boolean) => {
    if (partBusy !== null) return;
    const parts = parseParts(live.current.text);
    const part = parts[index];
    if (!part) return;
    if (!extend) {
      const ok = await confirmDestructive(`${part.name} ersetzen?`, 'Der jetzige Teil bleibt über „Davor“ erreichbar.', 'Nochmal');
      if (!ok) return;
    }
    if (!(await getSession())) {
      toast('Bitte zuerst mit Google anmelden.');
      setState({ panel: 'projects' });
      return;
    }
    const source = live.current.text;
    setPartBusy(index);
    try {
      const list = await requestLyrics({
        theme,
        language,
        ...(gender ? { gender } : {}),
        ...(style ? { style } : {}),
        ...(genre ? { genre } : {}),
        ...(inspo.length ? { inspiration: inspirationOf(songTexts, inspo) } : {}),
        vocalsOnly,
        lines: extend ? 4 : Math.min(16, Math.max(2, part.lines.length)),
        count: 1,
        part: part.name,
        extend,
        partLines: part.lines,
      });
      const fresh = lyricLines(list[0]?.lines ?? []);
      if (fresh.length < 2) throw new Error('Der Teil kam leer zurück, bitte nochmal.');
      if (live.current.text !== source) {
        toast('Der Text hat sich geändert, der Teil wurde nicht eingesetzt.');
        return;
      }
      const nextText = extend ? extendPart(source, index, fresh) : replacePart(source, index, fresh);
      commit(replaceWork(live.current, { text: nextText }));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setPartBusy(null);
    }
  };
  const takeVersion = (v: TextVersion, confirmed: boolean) => {
    const take = prepareTake(text, v.lines, confirmed);
    if (!take.ok) {
      toast(take.warning, 'error');
      return;
    }
    const state = undoAfterImprove({ lyrics: text, snapshot: original }, take.text);
    setText(state.lyrics);
    setOriginal(state.snapshot);
    setArm(null);
    setVersions(versions.filter((x) => x !== v));
  };

  const toText = async () => {
    if (!tSource || tBusy) return;
    setTBusy(true);
    try {
      const r = await transcribeSample(tSource);
      const t = r.lines.join('\n');
      if (!(await replace({ text: t, title: titleFromText(t), prompt: null }))) return;
      if (r.language === 'de' || r.language === 'en' || r.language === 'es' || r.language === 'pt') setLanguage(r.language);
      toast(`${r.lines.length} Zeilen erkannt: prüf den Text kurz, bevor du ihn speicherst.`);
      // also kept as a text file in Drive (LOOPVX / Songtexte), "Aus Google Drive" lists it
      void saveSongTextToDrive(titleFromText(t), t).then(
        (name) => toast(`„${name}“ liegt in Google Drive unter LOOPVX / Songtexte.`),
        () => undefined,
      );
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setTBusy(false);
    }
  };
  const loadFile = async () => {
    try {
      const f = await pickFile();
      if (!f) return;
      if (f.data.byteLength > 512_000) throw new Error('Die Datei ist zu groß für einen Songtext (max. 500 KB).');
      const r = lyricsFromFile(f.name, new TextDecoder().decode(f.data));
      if (!r.text) throw new Error('In der Datei steht kein Text. Nimm eine .txt- oder .lrc-Datei.');
      if (!(await replace({ text: r.text, title: r.title, prompt: null }))) return;
      toast(`„${r.title}“ geladen: ${lineCount(r.text)} Zeilen.`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const showDriveTexts = async () => {
    if (driveBusy) return;
    setDriveBusy(true);
    try {
      setDriveTexts(await listSongTextFiles());
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setDriveBusy(false);
    }
  };
  const loadDriveText = async (f: DriveFile) => {
    if (driveBusy) return;
    setDriveBusy(true);
    try {
      const r = lyricsFromFile(f.name, await readSongTextFile(f.id));
      if (!r.text) throw new Error('In der Datei steht kein Text.');
      if (!(await replace({ text: r.text, title: r.title, prompt: null }))) return;
      setDriveTexts(null);
      toast(`„${r.title}“ geladen: ${lineCount(r.text)} Zeilen.`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setDriveBusy(false);
    }
  };
  const saveToDrive = async () => {
    if (!text.trim() || driveBusy) return;
    setDriveBusy(true);
    try {
      const name = await saveSongTextToDrive(title.trim() || titleFromText(text), text);
      setDriveTexts(null);
      toast(`„${name}“ liegt in Google Drive unter LOOPVX / Songtexte.`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setDriveBusy(false);
    }
  };
  const saveText = () => {
    if (!text.trim()) return;
    const item: SongText = { id: uid(), title: title.trim() || titleFromText(text), text: text.trim(), language, addedAt: Date.now() };
    const list = upsertSongText(songTexts, item);
    const saved = list.find((t) => t.title.toLowerCase() === item.title.toLowerCase());
    storeTexts(list, saved && !inspo.includes(saved.id) ? [...inspo, saved.id] : inspo);
    toast(`Songtext „${item.title}“ gespeichert und als Inspiration eingeschaltet.`);
  };
  const [trainTitle, setTrainTitle] = useState('');
  const [trainText, setTrainText] = useState('');
  /** "Dein Stil trainieren": the pasted example becomes a saved song text with the inspiration switch on. */
  const saveTraining = () => {
    const body = trainText
      .split('\n')
      .map((l) => l.trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!body) return;
    const item: SongText = { id: uid(), title: trainTitle.trim() || titleFromText(body), text: body, language, addedAt: Date.now() };
    const list = upsertSongText(songTexts, item);
    const saved = list.find((t) => t.title.toLowerCase() === item.title.toLowerCase());
    storeTexts(list, saved && !inspo.includes(saved.id) ? [...inspo, saved.id] : inspo);
    setTrainTitle('');
    setTrainText('');
    toast(`„${item.title}“ trainiert: die nächsten Ideen reimen und klingen in diesem Stil.`);
  };
  const toVocals = () => {
    if (!text.trim()) return;
    const draft = buildVocalDraft({ text, prompt: ideaPrompt, language, genre, gender, style, bars: lines, n: 0 });
    setState((st) => ({
      vocalDraft: { ...draft, n: (st.vocalDraft?.n ?? 0) + 1 },
      vocalsOpen: true,
      panel: small ? 'none' : st.panel,
    }));
    toast('Songtext liegt in AI Vocals: Stimme wählen und generieren.');
  };

  const editorEmpty = !text.trim();
  const ideasSection = (
      <Section title="Text-Ideen (Gemini)">
        <View style={s.row}>
          <TextInput style={[s.input, { flex: 1, minWidth: 180 }]} placeholder="Thema (optional), z. B. Hitze, Nacht, Kontrolle" placeholderTextColor={C.dim} value={theme} onChangeText={setTheme} onSubmitEditing={() => void moreIdeas(true)} />
          <Btn kind="primary" onPress={() => void moreIdeas(true)} disabled={ideasBusy}>
            {ideasBusy ? 'denkt …' : 'Ideen'}
          </Btn>
          {ideas.length > 0 && (
            <Btn onPress={() => void moreIdeas(false)} disabled={ideasBusy}>
              Mehr Ideen
            </Btn>
          )}
        </View>
        <View style={s.row}>
          <Txt style={s.small}>Sprache:</Txt>
          {LANGS.map((l) => (
            <Chip key={l.id} variant={language === l.id ? 'on' : 'ghost'} onPress={() => setLanguage(l.id)}>
              {l.label}
            </Chip>
          ))}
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
          <Txt style={s.small}>Stimme:</Txt>
          <Chip variant={gender === 'female' ? 'on' : 'ghost'} onPress={() => setGender(gender === 'female' ? null : 'female')}>
            Weiblich
          </Chip>
          <Chip variant={gender === 'male' ? 'on' : 'ghost'} onPress={() => setGender(gender === 'male' ? null : 'male')}>
            Männlich
          </Chip>
          {(['rap', 'spoken', 'sing'] as const).map((x) => (
            <Chip key={x} variant={style === x ? 'on' : 'ghost'} onPress={() => setStyle(style === x ? null : x)}>
              {x === 'rap' ? 'Rap' : x === 'spoken' ? 'Sprechen' : 'Gesang'}
            </Chip>
          ))}
        </View>
        <View style={s.row}>
          <Txt style={s.small}>Länge:</Txt>
          {([4, 8, 16] as const).map((n) => (
            <Chip key={n} variant={lines === n ? 'on' : 'ghost'} onPress={() => setLines(n)}>
              {`${n} Zeilen`}
            </Chip>
          ))}
          <Chip variant={vocalsOnly ? 'on' : 'ghost'} onPress={() => setVocalsOnly(!vocalsOnly)}>
            Stil nur Stimme
          </Chip>
          <Chip variant={structure ? 'on' : 'ghost'} accessibilityLabel="Songaufbau" onPress={() => setStructure(!structure)}>
            Songaufbau
          </Chip>
        </View>
        {structure && <Txt style={s.small}>Songaufbau: [Strophe] in dieser Länge, dann [Hook] und [Break]. An jedem Teil im Text: Nochmal oder Verlängern.</Txt>}
        {inspo.length > 0 && (
          <Txt style={[s.small, { marginTop: 6 }]}>{`Training: ${Math.min(inspo.length, MAX_TRAINING)} Beispiel${inspo.length === 1 ? '' : 'e'} an (Gemini lernt Reime und Stil, kopiert keine Zeilen)`}</Txt>
        )}
        {ideas.map((i) => (
          <View key={i.title + i.lines[0]} style={s.card}>
            <Txt style={s.cardTitle}>{`${i.title}${i.genre ? ` · ${i.genre}` : ''}${i.rhyme ? ` · Reim ${i.rhyme}` : ''}`}</Txt>
            <Txt style={s.cardLines}>{i.lines.join('\n')}</Txt>
            <View style={s.row}>
              <Chip variant="solid" onPress={() => void replace({ text: ideaPart(i, false), title: title || i.title, prompt: i.stylePrompt })}>
                Übernehmen
              </Chip>
              <Chip onPress={() => commit(appendWork(live.current, ideaPart(i, false), title || i.title, i.stylePrompt))}>Anhängen</Chip>
              <Chip onPress={() => setIdeas(ideas.filter((x) => x !== i))}>Weg</Chip>
            </View>
          </View>
        ))}
      </Section>
  );

  return (
    <Sheet title="AI Songtext">
      {editorEmpty && ideasSection}
      <Section title="Dein Songtext">
        <TextInput style={[s.input, { marginBottom: 6 }]} placeholder="Titel" placeholderTextColor={C.dim} value={title} onChangeText={setTitle} />
        <TextInput
          style={[s.input, s.area, { minHeight: Math.max(120, Math.min(420, Math.max(6, text.split('\n').length) * 20 + 10)) }]}
          multiline
          placeholder={'Schreib hier deinen Text, oder hol dir unten Ideen, Text aus Vocals oder eine Datei.\nLeerzeile = neuer Teil (Hook, Strophe …).'}
          placeholderTextColor={C.dim}
          value={text}
          onChangeText={(next) => {
            const state = undoAfterEdit({ lyrics: text, snapshot: original }, next);
            setText(state.lyrics);
            setOriginal(state.snapshot);
            if (state.lyrics !== text) setArm(null);
          }}
        />
        <Txt style={[s.small, improveLengthWarning(text) ? { color: C.danger } : null]}>{improveLengthWarning(text) ?? (text.trim() ? `${lineCount(text)} Zeilen · ${text.trim().length} Zeichen` : 'noch leer')}</Txt>
        {parseParts(text).map((p, i) => (
          <View key={`${p.name}-${i}`} style={s.row}>
            <Txt style={[s.small, { minWidth: 130, marginTop: 0 }]}>{`${p.name} · ${p.lines.length} ${p.lines.length === 1 ? 'Zeile' : 'Zeilen'}`}</Txt>
            <Chip accessibilityLabel={`${p.name} nochmal`} onPress={() => void redoPart(i, false)}>
              {partBusy === i ? '…' : 'Nochmal'}
            </Chip>
            <Chip accessibilityLabel={`${p.name} verlängern`} onPress={() => void redoPart(i, true)}>
              Verlängern
            </Chip>
          </View>
        ))}
        <View style={s.row}>
          <Btn kind="primary" onPress={toVocals} disabled={!text.trim()}>
            In AI Vocals
          </Btn>
          <Chip variant="solid" onPress={saveText}>
            Als Songtext speichern
          </Chip>
          <Chip onPress={() => void saveToDrive()}>{driveBusy ? 'speichert …' : 'In Google Drive speichern'}</Chip>
          {text !== '' && (
            <Chip accessibilityLabel="Leeren" onPress={() => void replace({ text: '', title: '', prompt: null })}>
              Leeren
            </Chip>
          )}
          {hasBefore({ text, title, prompt: ideaPrompt, before }) && (
            <Chip accessibilityLabel="Davor" onPress={() => commit(restoreBefore(live.current))}>
              Davor
            </Chip>
          )}
        </View>
        <View style={s.row}>
          <Btn accessibilityLabel="Text verbessern" onPress={() => void improve()} disabled={!text.trim() || improveBusy}>
            {improveBusy ? 'verbessert …' : '✦ Text verbessern'}
          </Btn>
          {original !== null && (
            <Chip
              accessibilityLabel="Original"
              onPress={() => {
                const state = undoRestore({ lyrics: text, snapshot: original });
                setText(state.lyrics);
                setOriginal(state.snapshot);
              }}
            >
              Original
            </Chip>
          )}
          <Txt style={[s.small, { flex: 1, minWidth: 160 }]}>Gemini reimt sauberer und strafft den Rhythmus, Inhalt und Sprache bleiben.</Txt>
        </View>
        <ImproveVersions
          source={text}
          versions={versions}
          arm={arm}
          onArm={setArm}
          onTake={takeVersion}
          onDismiss={(v) => {
            setArm(null);
            setVersions(versions.filter((x) => x !== v));
          }}
        />
      </Section>

      {!editorEmpty && ideasSection}

      <Section title={`Dein Stil trainieren${inspo.length ? ` (${Math.min(inspo.length, MAX_TRAINING)}/${MAX_TRAINING})` : ''}`}>
        <Txt style={s.small}>
          {`Füg Songtexte ein, die dir gefallen, z. B. vier Zeilen mit Reim am Ende. Gemini schreibt die Ideen dann im selben Stil: gleiches Reimschema, Zeilenlänge und Ton, aber eigene Zeilen. Bis zu ${MAX_TRAINING} Beispiele zählen, die neuesten zuerst.`}
        </Txt>
        <TextInput value={trainTitle} onChangeText={setTrainTitle} placeholder="Name, z. B. Dunkelheit" placeholderTextColor={C.muted} style={[s.input, { marginTop: 8 }]} />
        <TextInput
          value={trainText}
          onChangeText={setTrainText}
          placeholder={'Beispiel-Text einfügen, eine Zeile pro Zeile'}
          placeholderTextColor={C.muted}
          multiline
          style={[s.input, s.area, { marginTop: 8, minHeight: 100 }]}
        />
        <View style={s.row}>
          <Btn kind="primary" onPress={saveTraining} disabled={!trainText.trim()}>
            Als Beispiel speichern
          </Btn>
          {inspo.length > MAX_TRAINING && <Txt style={s.small}>{`${inspo.length} an: nur die ${MAX_TRAINING} neuesten zählen.`}</Txt>}
        </View>
      </Section>

      <Section title="Text holen">
        <View style={s.row}>
          <Chip variant={source === 'vocals' ? 'on' : 'ghost'} onPress={() => setSource(source === 'vocals' ? null : 'vocals')}>
            Text aus Vocals
          </Chip>
          <Chip variant={source === 'file' ? 'on' : 'ghost'} onPress={() => setSource(source === 'file' ? null : 'file')}>
            Lyrics laden
          </Chip>
        </View>
        {source === 'vocals' && (
          <View style={{ marginTop: 8 }}>
            <Txt style={s.small}>Wandelt Gesang oder Rap in Text um: ein Sample wählen oder aufnehmen. Der Text kommt oben ins Feld, prüf ihn vor dem Speichern.</Txt>
            <View style={s.row}>
              <RecordButton hidePlace onSaved={(x) => setTSource(x.id)} />
            </View>
            <SamplePicker samples={samples} value={tSource} onChange={setTSource} />
            <View style={s.row}>
              <Btn kind="primary" onPress={() => void toText()} disabled={!tSource || tBusy}>
                {tBusy ? 'hört zu …' : 'In Text umwandeln'}
              </Btn>
            </View>
          </View>
        )}
        {source === 'file' && (
          <View style={{ marginTop: 8 }}>
            <Txt style={s.small}>Eine .txt- oder .lrc-Datei (Zeitstempel werden entfernt), oder aus Google Drive › LOOPVX › Songtexte. Du kannst den Text auch oben einfügen.</Txt>
            <View style={s.row}>
              <Btn kind="primary" onPress={() => void loadFile()}>
                Textdatei wählen
              </Btn>
              <Btn onPress={() => void showDriveTexts()} disabled={driveBusy}>
                Aus Google Drive
              </Btn>
            </View>
            {driveTexts && (
              <View style={s.row}>
                {driveTexts.length === 0 && <Txt style={s.small}>In LOOPVX / Songtexte liegt noch keine Datei.</Txt>}
                {driveTexts.map((f) => (
                  <Chip key={f.id} onPress={() => void loadDriveText(f)}>
                    {f.name}
                  </Chip>
                ))}
              </View>
            )}
          </View>
        )}
      </Section>

      <Section title={`Gespeicherte Songtexte${songTexts.length ? ` (${songTexts.length})` : ''}`}>
        {songTexts.length === 0 && <Txt style={s.small}>Noch keine. „Als Songtext speichern“ legt den Text hier ab; als Inspiration lernt Gemini daraus deinen Stil.</Txt>}
        {songTexts.map((t) => (
          <View key={t.id} style={s.card}>
            <Txt style={s.cardTitle}>{t.title}</Txt>
            <Txt style={s.cardLines} numberOfLines={3}>
              {t.text}
            </Txt>
            <View style={s.row}>
              <Chip variant="solid" onPress={() => void replace({ text: t.text, title: t.title, prompt: null })}>
                Öffnen
              </Chip>
              <Chip variant={inspo.includes(t.id) ? 'on' : 'ghost'} onPress={() => toggleInspo(t.id)}>
                {inspo.includes(t.id) ? '✓ Inspiration' : 'Als Inspiration'}
              </Chip>
              <Chip onPress={() => storeTexts(removeSongText(songTexts, t.id), inspo.filter((x) => x !== t.id))}>Löschen</Chip>
            </View>
          </View>
        ))}
      </Section>
    </Sheet>
  );
}

const s = StyleSheet.create({
  input: { color: C.text, ...font(400), fontSize: 14, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: '#1d1d22', borderWidth: 1, borderColor: '#34343a', borderRadius: 10, outlineWidth: 0 },
  area: { lineHeight: 20, textAlignVertical: 'top', maxHeight: 420 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 },
  small: { color: C.muted, fontSize: 11, lineHeight: 15, marginTop: 4 },
  card: { borderTopWidth: 1, borderTopColor: C.line, marginTop: 10, paddingTop: 8 },
  cardTitle: { color: C.accent, fontSize: 12, ...font(700) },
  cardLines: { color: C.text, fontSize: 13, lineHeight: 18, marginTop: 2 },
});
