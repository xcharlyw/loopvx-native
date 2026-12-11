import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { C, font } from '../constants/theme';
import { NOTE_CATS, NOTE_ROWS, clearTasks, notesOf, notesText, resetInfo, setInfo, setTask, type NotesInfo, type SessionNotes } from '../lib/sessionNotes';
import { toast, updateProject, useStore } from '../lib/store';
import { confirmDestructive } from './confirm';
import { useSmall } from './hooks';
import { Chip, Txt } from './kit';
import { Sheet } from './Sheet';

/** Every edit goes through updateProject: undo, autosave and Drive sync carry the notes like any project data. */
const edit = (fn: (n: SessionNotes) => SessionNotes) => updateProject((p) => ({ ...p, notes: fn(notesOf(p)) }), { reschedule: false, merge: true });

/** One checklist row: a fixed number 1-8 and a text. The text is saved when the field loses focus or Enter is pressed. */
function NoteRow({ c, r, text }: { c: number; r: number; text: string }) {
  const [draft, setDraft] = useState(text);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(text);
  }, [text]);
  const commit = () => {
    focused.current = false;
    if (draft !== text) edit((n) => setTask(n, c, r, draft));
  };
  return (
    <View style={s.row}>
      <Txt style={s.num}>{r + 1}</Txt>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        onFocus={() => (focused.current = true)}
        onBlur={commit}
        onSubmitEditing={commit}
        placeholder={`${NOTE_CATS[c]} ${r + 1}`}
        placeholderTextColor={C.dim}
        style={s.input}
        returnKeyType="done"
        selectTextOnFocus
      />
    </View>
  );
}

function Column({ c, notes }: { c: number; notes: SessionNotes }) {
  return (
    <View style={s.col}>
      <View style={s.colHead}>
        <View style={s.chip} />
        <Txt style={s.colTitle}>{NOTE_CATS[c]}</Txt>
      </View>
      {Array.from({ length: NOTE_ROWS }, (_, r) => (
        <NoteRow key={r} c={c} r={r} text={notes.tasks[c][r]} />
      ))}
    </View>
  );
}

function InfoField({ label, field, value, placeholder, readOnly }: { label: string; field?: keyof NotesInfo; value: string; placeholder?: string; readOnly?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <View style={s.info}>
      <Txt style={s.infoLabel}>{label}</Txt>
      <TextInput
        value={draft}
        editable={!readOnly}
        onChangeText={setDraft}
        onBlur={() => field && draft !== value && edit((n) => setInfo(n, field, draft))}
        onSubmitEditing={() => field && draft !== value && edit((n) => setInfo(n, field, draft))}
        placeholder={placeholder}
        placeholderTextColor={C.dim}
        style={[s.input, s.infoInput, readOnly && { color: C.muted }]}
      />
    </View>
  );
}

/**
 * SESSION NOTES (Karl: "a note taking feature in SAMPLEVX, and an extra Max for Live plugin"): a production checklist, five categories
 * (DRUMS, BASS, SYNTHS, VOCALS, FX) of eight rows, saved with the project. Wide screens show the five columns side by side, a phone one
 * category at a time. The Max for Live device "LOOPVX Session Notes" has the same layout inside Live.
 */
export function NotesPanel() {
  const small = useSmall();
  const project = useStore((st) => st.project);
  const notes = notesOf(project);
  const [cat, setCat] = useState(0);
  const reset = async (title: string, message: string, run: (n: SessionNotes) => SessionNotes) => {
    if (await confirmDestructive(title, message, 'Reset')) edit(run);
  };
  return (
    <Sheet title="Session Notes">
      <Txt style={s.sub}>Saved with the project</Txt>
      {small ? (
        <>
          <View style={s.tabs}>
            {NOTE_CATS.map((name, c) => (
              <Chip key={name} variant={cat === c ? 'on' : 'ghost'} onPress={() => setCat(c)}>
                {name}
              </Chip>
            ))}
          </View>
          <Column c={cat} notes={notes} />
        </>
      ) : (
        <View style={s.cols}>
          {NOTE_CATS.map((_, c) => (
            <Column key={c} c={c} notes={notes} />
          ))}
        </View>
      )}
      <View style={s.infoRow}>
        <InfoField label="PROJECT" field="project" value={notes.info.project} placeholder={project.name} />
        <InfoField label="BPM" value={String(Math.round(project.bpm * 100) / 100)} readOnly />
        <InfoField label="KEY" field="key" value={notes.info.key} placeholder={project.key} />
        <InfoField label="GENRE" field="genre" value={notes.info.genre} placeholder="Hard Techno" />
        <InfoField label="DATE" field="date" value={notes.info.date} />
      </View>
      <View style={s.actions}>
        <Chip onPress={() => reset('Clear all tasks?', 'All 40 texts will be emptied.', clearTasks)}>Clear all tasks</Chip>
        <Chip onPress={() => reset('Reset project info?', 'Project, key and genre are emptied, the date is today again.', resetInfo)}>Reset info</Chip>
        <Chip
          onPress={() => {
            const text = notesText(notes, project);
            const nav = typeof navigator !== 'undefined' ? navigator : undefined;
            if (nav?.clipboard) void nav.clipboard.writeText(text).then(() => toast('Session notes copied.'));
            else toast(text);
          }}
        >
          Copy as text
        </Chip>
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  sub: { color: C.muted, fontSize: 12, marginBottom: 10 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  cols: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  col: { flex: 1, minWidth: 150, backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 10 },
  colHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  chip: { width: 14, height: 14, borderRadius: 4, backgroundColor: C.accent },
  colTitle: { color: C.text, fontSize: 16, letterSpacing: 1, ...font(700) },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: C.lineSoft, paddingVertical: 3 },
  num: { width: 22, textAlign: 'center', color: C.accent, fontSize: 16, ...font(700) },
  input: { flex: 1, color: C.text, ...font(500), fontSize: 15, paddingVertical: 7, paddingHorizontal: 6, outlineWidth: 0, minWidth: 0 },
  infoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 },
  info: { flexGrow: 1, flexBasis: 120 },
  infoLabel: { color: C.muted, fontSize: 10, letterSpacing: 1, ...font(700) },
  infoInput: { backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line, borderRadius: 8, marginTop: 3 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
});
