import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { C, font, mono } from '../constants/theme';
import { dropInboxItem, importInboxItem, loadInbox, type InboxItem } from '../lib/abletonInbox';
import { duplicateProject, exportProjectFile, importProjectFile } from '../lib/actions';
import { createProject } from '../lib/project';
import { errorText, getState, openProject, setState, toast, updateProject, useStore } from '../lib/store';
import { useSession } from '../lib/supabase';
import { db } from '../storage/db';
import type { Project } from '../types';
import { Copy, Export, Plus, Trash, Upload } from './icons';
import { confirmDestructive } from './confirm';
import { Btn, IconBtn, Section, Txt } from './kit';
import { Sheet } from './Sheet';

export function ProjectsPanel() {
  const current = useStore((st) => st.project);
  const [projects, setProjects] = useState<Project[]>([]);
  const session = useSession();

  const reload = async () => {
    const byId = new Map((await db.getProjects()).map((p) => [p.id, p]));
    const cur = getState().project;
    byId.set(cur.id, cur);
    setProjects([...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt));
  };

  useEffect(() => {
    void reload();
  }, []);

  const create = async () => {
    const p = createProject(`Projekt ${projects.length + 1}`, current.bpm, current.key);
    await db.putProject(p);
    await openProject(p);
  };

  // In-app confirmation (not window.confirm: browsers and embedded views may suppress it and the tap then did nothing).
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const remove = async (p: Project) => {
    setPendingDelete(null);
    try {
      await db.deleteProject(p.id);
      if (p.id === getState().project.id) await openProject(createProject());
      await reload();
      toast(`Projekt „${p.name}“ gelöscht.`);
    } catch (e) {
      toast(`„${p.name}“ konnte nicht gelöscht werden: ${errorText(e)}`, 'error');
    }
  };

  // Arrangements the SAMPLEVX Bridge sent from Ableton (only when signed in; quietly empty otherwise).
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  useEffect(() => {
    loadInbox().then(setInbox, () => setInbox([]));
  }, []);
  const importFromAbleton = async (it: InboxItem) => {
    try {
      toast(await importInboxItem(it));
      setInbox((list) => list.filter((x) => x.id !== it.id));
      await reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const discard = async (it: InboxItem) => {
    if (!(await confirmDestructive(`„${it.name}“ verwerfen?`, 'Das aus Ableton geschickte Arrangement wird gelöscht (in Live bleibt alles).', 'Verwerfen'))) return;
    try {
      await dropInboxItem(it.id);
      setInbox((list) => list.filter((x) => x.id !== it.id));
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <Sheet title="Projekte">
      <Section title="Aktuelles Projekt">
        <TextInput
          style={s.input}
          value={current.name}
          onChangeText={(name) => updateProject((p) => ({ ...p, name }), { reschedule: false })}
          accessibilityLabel="Projektname"
        />
        <View style={s.row}>
          <Btn kind="primary" onPress={() => void create()}>
            <Plus size={16} color={C.accentInk} />
            Neues Projekt
          </Btn>
          <Btn onPress={() => void importProjectFile()}>
            <Upload size={16} />
            Datei öffnen
          </Btn>
        </View>
      </Section>

      {inbox.length > 0 && (
        <Section title="Aus Ableton">
          <Txt style={[s.note, { marginBottom: 4 }]}>Von der SAMPLEVX Bridge geschickt („An LOOPVX senden“): Spuren, Clips, MIDI-Noten, Tempo und Locators. Audio-Clips bekommen das Sample aus deiner Library mit demselben Dateinamen.</Txt>
          {inbox.map((it) => (
            <View key={it.id} style={s.item}>
              <View style={{ flex: 1 }}>
                <Txt style={{ color: C.text, fontSize: 14 }} numberOfLines={1}>
                  {it.name}
                </Txt>
                <Txt style={s.meta}>{`${(it.data.tracks ?? []).length} Spuren · ${Math.round(it.data.tempo ?? 0)} BPM · ${new Date(it.created_at).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' })}`}</Txt>
              </View>
              <Btn small accessibilityLabel={`${it.name} importieren`} onPress={() => void importFromAbleton(it)}>
                Öffnen
              </Btn>
              <IconBtn accessibilityLabel={`${it.name} verwerfen`} onPress={() => void discard(it)}>
                <Trash size={16} />
              </IconBtn>
            </View>
          ))}
        </Section>
      )}

      <Section title="Alle Projekte">
        <Txt style={[s.note, { marginBottom: 4 }]}>Doppel-Symbol: Kopie des Projekts anlegen. Pfeil-Symbol: Projekt samt Samples als .loopvx-Datei sichern (Backup, auch ohne Google Drive).</Txt>
        {projects.map((p) => (
          <View key={p.id}>
          <View style={s.item}>
            <Pressable style={{ flex: 1, minWidth: 0 }} onPress={() => void openProject(p)}>
              <Txt numberOfLines={1} style={font(p.id === current.id ? 700 : 500)}>
                {p.name}
              </Txt>
              <Txt numberOfLines={1} style={s.meta}>
                {p.bpm} BPM · {p.key} · {new Date(p.updatedAt).toLocaleString('de-AT')}
              </Txt>
            </Pressable>
            <IconBtn onPress={() => void duplicateProject(p.id === current.id ? current : p)} accessibilityLabel="Projekt duplizieren">
              <Copy size={16} />
            </IconBtn>
            <IconBtn onPress={() => void exportProjectFile(p.id === current.id ? current : p)} accessibilityLabel="Als Datei sichern">
              <Export size={16} />
            </IconBtn>
            <IconBtn onPress={() => setPendingDelete(pendingDelete === p.id ? null : p.id)} accessibilityLabel={`Projekt „${p.name}“ löschen`}>
              <Trash size={16} />
            </IconBtn>
          </View>
          {pendingDelete === p.id && (
            <View style={s.row}>
              <Txt style={[s.note, { flex: 1 }]}>{`„${p.name}“ wirklich löschen?${p.id === current.id ? ' Es ist gerade offen, danach startet ein neues leeres Projekt.' : ''} Das lässt sich nicht rückgängig machen.`}</Txt>
              <Btn small onPress={() => setPendingDelete(null)}>
                Abbrechen
              </Btn>
              <Btn small kind="primary" accessibilityLabel={`„${p.name}“ endgültig löschen`} onPress={() => void remove(p)}>
                Löschen
              </Btn>
            </View>
          )}
          </View>
        ))}
      </Section>

      {/* Issue #142: the account and Drive sync live in Einstellungen now; this row points there. */}
      <Section title="Konto & Google-Drive-Sync">
        <View style={s.row}>
          <Txt numberOfLines={1} style={[s.note, { flex: 1 }]}>
            {session ? session.user.email : 'Nicht angemeldet'}
          </Txt>
          <Btn small onPress={() => setState({ panel: 'settings' })}>
            Einstellungen
          </Btn>
        </View>
      </Section>
    </Sheet>
  );
}

const s = StyleSheet.create({
  input: {
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    paddingHorizontal: 12,
    marginBottom: 8,
    color: C.text,
    ...font(400),
    fontSize: 14,
    outlineWidth: 0,
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
  meta: { ...mono(), fontSize: 11, color: C.muted },
  note: { color: C.muted, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
});
