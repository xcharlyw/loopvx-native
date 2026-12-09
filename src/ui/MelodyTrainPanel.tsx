import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { C, font } from '../constants/theme';
import { SOURCE_LABEL, phraseNotes, type Phrase } from '../lib/melodyCorpus';
import { MIN_PHRASES } from '../lib/melodyModel';
import { cancelTraining, driveMidiFolders, forgetAllMelodies, forgetSource, learnLoops, learnMidiFiles, learnStems, resultText, useTraining, type TrainResult } from '../lib/melodyTrain';
import { synthStems, trainableLoops, type MidiFolder } from '../lib/melodyTrainPlan';
import { sketch } from '../lib/noteTools';
import { errorText, toast, useStore } from '../lib/store';
import { confirmDestructive } from './confirm';
import { Btn, Chip, Txt } from './kit';
import { Sheet } from './Sheet';

const W = 120;
const H = 26;

function PhraseRow({ p }: { p: Phrase }) {
  const notes = phraseNotes(p, 0, 'minor');
  return (
    <View style={s.row}>
      <Svg width={W} height={H}>
        {sketch(notes, p.bars).map((d, k) => (
          <Rect key={k} x={d.x * W} y={d.y * (H - 3)} width={Math.max(2, d.w * W - 1)} height={3} rx={1} fill={p.source === 'kept' ? C.accent : '#8fb8de'} />
        ))}
      </Svg>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt style={s.name} numberOfLines={1}>{p.name}</Txt>
        <Txt style={s.note}>
          {SOURCE_LABEL[p.source]} · {p.bars} Takte · {p.notes.length} Noten{p.chordy ? ' · aus Akkorden' : ''}
        </Txt>
      </View>
      <Chip variant="ghost" accessibilityLabel={`${p.name} vergessen`} onPress={() => void forgetSource(p.from)}>
        ✕
      </Chip>
    </View>
  );
}

const done = (r: TrainResult, what: string) => toast(resultText(r, what), r.phrases ? 'info' : 'error');

export function MelodyTrainPanel() {
  const { corpus, busy } = useTraining();
  const samples = useStore((st) => st.samples);
  const bpm = useStore((st) => st.project.bpm);
  const loops = trainableLoops(samples, corpus, bpm);
  const stems = synthStems(samples, corpus);
  const [folders, setFolders] = useState<(MidiFolder & { name: string })[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const count = (src: Phrase['source']) => corpus.filter((p) => p.source === src).length;
  const guard = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const openDrive = () =>
    guard(async () => {
      setLoadingDrive(true);
      try {
        const list = await driveMidiFolders();
        setFolders(list);
        setPicked(new Set());
        if (!list.length) toast('Keine MIDI-Dateien in LOOPVX/MIDI. Lade eine .mid vom Gerät hoch, dann liegt sie dort.');
      } finally {
        setLoadingDrive(false);
      }
    });
  const learnPicked = () =>
    guard(async () => {
      const files = (folders ?? []).filter((f) => picked.has(f.id)).flatMap((f) => f.files.filter((x) => !corpus.some((p) => p.from === x.id)));
      if (!files.length) return toast('Alle MIDIs dieser Ordner sind schon gelernt.');
      done(await learnMidiFiles(files), 'MIDI-Dateien');
      setFolders(null);
    });
  const forgetAll = () =>
    guard(async () => {
      if (await confirmDestructive('Alles vergessen?', `Die ${corpus.length} gelernten Phrasen werden gelöscht. Deine Samples und MIDI-Dateien bleiben.`, 'Vergessen')) await forgetAllMelodies();
    });

  const shown = showAll ? corpus : corpus.slice(0, 12);
  return (
    <Sheet title="Melodie-Training">
      <View style={s.body}>
        <Txt style={s.note}>
          Die App lernt aus deinen Melodien: Synth-Loops und Stems (Audio → MIDI), MIDI-Dateien aus LOOPVX/MIDI und Ideen, die du in der Piano Roll behältst. Daraus schreibt „✦ Mein Stil“ in der Piano Roll neue Melodien in deinem Stil, in der Tonart des Projekts, nie eine Kopie. Läuft auf deinem Gerät, gratis.
        </Txt>
        <View style={s.stats}>
          <Txt style={s.big}>{corpus.length}</Txt>
          <Txt style={s.note}>
            Phrasen · Loops {count('loop')} · MIDI {count('midi')} · Stems {count('stem')} · Behalten {count('kept')}
            {corpus.length < MIN_PHRASES ? `\nAb ${MIN_PHRASES} Phrasen schreibt „✦ Mein Stil“ aus deinem Training.` : ''}
          </Txt>
        </View>

        {busy ? (
          <View style={s.wrap}>
            <Txt style={[s.note, { color: C.accent, flex: 1 }]}>{busy}</Txt>
            <Btn small accessibilityLabel="Training abbrechen" onPress={cancelTraining}>
              Abbrechen
            </Btn>
          </View>
        ) : (
          <View style={s.wrap}>
            <Btn small kind="primary" disabled={!loops.length} accessibilityLabel="Synth-Loops lernen" onPress={() => void guard(async () => done(await learnLoops(loops), 'Loops'))}>
              {loops.length ? `Synth-Loops lernen (${loops.length} neu)` : 'Synth-Loops: alle gelernt'}
            </Btn>
            <Btn small disabled={loadingDrive} accessibilityLabel="MIDI aus LOOPVX/MIDI lernen" onPress={() => void openDrive()}>
              {loadingDrive ? 'Suche MIDIs …' : 'MIDI aus LOOPVX/MIDI …'}
            </Btn>
            <Btn small disabled={!stems.length} accessibilityLabel="Synth-Stems lernen" onPress={() => void guard(async () => done(await learnStems(stems), 'Stems'))}>
              {stems.length ? `Stems lernen (${stems.length})` : 'Stems: keine neuen'}
            </Btn>
          </View>
        )}
        {!busy && !loops.length && !corpus.length && (
          <Txt style={s.note}>Synth-Loops sind Library-Samples der Art Lead, Acid, Melodic, Seq, Screech, Pad oder Bass als Loop (in der Library unter ⋯ → Art einstellbar).</Txt>
        )}

        {folders && !busy && (
          <View style={s.box}>
            <Txt style={s.head}>MIDI in LOOPVX/MIDI</Txt>
            {folders.map((f) => (
              <Chip key={f.id} variant={picked.has(f.id) ? 'on' : 'ghost'} accessibilityLabel={`Ordner ${f.name}`} onPress={() => setPicked((old) => { const next = new Set(old); if (next.has(f.id)) next.delete(f.id); else next.add(f.id); return next; })}>
                {`${f.name} · ${f.files.length} MIDI${f.fresh < f.files.length ? ` (${f.fresh} neu)` : ''}`}
              </Chip>
            ))}
            <View style={s.wrap}>
              <Btn small kind="primary" disabled={!picked.size} accessibilityLabel="Gewählte Ordner lernen" onPress={() => void learnPicked()}>
                {`${picked.size} Ordner lernen`}
              </Btn>
              <Btn small accessibilityLabel="Ordnerliste schließen" onPress={() => setFolders(null)}>
                Schließen
              </Btn>
            </View>
          </View>
        )}

        {corpus.length > 0 && (
          <View style={{ gap: 4 }}>
            <View style={s.wrap}>
              <Txt style={[s.head, { flex: 1 }]}>Gelernt</Txt>
              <Btn small kind="danger" accessibilityLabel="Alles vergessen" onPress={() => void forgetAll()}>
                Alles vergessen
              </Btn>
            </View>
            {shown.map((p) => (
              <PhraseRow key={p.id} p={p} />
            ))}
            {corpus.length > shown.length && (
              <Btn small accessibilityLabel="Alle gelernten zeigen" onPress={() => setShowAll(true)}>
                {`Alle ${corpus.length} zeigen`}
              </Btn>
            )}
          </View>
        )}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  body: { padding: 12, gap: 12 },
  note: { ...font(400), fontSize: 12, color: C.muted, lineHeight: 17 },
  head: { ...font(600), fontSize: 12.5, color: C.text },
  name: { ...font(500), fontSize: 12.5, color: C.text },
  big: { ...font(700), fontSize: 28, color: C.accent },
  stats: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  box: { gap: 6, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: C.line },
});
