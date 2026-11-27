import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { C, mono } from '../constants/theme';
import { ABLETON_ZIP, copyText, createPluginKey, deletePluginKey, listPluginKeys, shortDate, type PluginKey } from '../lib/pluginKeys';
import { errorText, toast } from '../lib/store';
import { confirmDestructive } from './confirm';
import { Btn, Section, Txt } from './kit';
import { Sheet } from './Sheet';

const HOST = 'https://loopvx-native.vercel.app';

/** Optionen → "Ableton-Plugins …": the Max for Live devices (AI Vocals, AI Arranger) and the keys they sign in with. */
export function PluginPanel() {
  const [keys, setKeys] = useState<PluginKey[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setKeys(await listPluginKeys());
    } catch (e) {
      setKeys([]);
      toast(errorText(e), 'error');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    try {
      const key = await createPluginKey('Ableton');
      setFresh(key);
      toast((await copyText(key)) ? 'Schlüssel erstellt und kopiert.' : 'Schlüssel erstellt.');
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (k: PluginKey) => {
    if (!(await confirmDestructive('Schlüssel löschen?', 'Geräte mit diesem Schlüssel können danach nichts mehr erzeugen, bis du einen neuen einträgst.', 'Löschen'))) return;
    try {
      await deletePluginKey(k.id);
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const download = () => {
    const url = Platform.OS === 'web' ? ABLETON_ZIP : HOST + ABLETON_ZIP;
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.location.href = url;
    else void Linking.openURL(url);
  };

  return (
    <Sheet title="Ableton-Plugins">
      <Section title="LOOPVX in Ableton Live">
        <Txt style={s.note}>
          Zwei Max-for-Live-Geräte für Live 12 Suite (Mac): <Txt style={s.strong}>AI Vocals</Txt> erzeugt Vocals mit ElevenLabs und legt sie als Audio-Clip auf die Spur, auf der das Gerät liegt.{' '}
          <Txt style={s.strong}>AI Arranger</Txt> lässt Gemini den Aufbau planen und kopiert deine Session-Loops ins Arrangement, mit Locators, und speichert bis zu 20 deiner fertigen Projekte als <Txt style={s.strong}>Aufbau-Vorlagen</Txt> (Spuren, Abschnitte, wann welche Spur spielt), nach denen er neue Projekte baut. Tempo und Tonart kommen aus deinem Live-Set.
        </Txt>
        <View style={s.row}>
          <Btn kind="primary" small accessibilityLabel="Ableton-Geräte herunterladen" onPress={download}>
            Geräte herunterladen (ZIP)
          </Btn>
        </View>
        <Txt style={s.note}>
          Den Ordner „LOOPVX Ableton“ entpacken und an einen festen Ort legen (z. B. Musik/Ableton/User Library/Presets/Audio Effects/Max Audio Effect). Die .js-Dateien bleiben neben den Geräten. Dann ein Gerät auf eine Audiospur ziehen und unten den Schlüssel eintragen.
        </Txt>
      </Section>

      <Section title="Plugin-Schlüssel" style={{ marginTop: 12 }}>
        <Txt style={s.note}>Mit dem Schlüssel melden sich die Geräte bei LOOPVX an (kein Google-Login in Ableton). Er wird nur einmal angezeigt; es gelten dieselben Credits und Freigaben wie in der App.</Txt>
        <View style={s.row}>
          <Btn small accessibilityLabel="Schlüssel erstellen" disabled={busy} onPress={() => void create()}>
            {busy ? 'erstellt …' : 'Schlüssel erstellen'}
          </Btn>
        </View>
        {fresh && (
          <View style={s.fresh}>
            <Txt selectable style={s.key}>
              {fresh}
            </Txt>
            <View style={s.row}>
              <Btn small accessibilityLabel="Schlüssel kopieren" onPress={() => void copyText(fresh).then((ok) => toast(ok ? 'Kopiert.' : 'Bitte markieren und kopieren.'))}>
                Kopieren
              </Btn>
            </View>
            <Txt style={s.note}>In Ableton ins Feld „Plugin-Schlüssel“ eines LOOPVX-Geräts einfügen und „Speichern“ drücken. Er gilt für beide Geräte.</Txt>
          </View>
        )}
        {keys === null ? (
          <Txt style={s.note}>lädt …</Txt>
        ) : keys.length === 0 ? (
          <Txt style={s.note}>Noch kein Schlüssel.</Txt>
        ) : (
          keys.map((k) => (
            <View key={k.id} style={s.item}>
              <Txt style={[s.note, { flex: 1, marginBottom: 0 }]}>{`${k.label} · erstellt ${shortDate(k.created_at)} · zuletzt benutzt ${shortDate(k.last_used)}`}</Txt>
              <Btn small accessibilityLabel={`Schlüssel vom ${shortDate(k.created_at)} löschen`} onPress={() => void remove(k)}>
                Löschen
              </Btn>
            </View>
          ))
        )}
      </Section>
    </Sheet>
  );
}

const s = StyleSheet.create({
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginBottom: 6 },
  strong: { color: C.text, fontSize: 12 },
  row: { flexDirection: 'row', gap: 8, marginVertical: 6, flexWrap: 'wrap' },
  fresh: { borderWidth: 1, borderColor: C.accent, borderRadius: 8, padding: 10, marginVertical: 6 },
  key: { color: C.accent, ...mono(), fontSize: 12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line },
});
