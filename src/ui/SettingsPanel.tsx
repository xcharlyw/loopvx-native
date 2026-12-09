import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { driveGrantedScope, driveLinked } from '../lib/drive';
import { DRIVE_RECONNECT_HINT, googleHasOldScopes } from '../lib/googleScopes';
import { errorText, setState, setUiScale, toast, useStore, type Panel } from '../lib/store';
import { resetSync, syncNow } from '../lib/sync';
import { connectDrive, signIn, signOut, useSession } from '../lib/supabase';
import { UI_SCALES, UI_SCALE_LABEL } from '../lib/uiScale';
import { Btn, Chip, Section, Txt } from './kit';
import { Sheet } from './Sheet';

/** Settings that used to be spread over Projekte and the Optionen menu (issue #142: the account first, easy to find). */
const MORE: { panel: Panel; label: string; note: string }[] = [
  { panel: 'eleven', label: 'ElevenLabs-Account', note: 'Eigener API-Key für AI Vocals und Stimmen' },
  { panel: 'midi', label: 'MIDI', note: 'Controller, externe Geräte, Fernsteuerung' },
  { panel: 'record', label: 'Aufnahme', note: 'Einzähler, Latenz, Quantisierung' },
  { panel: 'plugins', label: 'Ableton-Plugins', note: 'LOOPVX Bridge, Plugin-Schlüssel' },
];

export function SettingsPanel() {
  const session = useSession();
  const uiScale = useStore((st) => st.uiScale);

  return (
    <Sheet title="Einstellungen">
      <Section title="Konto & Google Drive">
        {session ? (
          <>
            <Txt style={s.label}>Angemeldet als</Txt>
            <View style={s.row}>
              <Txt numberOfLines={1} style={s.email}>
                {session.user.email}
              </Txt>
              <Btn small onPress={() => void signOut().then(resetSync)}>
                Abmelden
              </Btn>
            </View>
            <DriveSync />
          </>
        ) : (
          <>
            <Txt style={[s.note, { marginBottom: 13 }]}>
              Mit Google anmelden (nur das Konto). Projekte und Samples synchronisierst du danach über „Google Drive verbinden“: die App
              sieht nur den Ordner LOOPVX, den sie selbst anlegt.
            </Txt>
            <View style={{ flexDirection: 'row' }}>
              <Btn kind="primary" onPress={() => void signIn().catch((e) => toast(errorText(e), 'error'))}>
                Mit Google anmelden
              </Btn>
            </View>
          </>
        )}
      </Section>

      <Section title="Anzeige">
        <View style={s.chips}>
          {UI_SCALES.map((sc) => (
            <Chip key={sc} variant={uiScale === sc ? 'on' : 'ghost'} onPress={() => setUiScale(sc)}>
              {UI_SCALE_LABEL[sc]}
            </Chip>
          ))}
        </View>
      </Section>

      <Section title="Weitere Einstellungen">
        {MORE.map((m) => (
          <View key={m.panel} style={s.item}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt style={font(600)}>{m.label}</Txt>
              <Txt numberOfLines={1} style={s.note}>
                {m.note}
              </Txt>
            </View>
            <Btn small onPress={() => setState({ panel: m.panel })}>
              Öffnen
            </Btn>
          </View>
        ))}
      </Section>
    </Sheet>
  );
}

/** Drive sync status, last sync time and a manual sync button. */
function DriveSync() {
  const sync = useStore((st) => st.sync);
  const [linked, setLinked] = useState<boolean | null>(null);
  const [scope, setScope] = useState<string | null>(null);
  useEffect(() => {
    void driveLinked().then((ok) => {
      setLinked(ok);
      if (ok) void driveGrantedScope().then(setScope);
    });
  }, [sync.state]);

  const reconnect = () => void connectDrive().then(() => syncNow({ manual: true })).catch((e) => toast(errorText(e), 'error'));

  if (linked === null) return null;
  if (!linked || sync.needsSignIn) {
    return (
      <View style={{ marginTop: 12 }}>
        <Txt style={[s.note, { marginBottom: 10 }]}>
          {sync.needsSignIn
            ? sync.error
            : 'Google Drive ist noch nicht verbunden. Die App legt einen Ordner LOOPVX an und sieht nur Dateien darin, plus Dateien, die du selbst auswählst.'}
        </Txt>
        <View style={{ flexDirection: 'row' }}>
          <Btn kind="primary" onPress={reconnect}>
            Google Drive verbinden
          </Btn>
        </View>
      </View>
    );
  }
  const oldScopes = googleHasOldScopes(scope ?? undefined);

  const status =
    sync.state === 'syncing'
      ? 'Synchronisiere …'
      : sync.state === 'error'
        ? `Fehler: ${sync.error}`
        : sync.lastSyncAt
          ? `Synchronisiert um ${new Date(sync.lastSyncAt).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })}`
          : 'Noch nicht synchronisiert';
  return (
    <View style={{ marginTop: 12, gap: 10 }}>
      <View style={s.row}>
        <Txt numberOfLines={sync.state === 'error' ? 6 : 2} style={[s.note, { flex: 1 }, sync.state === 'error' && { color: C.danger }]}>
          {`Google Drive · ${status}`}
        </Txt>
        <Btn small disabled={sync.state === 'syncing'} onPress={() => void syncNow({ manual: true })}>
          Jetzt synchronisieren
        </Btn>
      </View>
      {sync.state !== 'error' && sync.warning ? <Txt style={[s.note, { color: C.danger }]}>{sync.warning}</Txt> : null}
      {oldScopes ? (
        <View style={{ gap: 8 }}>
          <Txt style={[s.note, { color: C.danger }]}>{DRIVE_RECONNECT_HINT}</Txt>
          <View style={{ flexDirection: 'row' }}>
            <Btn kind="primary" small onPress={reconnect}>
              Google Drive neu verbinden
            </Btn>
          </View>
        </View>
      ) : null}
      <Txt style={s.note}>Ordner „LOOPVX“ in deinem Google Drive. Die App sieht nur diesen Ordner und Dateien, die du selbst auswählst. Änderungen werden automatisch nach ein paar Sekunden abgeglichen.</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  label: { color: C.muted, fontSize: 12, marginBottom: 2 },
  email: { flex: 1, ...font(700), fontSize: 16 },
  note: { color: C.muted, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
});
