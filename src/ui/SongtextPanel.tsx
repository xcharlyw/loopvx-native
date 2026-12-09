import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { C, font } from '../constants/theme';
import { uid } from '../lib/project';
import { errorText, setState, toast, useStore } from '../lib/store';
import { db } from '../storage/db';
import { GENRES, improveLengthWarning, improveLyrics, prepareTake, requestLyrics, shorterVersionWarning, undoAfterEdit, undoAfterImprove, undoRestore, versionText, type Genre, type LyricIdea, type TextVersion } from '../lib/lyrics';
import { MAX_TRAINING, inspirationOf, lyricsFromFile, removeSongText, titleFromText, upsertSongText, type SongText } from '../lib/songTexts';
import { appendText, ideaPart, ideasPerRound, lineCount, type Lang } from '../lib/songtext';
import { pickFile } from '../lib/samples';
import { listSongTextFiles, readSongTextFile, saveSongTextToDrive } from '../lib/songFiles';
import type { DriveFile } from '../lib/drive';
import { transcribeSample } from '../lib/transcribe';
import { syncSongTexts } from '../lib/songTextSync';
import { getSession } from '../lib/supabase';
import { useSmall } from './hooks';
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
};

function useMemo<K extends keyof typeof memo>(key: K): [(typeof memo)[K], (v: (typeof memo)[K]) => void] {
  const [v, setV] = useState(memo[key]);
  return [
    v,
    (x) => {
      memo[key] = x;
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
  const [improveBusy, setImproveBusy] = useState(false);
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
  const setWork = (t: string, ttl?: string) => {
    setText(t);
    // a new text: the versions and the "Original" of the old one no longer belong to it
    setVersions([]);
    setOriginal(null);
    setArm(null);
    if (ttl !== undefined) setTitle(ttl);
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
        count: ideasPerRound(lines),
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
  const lastPrompt = () => ideas.find((i) => text.includes(i.lines[0] ?? '\u0000'))?.stylePrompt;

  const toText = async () => {
    if (!tSource || tBusy) return;
    setTBusy(true);
    try {
      const r = await transcribeSample(tSource);
      const t = r.lines.join('\n');
      setWork(t, titleFromText(t));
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
      setWork(r.text, r.title);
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
      setWork(r.text, r.title);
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
    const prompt = lastPrompt();
    setState((st) => ({
      vocalDraft: { lyrics: text.trim(), ...(prompt ? { prompt } : {}), language, ...(genre ? { genre } : {}), n: (st.vocalDraft?.n ?? 0) + 1 },
      vocalsOpen: true,
      panel: small ? 'none' : st.panel,
    }));
    toast('Songtext liegt in AI Vocals: Stimme wählen und generieren.');
  };

  return (
    <Sheet title="AI Songtext">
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
        <View style={s.row}>
          <Btn kind="primary" onPress={toVocals} disabled={!text.trim()}>
            In AI Vocals
          </Btn>
          <Chip variant="solid" onPress={saveText}>
            Als Songtext speichern
          </Chip>
          <Chip onPress={() => void saveToDrive()}>{driveBusy ? 'speichert …' : 'In Google Drive speichern'}</Chip>
          {text !== '' && <Chip onPress={() => setWork('', '')}>Leeren</Chip>}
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
        {versions.map((v, i) => (
          <View key={i} style={s.card}>
            <Txt style={s.cardTitle}>
              Version {i + 1}
              {v.rhyme ? ` · Reim ${v.rhyme}` : ''}
            </Txt>
            <Txt style={s.cardLines}>{versionText(v)}</Txt>
            {v.note !== '' && <Txt style={s.small}>{v.note}</Txt>}
            {shorterVersionWarning(text, v.lines) && <Txt style={[s.small, { color: C.danger }]}>{shorterVersionWarning(text, v.lines)}</Txt>}
            <View style={s.row}>
              <Chip
                variant="solid"
                accessibilityLabel={shorterVersionWarning(text, v.lines) && arm === i ? 'Trotzdem übernehmen' : 'Übernehmen'}
                onPress={() => {
                  const short = shorterVersionWarning(text, v.lines);
                  if (short && arm !== i) {
                    setArm(i);
                    return;
                  }
                  takeVersion(v, !short || arm === i);
                }}
              >
                {shorterVersionWarning(text, v.lines) && arm === i ? 'Trotzdem übernehmen' : 'Übernehmen'}
              </Chip>
              <Chip onPress={() => { setArm(null); setVersions(versions.filter((x) => x !== v)); }}>Weg</Chip>
            </View>
          </View>
        ))}
      </Section>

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
        </View>
        {inspo.length > 0 && (
          <Txt style={[s.small, { marginTop: 6 }]}>{`Training: ${Math.min(inspo.length, MAX_TRAINING)} Beispiel${inspo.length === 1 ? '' : 'e'} an (Gemini lernt Reime und Stil, kopiert keine Zeilen)`}</Txt>
        )}
        {ideas.map((i) => (
          <View key={i.title + i.lines[0]} style={s.card}>
            <Txt style={s.cardTitle}>{`${i.title}${i.genre ? ` · ${i.genre}` : ''}${i.rhyme ? ` · Reim ${i.rhyme}` : ''}`}</Txt>
            <Txt style={s.cardLines}>{i.lines.join('\n')}</Txt>
            <View style={s.row}>
              <Chip variant="solid" onPress={() => setWork(ideaPart(i, false), title || i.title)}>
                Übernehmen
              </Chip>
              <Chip onPress={() => setWork(appendText(text, ideaPart(i, false)), title || i.title)}>Anhängen</Chip>
              <Chip onPress={() => setIdeas(ideas.filter((x) => x !== i))}>Weg</Chip>
            </View>
          </View>
        ))}
      </Section>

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
              <Chip variant="solid" onPress={() => setWork(t.text, t.title)}>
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
