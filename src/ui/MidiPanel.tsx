import { Platform, StyleSheet, View } from 'react-native';
import { C, mono } from '../constants/theme';
import { midiBluetooth, showBluetoothMidi } from '../lib/midiAccess';
import { chooseMidiOutput, disableMidi, enableMidi, midiPanic, setMidiOutOffset, setRemote, startLearn, testMidiOutput } from '../lib/midiControl';
import { listedRemoteNotes, TEMPO_CC, TRACK_CC, isRemotePort } from '../lib/remote';
import { CC_TARGETS, DEFAULT_CC_MAP, ccOf } from '../lib/midiIn';
import { midiOutOf } from '../audio/midiOutMath';
import { midiOut } from '../audio/midiOut';
import { useEngine } from './hooks';
import { trackKind } from '../lib/project';
import { errorText, setCcMap, toast, useStore } from '../lib/store';
import { Btn, Chip, Section, Txt } from './kit';
import { Sheet } from './Sheet';

const offsetText = (ms: number) => (ms === 0 ? '0 ms' : ms < 0 ? `${-ms} ms früher` : `${ms} ms später`);

/**
 * MIDI in and out: keyboards, pads and knob controllers play and steer the selected track; the output sends the notes of
 * tracks set to "Externes Gerät" to a hardware synth (USB or Bluetooth MIDI). Web MIDI in the browser, CoreMIDI in the iPhone app.
 */
export function MidiPanel() {
  const midi = useStore((st) => st.midi);
  const ccMap = useStore((st) => st.ccMap);
  const track = useStore((st) => st.project.tracks.find((t) => t.id === st.selectedTrackId));
  const sending = useStore((st) => st.project.tracks.filter((t) => midiOutOf(t)).map((t) => `${t.name} (Kanal ${midiOutOf(t)!.channel})`).join(', '));
  const sentNotes = useEngine(() => midiOut.sentNotes);
  const playsTrack = track && trackKind(track) === 'midi' ? track.name : null;
  const native = Platform.OS !== 'web';
  const testChannel = midiOutOf(track)?.channel ?? 1;

  return (
    <Sheet title="MIDI">
      {!midi.supported ? (
        <Section title="Nicht möglich">
          <Txt style={s.note}>
            {native
              ? 'Diese App-Version hat kein MIDI-Modul. Es ist im iPhone-Build enthalten (nicht in Expo Go).'
              : 'Dieser Browser kann kein Web MIDI. Es geht in Chrome, Edge oder Opera am PC und auf Android. Safari und jeder Browser auf dem iPhone können es nicht (Apple erlaubt es dort nicht): am iPhone geht MIDI nur in der installierten SAMPLEVX-App.'}
          </Txt>
        </Section>
      ) : (
        <>
          <Section title="Verbindung">
            <View style={s.row}>
              {midi.enabled ? (
                <Btn small accessibilityLabel="MIDI ausschalten" onPress={disableMidi}>
                  Ausschalten
                </Btn>
              ) : (
                <Btn small kind="primary" accessibilityLabel="MIDI einschalten" onPress={() => void enableMidi()}>
                  MIDI einschalten
                </Btn>
              )}
              {midi.enabled && midiBluetooth() && (
                <Btn small accessibilityLabel="Bluetooth-MIDI-Gerät verbinden" onPress={() => void showBluetoothMidi().catch((e) => toast(errorText(e), 'error'))}>
                  Bluetooth-Gerät verbinden …
                </Btn>
              )}
            </View>
            <Txt style={s.note}>
              {!midi.enabled
                ? native
                  ? 'Schließe dein Gerät per USB-Kabel an oder verbinde es danach per Bluetooth, und schalte MIDI ein.'
                  : 'Schließe dein Gerät per USB an und schalte MIDI ein. Der Browser fragt einmal nach der Erlaubnis.'
                : midi.inputs.length
                  ? `Controller: ${midi.inputs.join(', ')}`
                  : native
                    ? 'MIDI ist an, kein Controller gefunden. Stecke ihn an oder verbinde ihn per Bluetooth, er erscheint dann hier.'
                    : 'MIDI ist an, kein Controller gefunden. Stecke ihn an, er erscheint dann hier.'}
            </Txt>
            {!!midi.last && <Txt style={s.last}>{midi.last}</Txt>}
          </Section>

          <Section title="Ausgang (externes Gerät)">
            {!midi.enabled ? (
              <Txt style={s.note}>Schalte MIDI ein, dann erscheinen hier die angeschlossenen Geräte.</Txt>
            ) : (
              <>
                <View style={s.row}>
                  <Chip variant={!midi.outPref ? 'on' : 'ghost'} accessibilityLabel="Ausgang automatisch wählen" onPress={() => chooseMidiOutput(null)}>
                    Automatisch
                  </Chip>
                  {midi.outputs.map((o) => (
                    <Chip key={o.id} variant={midi.outPref && midi.out?.id === o.id ? 'on' : 'ghost'} accessibilityLabel={`Ausgang ${o.name}`} onPress={() => chooseMidiOutput(o)}>
                      {o.name}
                    </Chip>
                  ))}
                </View>
                <Txt style={[s.note, !midi.out && { color: C.danger }]}>
                  {midi.out
                    ? `Noten gehen an „${midi.out.name}“.`
                    : midi.outputs.length
                      ? 'Kein Hardware-Gerät gefunden. Stecke den Synth per USB-C-Kabel an (ein Kabel, das auch Daten kann), oder wähle oben einen Ausgang von Hand.'
                      : 'Kein Ausgang gefunden. Stecke den Synth per USB-C-Kabel an (ein Kabel, das auch Daten kann); er erscheint dann hier.'}
                </Txt>
                <View style={[s.row, { marginTop: 10 }]}>
                  <Btn small disabled={!midi.out} accessibilityLabel="Testton senden" onPress={() => testMidiOutput(testChannel)}>
                    {`Testton (Kanal ${testChannel})`}
                  </Btn>
                  <Btn small disabled={!midi.out} accessibilityLabel="Alle Noten aus" onPress={midiPanic}>
                    Alle Noten aus
                  </Btn>
                </View>
                <View style={[s.row, { marginTop: 12, alignItems: 'center' }]}>
                  <Txt style={s.targetName}>Versatz zum Ton</Txt>
                  <Btn small disabled={midi.outOffsetMs <= -200} accessibilityLabel="Noten früher senden" onPress={() => setMidiOutOffset(midi.outOffsetMs - 5)}>
                    −5
                  </Btn>
                  <Txt style={s.offset}>{offsetText(midi.outOffsetMs)}</Txt>
                  <Btn small disabled={midi.outOffsetMs >= 200} accessibilityLabel="Noten später senden" onPress={() => setMidiOutOffset(midi.outOffsetMs + 5)}>
                    +5
                  </Btn>
                </View>
                <Txt style={s.note}>{`Vom Song gesendet: ${sentNotes} Noten (seit dem App-Start). Bleibt die Zahl nach „Play“ gleich, kommt von der Spur nichts an: Spur → „Externes Gerät“ an, Spur nicht stumm, MIDI-Clip mit Noten.`}</Txt>
                <Txt style={s.note}>Klingt der Synth hinter dem Beat, stelle „früher“ ein (Hardware und Bluetooth antworten etwas verzögert), klingt er zu früh, „später“.</Txt>
              </>
            )}
            <Txt style={s.note}>
              {sending
                ? `Diese Spuren senden: ${sending}.`
                : 'Noch keine Spur sendet. Öffne eine MIDI-Spur (Spur bearbeiten) und stelle „Externes Gerät (MIDI Out)“ auf An: ihre Noten spielen dann den Synth, im Takt mit dem Song.'}
            </Txt>
          </Section>

          <Section title="Fernsteuerung (Deskimon)">
            <View style={s.row}>
              <Chip variant={midi.remote ? 'on' : 'ghost'} accessibilityLabel="Fernsteuerung über Kanal 16" onPress={() => setRemote(!midi.remote)}>
                {midi.remote ? 'Fernsteuerung an' : 'Fernsteuerung aus'}
              </Chip>
            </View>
            <Txt style={s.note}>
              Ein Gerät wie dein Deskimon (ESP32-S3, per USB oder Bluetooth-MIDI) steuert damit die App: Kanal 16 = Befehle, Kanäle 2–15 spielen die MIDI-Spuren der Reihe nach (Kanal 2 = erste MIDI-Spur), Kanal 1 die ausgewählte Spur.
            </Txt>
            {midi.remote && (
              <>
                <Txt style={s.map}>
                  {listedRemoteNotes().map((n) => `Note ${n.note}: ${n.label}`).join('  ·  ')}
                </Txt>
                <Txt style={s.map}>{`CC ${TEMPO_CC}: Tempo = 100 + Wert BPM  ·  CC ${TRACK_CC} oder Program Change: Spur wählen (0 = erste)  ·  MIDI Start / Stop: Transport`}</Txt>
                <Txt style={s.note}>
                  {midi.outputs.some((o) => isRemotePort(o.name))
                    ? `Rückmeldung an „${midi.outputs.filter((o) => isRemotePort(o.name)).map((o) => o.name).join('“, „')}“: Start/Stop, Tempo (CC ${TEMPO_CC}) und Spur (CC ${TRACK_CC}) auf Kanal 16.`
                    : 'Heißt das Gerät „Deskimon“, „ESP32“ oder „LOOPVX Remote“, bekommt es Start/Stop, Tempo und die gewählte Spur zurück (Kanal 16), damit es im Takt mitgehen kann.'}
                </Txt>
              </>
            )}
          </Section>

          <Section title="Noten spielen">
            <Txt style={s.note}>
              {playsTrack
                ? `Tasten und Pads spielen „${playsTrack}“ mit ihrem Instrument und ihren Effekten. Mit ● in der Transportleiste nimmst du deine Noten ab dem Playhead auf (Einzähler und Rastern stehen unter „Aufnahme“).`
                : 'Wähle im Arrangement eine MIDI-Spur aus: Tasten und Pads spielen dann ihr Instrument. Bei einem Slicer oder dem 909-Kit liegen die Pads ab C1 (Note 36).'}
            </Txt>
            <Txt style={s.note}>
              {native
                ? 'Sendet die Spur an ein externes Gerät, gehen die Tasten dorthin weiter.'
                : 'Der Ton darf erst klingen, nachdem du die Seite einmal angetippt hast (Play, Taste, Schalter): das schreibt der Browser vor. Sendet die Spur an ein externes Gerät, gehen die Tasten dorthin weiter.'}
            </Txt>
          </Section>

          <Section title="Regler">
            <Txt style={s.note}>Die Drehregler und Fader deines Geräts steuern die ausgewählte Spur. Tippe „Lernen“ und bewege dann einen Regler, um ihn zuzuweisen.</Txt>
            {CC_TARGETS.map((t) => {
              const cc = ccOf(ccMap, t.id);
              const learning = midi.learn === t.id;
              return (
                <View key={t.id} style={s.target}>
                  <Txt style={s.targetName}>{t.label}</Txt>
                  <Txt style={s.cc}>{cc === undefined ? '–' : `CC ${cc}`}</Txt>
                  <Chip variant={learning ? 'on' : 'ghost'} accessibilityLabel={`${t.label}: Regler lernen`} onPress={() => startLearn(learning ? null : t.id)}>
                    {learning ? 'Bewege Regler …' : 'Lernen'}
                  </Chip>
                </View>
              );
            })}
            <View style={[s.row, { marginTop: 10 }]}>
              <Btn small accessibilityLabel="Regler zurücksetzen" onPress={() => { setCcMap({ ...DEFAULT_CC_MAP }); startLearn(null); }}>
                Standard-Belegung
              </Btn>
            </View>
          </Section>
        </>
      )}
    </Sheet>
  );
}

const s = StyleSheet.create({
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 8 },
  last: { color: C.accent, fontSize: 12, marginTop: 8, ...mono() },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  target: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  targetName: { flex: 1, fontSize: 13 },
  offset: { minWidth: 96, textAlign: 'center', ...mono(), fontSize: 12 },
  map: { color: C.text, fontSize: 11, lineHeight: 17, marginTop: 8, ...mono() },
  cc: { width: 56, ...mono(), fontSize: 12, color: C.muted, textAlign: 'right' },
});
