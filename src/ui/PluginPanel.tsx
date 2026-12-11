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
/** The .dmg built by .github/workflows/bridge-installer.yml (release "bridge-latest"; the repository is private, so GitHub asks for the login). */
const VST_RELEASE = 'https://github.com/xcharlyw/samplevx-native/releases/tag/session-notes-latest';
const MAC_INSTALLER = 'https://github.com/xcharlyw/samplevx-native/releases/tag/bridge-latest';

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
    if (!(await confirmDestructive('Schlüssel löschen?', 'Eine Bridge mit diesem Schlüssel kann danach nichts mehr erzeugen, bis du einen neuen einträgst.', 'Löschen'))) return;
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
      <Section title="SAMPLEVX in Ableton Live">
        <Txt style={s.note}>
          <Txt style={s.strong}>SAMPLEVX Bridge</Txt>: ein Max-for-Live-Gerät für Live 12 Suite (Mac) mit sechs Seiten und einem eigenen Fenster, wie Splice Bridge. <Txt style={s.strong}>Vocals</Txt> erzeugt Vocals mit ElevenLabs und legt sie als Audio-Clip auf die Spur, auf der die Bridge liegt.{' '}
          <Txt style={s.strong}>Arranger</Txt> lässt Gemini den Aufbau planen und kopiert deine Session-Loops ins Arrangement, mit Locators. <Txt style={s.strong}>Vorlagen</Txt> speichert bis zu 20 deiner fertigen Projekte (Spuren, Abschnitte, wann welche Spur spielt) und baut neue danach, auch offline; „Track bauen“ hier in der App kann sie auch nutzen. <Txt style={s.strong}>Projekte</Txt> öffnet deine SAMPLEVX-Projekte in Live und schickt ein Arrangement aus Live hierher (Projekte → Aus Ableton). Tempo und Tonart kommen aus deinem Live-Set.
        </Txt>
        <View style={s.row}>
          <Btn kind="primary" small accessibilityLabel="Installer für den Mac" onPress={() => void Linking.openURL(MAC_INSTALLER)}>
            Installer für den Mac (.dmg)
          </Btn>
          <Btn small accessibilityLabel="SAMPLEVX Bridge herunterladen" onPress={download}>
            ZIP
          </Btn>
          <Btn small accessibilityLabel="Session Notes als VST3 und AU" onPress={() => void Linking.openURL(VST_RELEASE)}>
            Session Notes VST3 / AU
          </Btn>
        </View>
        <Txt style={s.note}>
          Im selben Paket liegt <Txt style={s.strong}>LOOPVX Session Notes</Txt>: eine kleine Checkliste (Drums, Bass, Synths, Vocals, FX mit je 8 Zeilen, BPM von Live, sechs Skins) als eigenes Gerät, ohne Schlüssel und ohne Internet. Dieselbe Liste gibt es in der App unter Erstellen → „Session Notes …“.{' '}
          Der Installer legt die Bridge in deine User Library (Live: Orte → User Library → Presets → Audio Effects → Max Audio Effect → LOOPVX). Auf eine Spur ziehen, dann „⧉ Fenster“ öffnet das große SAMPLEVX-Fenster, das du frei verschieben kannst.
          Ohne Installer: den Ordner „LOOPVX Ableton“ aus dem ZIP entpacken und an einen festen Ort legen (z. B. Musik/Ableton/User Library/Presets/Audio Effects/Max Audio Effect). Die .js-Dateien bleiben neben der Bridge. Dann die Bridge auf eine Audiospur ziehen und unten den Schlüssel eintragen.
        </Txt>
      </Section>

      <Section title="Plugin-Schlüssel" style={{ marginTop: 12 }}>
        <Txt style={s.note}>Mit dem Schlüssel meldet sich die Bridge bei SAMPLEVX an (kein Google-Login in Ableton). Er wird nur einmal angezeigt; es gelten dieselben Credits und Freigaben wie in der App.</Txt>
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
            <Txt style={s.note}>In Ableton ins Feld „Plugin-Schlüssel“ der SAMPLEVX Bridge einfügen und „Speichern“ drücken. Er gilt für jede Bridge auf diesem Mac.</Txt>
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
