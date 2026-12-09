import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { C, font } from '../constants/theme';
import { tunesToSplit } from '../lib/stemTunes';
import { errorText, toast, useStore } from '../lib/store';
import { LEAD_LABEL, summaryText } from '../lib/styleProfile';
import { forgetAll, forgetTune, learnTunes, setBrainUse, useBrain } from '../lib/styleRun';
import { confirmDestructive } from './confirm';
import { Btn, Chip, Section, Txt } from './kit';

/** At most this many tunes per run (each is one Gemini request). */
const MAX_PICK = 8;

/**
 * "Stil lernen (Gemini)": Gemini listens to the user's favourite tunes from the library (Soundeo downloads, his playlist's tracks) and the
 * app keeps what they have in common: the arranger, "Track bauen", the lyric ideas and the piano roll's "Mein Stil" ideas use it.
 */
export function StyleBrain() {
  const samples = useStore((st) => st.samples);
  const { profile, use } = useBrain();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const stop = useRef(false);
  const learned = new Set(profile.tracks.map((t) => t.sampleId));
  const tunes = tunesToSplit(samples, query, 30);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_PICK ? p : [...p, id]));
  const run = async () => {
    const list = picked.map((id) => samples.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
    if (!list.length) return;
    stop.current = false;
    setFailed([]);
    try {
      const r = await learnTunes(list, (i, name) => setProgress(`${i + 1} von ${list.length}: ${name}`), () => stop.current);
      setFailed(r.failed);
      toast(r.learned ? `✓ ${r.learned} Tune${r.learned === 1 ? '' : 's'} gelernt` : 'Nichts gelernt', r.learned ? 'info' : 'error');
      setPicked([]);
      if (r.learned) setOpen(false);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setProgress(null);
    }
  };
  const forget = async () => {
    if (await confirmDestructive('Alles Gelernte vergessen?', 'Die Beschreibungen der Tunes und die behaltenen Ideen werden gelöscht (nur auf diesem Gerät).', 'Vergessen')) await forgetAll();
  };

  return (
    <Section title="Stil lernen (Gemini)" style={{ marginTop: 12 }}>
      <Txt style={s.note}>
        Gemini hört in deine Lieblings-Tunes aus der Library (z. B. deine Soundeo-Downloads) und merkt sich, was sie gemeinsam haben: Genre, Tempo, wie Kick und Lead klingen, der Rhythmus der Lead, die Vocals, der Aufbau. Das Arrangement, „Track bauen“, die Text-Ideen und „✦ Mein Stil“ in der Piano Roll richten sich dann danach. Jede Idee, die du in der Piano Roll behältst, lernt die App auch. Es wird nichts kopiert, nur beschrieben.
      </Txt>
      <Txt style={s.summary}>{summaryText(profile)}</Txt>
      <View style={s.row}>
        <Chip variant={open ? 'on' : 'ghost'} onPress={() => setOpen(!open)} accessibilityLabel="Tunes zum Lernen auswählen">
          ＋ Tunes lernen
        </Chip>
        {profile.tracks.length > 0 && (
          <Chip variant={use ? 'on' : 'ghost'} onPress={() => void setBrainUse(!use)} accessibilityLabel="Gelernten Stil verwenden">
            {use ? '✓ Mein Stil wird verwendet' : 'Mein Stil: aus'}
          </Chip>
        )}
        {(profile.tracks.length > 0 || profile.kept.length > 0) && (
          <Chip variant="ghost" onPress={() => void forget()} accessibilityLabel="Alles Gelernte vergessen">
            Vergessen
          </Chip>
        )}
      </View>

      {open && (
        <View style={{ gap: 6, marginTop: 8 }}>
          <TextInput style={s.input} placeholder="Tunes suchen (Name, Ordner)" placeholderTextColor={C.dim} value={query} onChangeText={setQuery} accessibilityLabel="Tunes suchen" />
          {tunes.length === 0 ? (
            <Txt style={s.note}>Keine Tunes in der Library (länger als ~75 s). Lade den Tune vom Gerät hoch oder wähle die Datei unter Library → Google Drive.</Txt>
          ) : (
            tunes.map((t) => (
              <Chip key={t.id} variant={picked.includes(t.id) ? 'on' : 'ghost'} onPress={() => toggle(t.id)} accessibilityLabel={`${t.name} auswählen`} style={s.tune}>
                {`${picked.includes(t.id) ? '☑' : '☐'} ${t.name.replace(/\.[a-z0-9]{2,5}$/i, '')}${learned.has(t.id) ? '  ✓ gelernt' : ''}`}
              </Chip>
            ))
          )}
          <View style={s.row}>
            <Btn kind="primary" small disabled={!picked.length || !!progress} onPress={() => void run()} accessibilityLabel="Ausgewählte Tunes lernen">
              {progress ? 'lernt …' : `${picked.length || ''} lernen`.trim()}
            </Btn>
            {progress && (
              <Chip variant="ghost" onPress={() => (stop.current = true)} accessibilityLabel="Lernen abbrechen">
                Abbrechen
              </Chip>
            )}
            <Txt style={s.note}>{progress ?? `bis zu ${MAX_PICK} pro Durchgang, je ein Ausschnitt von 60 s geht an Gemini`}</Txt>
          </View>
        </View>
      )}
      {failed.length > 0 && <Txt style={[s.note, { color: C.danger }]}>{failed.slice(0, 4).join('\n')}</Txt>}

      {profile.tracks.length > 0 && (
        <View style={{ gap: 6, marginTop: 8 }}>
          {profile.tracks.slice(0, 12).map((t) => (
            <View key={t.sampleId} style={s.learned}>
              <View style={{ flex: 1 }}>
                <Txt style={s.name} numberOfLines={1}>
                  {t.name}
                </Txt>
                <Txt style={s.note} numberOfLines={2}>
                  {[t.genre, t.bpm ? `${Math.round(t.bpm)} BPM` : '', t.key, `Lead: ${LEAD_LABEL[t.lead.type]}`, t.summary].filter(Boolean).join(' · ')}
                </Txt>
              </View>
              <Chip variant="ghost" onPress={() => void forgetTune(t.sampleId)} accessibilityLabel={`${t.name} vergessen`}>
                ✕
              </Chip>
            </View>
          ))}
        </View>
      )}
    </Section>
  );
}

const s = StyleSheet.create({
  note: { color: C.muted, fontSize: 12, lineHeight: 17, flexShrink: 1 },
  summary: { color: C.accent, fontSize: 13, marginVertical: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  tune: { alignSelf: 'flex-start' },
  learned: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: C.text, fontSize: 13 },
  input: { color: C.text, ...font(400), fontSize: 14, borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, outlineWidth: 0 },
});
