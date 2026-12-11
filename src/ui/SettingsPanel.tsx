import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { driveGrantedScope, driveLinked } from '../lib/drive';
import { usedSampleIds } from '../lib/duplicates';
import { DRIVE_RECONNECT_HINT, googleHasOldScopes } from '../lib/googleScopes';
import { deleteSample } from '../lib/samples';
import { errorText, getState, removeSamples, setState, setUiScale, toast, useStore, type Panel } from '../lib/store';
import { canRemoveProblem, problemKindText, withoutProblems, type SyncProblem } from '../lib/syncNotice';
import { db } from '../storage/db';
import { confirmDestructive } from './confirm';
import { resetSync, syncNow } from '../lib/sync';
import { isEmailOnlyUser } from '../lib/emailAuth';
import { connectDrive, signIn, signOut, useSession } from '../lib/supabase';
import { UI_SCALES, UI_SCALE_LABEL } from '../lib/uiScale';
import { Btn, Chip, Section, Txt } from './kit';
import { Sheet } from './Sheet';

/** Settings that used to be spread over Projekte and the Optionen menu (issue #142: the account first, easy to find). */
const MORE: { panel: Panel; label: string; note: string }[] = [
  { panel: 'eleven', label: 'ElevenLabs-Account', note: 'Eigener API-Key für AI Vocals und Stimmen' },
  { panel: 'midi', label: 'MIDI', note: 'Controller, externe Geräte, Fernsteuerung' },
  { panel: 'record', label: 'Aufnahme', note: 'Einzähler, Latenz, Quantisierung' },
  { panel: 'plugins', label: 'Ableton-Plugins', note: 'SAMPLEVX Bridge, Plugin-Schlüssel' },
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
            {isEmailOnlyUser(session.user) ? (
              <Txt style={[s.note, { marginTop: 12 }]}>
                Google Drive ist für dieses E-Mail-Konto nicht verbunden. Projekte und Samples bleiben auf diesem Gerät; für die Drive-Synchronisierung melde dich mit Google an.
              </Txt>
            ) : (
              <DriveSync />
            )}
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
      {sync.state !== 'error' && sync.problems?.length ? <SyncProblems problems={sync.problems} /> : null}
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

const SHOWN = 8;

/** The samples the last sync could not bring to Drive, with a way out (issue #157): remove the ones without audio, retry the rest. */
function SyncProblems({ problems }: { problems: SyncProblem[] }) {
  const [busy, setBusy] = useState(false);
  const missing = problems.filter((p) => p.kind === 'missing');
  const unchecked = problems.filter((p) => p.kind === 'unchecked');
  const failed = problems.filter((p) => p.kind === 'failed');

  const remove = async (ids: string[]) => {
    const doomed = getState().samples.filter((x) => ids.includes(x.id));
    if (!doomed.length) return;
    const used = usedSampleIds([...(await db.getProjects()), getState().project]);
    const inUse = doomed.filter((x) => used.has(x.id)).length;
    const ok = await confirmDestructive(
      doomed.length === 1 ? `„${doomed[0].name}“ entfernen?` : `${doomed.length} Samples ohne Audio entfernen?`,
      `Ihr Audio ist weder auf diesem Gerät noch in Google Drive, sie spielen also nirgends.${inUse ? ` ${inUse} davon steht in einem Projekt: diese Clips bleiben stumm.` : ''} Liegen sie noch auf einem anderen Gerät, dort synchronisieren statt entfernen.`,
      'Entfernen',
    );
    if (!ok) return;
    setBusy(true);
    try {
      await removeSamples(doomed, deleteSample);
      const gone = new Set(doomed.map((x) => x.id));
      setState((st) => {
        const next = withoutProblems(st.sync.problems, gone);
        return { sync: { ...st.sync, problems: next.problems, warning: next.warning } };
      });
      toast(`${doomed.length} Sample(s) entfernt`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const rows = [...missing, ...unchecked, ...failed];
  return (
    <View style={{ gap: 2 }}>
      {rows.slice(0, SHOWN).map((p) => (
        <View key={p.id} style={s.problem}>
          <Txt numberOfLines={1} style={[s.note, { flex: 1 }]}>
            {p.name}
          </Txt>
          <Txt style={[s.note, { fontSize: 11, flexShrink: 1 }]}>{problemKindText(p.kind)}</Txt>
          {canRemoveProblem(p.kind) ? (
            <Btn small disabled={busy} onPress={() => void remove([p.id])}>
              Entfernen
            </Btn>
          ) : null}
        </View>
      ))}
      {rows.length > SHOWN ? <Txt style={s.note}>{`und ${rows.length - SHOWN} weitere`}</Txt> : null}
      <View style={[s.row, { marginTop: 6 }]}>
        {missing.length > 1 ? (
          <Btn small disabled={busy} onPress={() => void remove(missing.map((p) => p.id))}>
            {`Alle ${missing.length} ohne Audio entfernen`}
          </Btn>
        ) : null}
        {failed.length || unchecked.length ? (
          <Btn small disabled={busy} onPress={() => void syncNow({ manual: true })}>
            Erneut versuchen
          </Btn>
        ) : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  problem: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
  label: { color: C.muted, fontSize: 12, marginBottom: 2 },
  email: { flex: 1, ...font(700), fontSize: 16 },
  note: { color: C.muted, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
});
