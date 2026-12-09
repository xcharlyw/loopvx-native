import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { engine } from '../audio/engine';
import { sampleLengthBars } from '../audio/timing';
import { BEATS_PER_BAR } from '../config';
import { C, font, mono } from '../constants/theme';
import { audioClipToMidi, openSlicePanel, toggleMuteSelectedClips, consolidateSelectedClip, copySelectedClips, loopSelection, pasteClipsAtCursor, detectSampleTempo, exportMidiClip, scaleSelectedClip, setSampleBpm, setSampleWarp, stretchClipToBars } from '../lib/actions';
import { pitchText } from '../lib/keyFit';
import { findClip, mapTrack, updateClip } from '../lib/project';
import { chopsSet } from '../lib/vocalCopy';
import { CHOP_BARS, chopClip } from '../lib/vocalChops';
import { errorText, setClipSelection, setState, toast, updateProject, useStore } from '../lib/store';
import type { Clip } from '../types';
import { Fader } from './Fader';
import { Btn, Chip, Section, Txt } from './kit';
import { Sheet } from './Sheet';

const STRETCH_BARS = [1, 2, 4, 8, 16, 24, 32];
const FADES = [0, 0.25, 0.5, 1, 2, 4];

const fmtBars = (bars: number) => (bars === 0.25 ? '¼' : bars === 0.5 ? '½' : String(bars));

const fmt = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');

/** Vocal chops: the clip becomes short repeats of its first part over its own span (issue #137). */
function ChopSection({ clip, trackId }: { clip: Clip; trackId: string }) {
  const chop = (bars: number) => {
    const chops = chopClip(clip, bars);
    if (chops.length < 2) {
      toast('Der Clip ist zu kurz für Chops dieser Länge.');
      return;
    }
    updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, clips: [...t.clips.filter((c) => c.id !== clip.id), ...chops] })));
    setClipSelection(chops[0].id, chops.slice(1).map((c) => c.id));
    toast(chopsSet(chops.length));
  };
  return (
    <Section title="Vocal-Chops">
      <View style={s.chips}>
        {CHOP_BARS.map((bars) => (
          <Chip key={bars} accessibilityLabel={`Vocal-Chops ${fmtBars(bars)} Takt`} onPress={() => chop(bars)}>
            {bars === 2 ? '2 Takte' : `${fmtBars(bars)} Takt`}
          </Chip>
        ))}
      </View>
      <Txt style={s.note}>
        Der Anfang des Clips wiederholt sich als Hook: ein Chop, dann gleich lang Pause, bis zum Clip-Ende. ½ Takt = Stotter-Chop, 2 Takte = Hook alle 4 Takte.
      </Txt>
    </Section>
  );
}

/** Length and tempo of the selected clip: Ableton's clip view, reduced to what a phone needs. */
export function ClipPanel() {
  const project = useStore((st) => st.project);
  const samples = useStore((st) => st.samples);
  const selectedClipId = useStore((st) => st.selectedClipId);
  const [bpmText, setBpmText] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  if (found?.clip.notes) return <MidiClipSheet clip={found.clip} trackName={found.track.name} />;
  const sample = found ? samples.find((x) => x.id === found.clip.sampleId) : undefined;
  if (!found || !sample) {
    return (
      <Sheet title="Clip">
        <Txt style={s.note}>Tippe im Arrangement auf einen Clip, um Länge und Tempo zu bearbeiten.</Txt>
      </Sheet>
    );
  }

  const stretch = sample.warp === 'stretch';

  const duration = sample.duration ?? engine.getBuffer(sample.id)?.duration;
  const loopBars = duration ? sampleLengthBars(duration, project.bpm, sample.bpm) : undefined;

  const commitBpm = () => {
    const v = Number(bpmText?.replace(',', '.'));
    setBpmText(null);
    if (bpmText !== null && v >= 40 && v <= 300) void setSampleBpm(sample, Math.round(v * 100) / 100);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const guess = await detectSampleTempo(sample);
      if (!guess) {
        toast('Kein klares Tempo erkennbar (Gesang, Pads?). Trag es von Hand ein.');
      } else {
        await setSampleBpm(sample, guess.bpm);
        const sure = guess.confidence >= 0.5 || guess.source === 'loop';
        toast(`${sure ? 'Erkannt' : 'Geschätzt, bitte prüfen'}: ${fmt(guess.bpm)} BPM`);
      }
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setDetecting(false);
    }
  };
  const bpmFor = (bars: number) => Math.round(((bars * BEATS_PER_BAR * 60) / (duration ?? 1)) * 100) / 100;
  const stretchTo = (bars: number) => {
    if (duration) void stretchClipToBars(sample, found.clip.id, bars, bpmFor(bars), loopBars);
  };
  // Re-pitch: at most an octave either way (half to double speed), beyond that it only sounds broken.
  // "Tonhöhe halten" keeps the pitch, so a loop may be stretched to 4x as long (8 -> 32 bars) or squeezed to a quarter.
  const [slowest, fastest] = stretch ? [0.25, 4] : [0.5, 2];
  const sensible = STRETCH_BARS.filter((bars) => {
    const rate = project.bpm / bpmFor(bars);
    return rate >= slowest - 1e-3 && rate <= fastest + 1e-3;
  });
  const choices = sensible.length ? sensible : STRETCH_BARS;

  return (
    <Sheet title="Clip">
      <Txt numberOfLines={1} style={s.name}>
        {sample.name.replace(/\.[a-z0-9]+$/i, '')}
      </Txt>

      <LengthSection clip={found.clip} />

      <LevelSection clip={found.clip} />

      <ChopSection clip={found.clip} trackId={found.track.id} />

      <Section title="Tempo (Warp)">
        <View style={s.row}>
          <Txt style={{ flex: 1 }}>Original-Tempo</Txt>
          <TextInput
            style={s.input}
            value={bpmText ?? (sample.bpm ? fmt(sample.bpm) : '')}
            placeholder="–"
            placeholderTextColor={C.dim}
            keyboardType="decimal-pad"
            onFocus={() => setBpmText(sample.bpm ? fmt(sample.bpm) : '')}
            onChangeText={setBpmText}
            onBlur={commitBpm}
            onSubmitEditing={commitBpm}
            accessibilityLabel="Original-Tempo in BPM"
          />
          <Txt style={s.unit}>BPM</Txt>
        </View>
        <View style={[s.row, { marginTop: 10 }]}>
          <Btn small disabled={detecting} onPress={() => void detect()}>
            {detecting ? 'Erkenne …' : 'Tempo erkennen'}
          </Btn>
          <Btn small accessibilityLabel="Sample in Slices zerlegen" onPress={() => openSlicePanel(sample.id)}>
            ✂ Slicen …
          </Btn>
          <Btn small accessibilityLabel="Clip als MIDI-Spur (Melodie oder Akkorde automatisch)" onPress={() => void audioClipToMidi('auto')}>
            ♪ Audio → MIDI
          </Btn>
        </View>
        <View style={[s.row, { marginTop: 6 }]}>
          <Chip accessibilityLabel="Clip als Melodie in MIDI umwandeln" onPress={() => void audioClipToMidi('melody')} textStyle={{ fontSize: 11 }}>
            Als Melodie
          </Chip>
          <Chip accessibilityLabel="Clip als Akkorde in MIDI umwandeln" onPress={() => void audioClipToMidi('chords')} textStyle={{ fontSize: 11 }}>
            Als Akkorde
          </Chip>
        </View>
        <Txt style={s.note}>
          {!sample.bpm
            ? 'Kein Tempo gesetzt: das Sample läuft in Originalgeschwindigkeit.'
            : `Wird von ${fmt(sample.bpm)} auf ${fmt(project.bpm)} BPM gezogen (${fmt((project.bpm / sample.bpm) * 100)} % Tempo).`}
        </Txt>

        <Txt style={[s.label, { marginTop: 14 }]}>Modus</Txt>
        <View style={s.chips}>
          <Chip variant={stretch ? 'ghost' : 'on'} onPress={() => void setSampleWarp(sample, 'repitch')}>
            Re-Pitch
          </Chip>
          <Chip variant={stretch ? 'on' : 'ghost'} onPress={() => void setSampleWarp(sample, 'stretch')}>
            Tonhöhe halten
          </Chip>
        </View>
        <Txt style={s.note}>
          {stretch
            ? 'Wie „Complex“ in Ableton: nur das Tempo ändert sich, die Tonhöhe bleibt. Ideal für Vocals und Melodien.'
            : 'Wie „Re-Pitch“ in Ableton: Tempo und Tonhöhe ändern sich zusammen. Klingt bei Drums am natürlichsten.'}
        </Txt>

        <Txt style={[s.label, { marginTop: 14 }]}>Strecken auf</Txt>
        <View style={s.chips}>
          {choices.map((bars) => (
            <Chip key={bars} variant={loopBars === bars && sample.bpm ? 'on' : 'ghost'} onPress={() => stretchTo(bars)}>
              {bars === 1 ? '1 Takt' : `${bars} Takte`}
            </Chip>
          ))}
        </View>
        <Txt style={s.note}>
          {duration
            ? `Das ganze Sample (${fmt(duration)} s) passt dann genau auf so viele Takte im Projekttempo. Ideal, wenn ein AI-Vocal nicht im Takt sitzt.`
            : 'Spiel den Clip einmal ab, dann ist seine Länge bekannt.'}
        </Txt>
        {sample.bpm !== undefined && (
          <View style={[s.row, { marginTop: 10 }]}>
            <Btn small onPress={() => void setSampleBpm(sample, undefined)}>
              Nicht warpen
            </Btn>
          </View>
        )}
        <Txt style={[s.note, { marginTop: 10 }]}>Gilt für alle Clips dieses Samples.</Txt>
      </Section>
    </Sheet>
  );
}

/** A MIDI clip: length, level, and the way into its notes. */
function MidiClipSheet({ clip, trackName }: { clip: Clip; trackName: string }) {
  const count = clip.notes?.length ?? 0;
  return (
    <Sheet title="MIDI-Clip">
      <Txt numberOfLines={1} style={s.name}>{`${count} ${count === 1 ? 'Note' : 'Noten'} · Instrument „${trackName}“`}</Txt>
      <View style={[s.row, { flexWrap: 'wrap', marginBottom: 6 }]}>
        <Btn kind="primary" onPress={() => setState({ panel: 'piano' })}>
          Piano Roll öffnen
        </Btn>
        <Btn onPress={() => void exportMidiClip(clip, trackName)}>.mid exportieren</Btn>
      </View>
      <LengthSection clip={clip} />
      <LevelSection clip={clip} />
    </Sheet>
  );
}

function LengthSection({ clip }: { clip: Clip }) {
  return (
    <Section title="Länge">
      <View style={s.row}>
        <Txt style={[s.value, { flex: 1 }]}>{`${fmt(clip.length)} Takte`}</Txt>
        <Btn small onPress={() => scaleSelectedClip(0.5)}>
          ½
        </Btn>
        <Btn small onPress={() => scaleSelectedClip(2)}>
          ×2
        </Btn>
      </View>
      <Txt style={s.note}>Ränder des Clips ziehen kürzt oder verlängert ihn, die Schere teilt ihn an der Abspielposition.</Txt>
      <View style={[s.row, { marginTop: 8 }]}>
        <Btn small accessibilityLabel="Konsolidieren" onPress={() => void consolidateSelectedClip()}>
          Konsolidieren (Strg/Cmd + J)
        </Btn>
        <Btn small kind={clip.muted ? 'primary' : undefined} accessibilityLabel={clip.muted ? 'Clip einschalten' : 'Clip stummschalten'} onPress={toggleMuteSelectedClips}>
          {clip.muted ? 'Stumm · einschalten (0)' : 'Stummschalten (0)'}
        </Btn>
      </View>
      <View style={[s.row, { marginTop: 8, flexWrap: 'wrap' }]}>
        <Btn small accessibilityLabel="Kopieren" onPress={copySelectedClips}>
          Kopieren
        </Btn>
        <Btn small accessibilityLabel="Einfügen" onPress={pasteClipsAtCursor}>
          Einfügen an Abspielposition
        </Btn>
        <Btn small accessibilityLabel="Loop auf Auswahl" onPress={loopSelection}>
          Loop hierauf
        </Btn>
      </View>
      <Txt style={s.note}>Fasst den Clip mit den direkt anschließenden Clips der Spur zu einem zusammen. Audio wird zu einem neuen Sample gerendert (Ordner „Konsolidiert“), MIDI-Noten werden zusammengeführt.</Txt>
    </Section>
  );
}

/** Clip gain and fades; gain fader drags merge into one undo step but are heard right away. */
function LevelSection({ clip }: { clip: Clip }) {
  const gainDb = clip.gainDb ?? 0;
  const setClip = (patch: Partial<Clip>, merge = false) => updateProject((p) => updateClip(p, clip.id, patch), { merge });
  return (
    <Section title="Lautstärke & Fades">
      <View style={s.row}>
        <Txt style={{ width: 92 }}>Clip-Gain</Txt>
        <Fader value={gainDb} min={-24} max={6} onChange={(v) => setClip({ gainDb: Math.round(v * 2) / 2 }, true)} />
        <Txt style={[s.value, { width: 64, textAlign: 'right' }]}>{`${gainDb > 0 ? '+' : ''}${fmt(gainDb)} dB`}</Txt>
      </View>
      {gainDb !== 0 && (
        <View style={[s.row, { marginTop: 8 }]}>
          <Btn small onPress={() => setClip({ gainDb: 0 })}>
            Auf 0 dB
          </Btn>
        </View>
      )}
      {!clip.notes && (
        <View style={[s.row, { marginTop: 14 }]}>
          <Txt style={{ width: 92 }}>Tonhöhe</Txt>
          <Btn small accessibilityLabel="Tonhöhe einen Halbton tiefer" onPress={() => setClip({ pitch: Math.max(-12, (clip.pitch ?? 0) - 1) })}>
            −1
          </Btn>
          <Txt style={[s.value, { minWidth: 64, textAlign: 'center' }]}>{clip.pitch === undefined ? 'Aus' : `${pitchText(clip.pitch)} HT`}</Txt>
          <Btn small accessibilityLabel="Tonhöhe einen Halbton höher" onPress={() => setClip({ pitch: Math.min(12, (clip.pitch ?? 0) + 1) })}>
            +1
          </Btn>
          {clip.pitch !== undefined && (
            <Btn small accessibilityLabel="Tonhöhe aus" onPress={() => setClip({ pitch: undefined })}>
              Aus
            </Btn>
          )}
        </View>
      )}
      {!clip.notes && clip.pitch !== undefined && <Txt style={s.note}>Der Clip wird time-gestretcht (die Tonart bleibt bei jedem Tempo) und um die Halbtöne (HT) verschoben. Die Arrangement-KI setzt das, damit ein Sample in der Tonart des Projekts spielt.</Txt>}
      {(['fadeIn', 'fadeOut'] as const).map((key) => (
        <View key={key}>
          <Txt style={[s.label, { marginTop: 14 }]}>{key === 'fadeIn' ? 'Fade-In' : 'Fade-Out'}</Txt>
          <View style={s.chips}>
            {FADES.filter((bars) => bars <= clip.length).map((bars) => (
              <Chip key={bars} variant={(clip[key] ?? 0) === bars ? 'on' : 'ghost'} onPress={() => setClip({ [key]: bars })}>
                {bars === 0 ? 'Aus' : `${fmtBars(bars)} ${bars <= 1 ? 'Takt' : 'Takte'}`}
              </Chip>
            ))}
          </View>
        </View>
      ))}
    </Section>
  );
}

const s = StyleSheet.create({
  name: { ...font(600), fontSize: 14, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  value: { ...mono(), fontSize: 13 },
  label: { color: C.muted, fontSize: 13 },
  unit: { ...mono(), fontSize: 12, color: C.muted },
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 8 },
  input: {
    width: 76,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    paddingHorizontal: 10,
    color: C.text,
    ...mono(),
    fontSize: 13,
    textAlign: 'right',
    outlineWidth: 0,
  },
});
