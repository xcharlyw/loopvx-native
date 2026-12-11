import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { C, mono } from '../constants/theme';
import { clearElevenKey, loadElevenKey, maskKey, saveElevenKey } from '../lib/elevenKey';
import { toast } from '../lib/store';
import { listStockVoices } from '../lib/voices';
import { Btn, Section, Txt } from './kit';
import { Sheet } from './Sheet';

/** Everybody uses their own ElevenLabs account: the key is kept on this device and sent with each request. */
export function ElevenPanel() {
  const [stored, setStored] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadElevenKey().then(setStored);
  }, []);

  const save = async () => {
    if (!(await saveElevenKey(draft))) {
      toast('Das sieht nicht wie ein ElevenLabs-Key aus. Kopiere ihn ohne Leerzeichen aus elevenlabs.io → Developers → API Keys.');
      return;
    }
    setDraft('');
    setStored(await loadElevenKey());
    toast('ElevenLabs-Key gespeichert.');
  };

  const test = async () => {
    setBusy(true);
    try {
      const voices = await listStockVoices();
      toast(`Dein ElevenLabs-Account antwortet (${voices.length} Stimmen).`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Der Key funktioniert nicht.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    await clearElevenKey();
    setStored(null);
    toast('ElevenLabs-Key entfernt.');
  };

  return (
    <Sheet title="ElevenLabs-Account">
      <Section title="Dein Key">
        <Txt style={s.note}>
          AI Vocals und Stimmen klonen laufen über dein eigenes ElevenLabs-Konto (Stems trennen nur, wenn SAMPLEVX dafür nicht Demucs nutzt): Die Credits werden bei dir abgebucht, nicht bei jemand anderem.
        </Txt>
        {stored ? (
          <>
            <Txt style={s.key}>{maskKey(stored)}</Txt>
            <View style={s.row}>
              <Btn small accessibilityLabel="Key testen" disabled={busy} onPress={() => void test()}>
                {busy ? 'testet …' : 'Testen'}
              </Btn>
              <Btn small accessibilityLabel="Key entfernen" onPress={() => void remove()}>
                Entfernen
              </Btn>
            </View>
          </>
        ) : (
          <Txt style={s.note}>Noch kein Key eingetragen.</Txt>
        )}
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={stored ? 'Neuen Key einfügen …' : 'Key einfügen (sk_…)'}
          placeholderTextColor={C.dim}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          accessibilityLabel="ElevenLabs API-Key"
          style={s.input}
        />
        <View style={s.row}>
          <Btn small kind="primary" accessibilityLabel="Key speichern" disabled={!draft.trim()} onPress={() => void save()}>
            Speichern
          </Btn>
        </View>
      </Section>

      <Section title="So kommst du an den Key">
        <Txt style={s.note}>1. Konto auf elevenlabs.io anlegen oder anmelden.</Txt>
        <Txt style={s.note}>2. Developers → API Keys → „Create API Key“.</Txt>
        <Txt style={s.note}>3. Wenn du Berechtigungen einschränkst: Text to Speech, Music, Voices (lesen und schreiben) und Audio-Isolation/Stem-Trennung freigeben. Am einfachsten ist ein Key ohne Einschränkung.</Txt>
        <Txt style={s.note}>4. Hier einfügen und speichern. Der Key bleibt auf diesem Gerät (nicht in Drive, nicht auf dem Server) und wird nur mit deinen Anfragen an ElevenLabs weitergereicht.</Txt>
        <Txt style={s.note}>Geklonte Stimmen gehören zu dem Konto, mit dem sie angelegt wurden: wechselst du den Key, lege sie neu an.</Txt>
      </Section>
    </Sheet>
  );
}

const s = StyleSheet.create({
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginBottom: 6 },
  key: { color: C.text, ...mono(), fontSize: 13, marginBottom: 8 },
  row: { flexDirection: 'row', gap: 8, marginVertical: 6 },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 8, color: C.text, paddingHorizontal: 10, paddingVertical: 8, ...mono(), fontSize: 13, marginTop: 6 },
});
