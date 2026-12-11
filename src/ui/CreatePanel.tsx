import { Pressable, StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { createMidiClipOnTrack } from '../lib/actions';
import { uploadFromDevice } from '../lib/deviceUpload';
import { trackKind } from '../lib/project';
import { errorText, getState, setState, toast } from '../lib/store';
import { addTrack, newProject } from './commands';
import { Txt } from './kit';
import { Sheet } from './Sheet';

// The centre "Erstellen" button (issue #181): one sheet with the things a producer starts with.

/** A MIDI clip at the playhead: on the selected MIDI track, else on a new MIDI track. */
function newMidiClip() {
  const st = getState();
  const sel = st.project.tracks.find((t) => t.id === st.selectedTrackId);
  if (!sel || trackKind(sel) !== 'midi') addTrack(true);
  const id = getState().selectedTrackId;
  if (id) createMidiClipOnTrack(id);
}

interface Item {
  label: string;
  hint: string;
  icon: string;
  run: () => void;
}

const ITEMS: Item[] = [
  { label: 'Neues Projekt', hint: 'Leeres Projekt anlegen und öffnen', icon: '✚', run: () => void newProject() },
  { label: 'MIDI-Clip', hint: 'Leerer Clip am Cursor, öffnet den Piano Roll', icon: '♪', run: newMidiClip },
  { label: 'AI Vocals', hint: 'Vocals aus einem Text erzeugen', icon: '✦', run: () => setState({ panel: 'none', vocalsOpen: true }) },
  {
    label: 'Sample importieren',
    hint: 'Audio oder MIDI vom Gerät in die Library',
    icon: '⤓',
    run: () => void uploadFromDevice().catch((e) => toast(errorText(e), 'error')),
  },
  { label: 'Audio-Spur', hint: 'Neue Spur für Samples und Aufnahmen', icon: '≋', run: () => addTrack(false) },
  { label: 'MIDI-Spur', hint: 'Neue Spur für Noten und Instrumente', icon: '▤', run: () => addTrack(true) },
  { label: 'AI Arranger', hint: 'Ein ganzes Arrangement planen lassen', icon: '◈', run: () => setState({ panel: 'arranger' }) },
  { label: 'AI Songtext', hint: 'Textideen für Hooks und Strophen', icon: '✎', run: () => setState({ panel: 'songtext' }) },
  { label: 'Projekte öffnen', hint: 'Alle Projekte, Kopien und Backups', icon: '☰', run: () => setState({ panel: 'projects' }) },
];

/** These do not open a panel themselves, so the sheet is closed for them. */
const CLOSES_FIRST = new Set(['Neues Projekt', 'Sample importieren', 'Audio-Spur', 'MIDI-Spur']);

export function CreatePanel() {
  return (
    <Sheet title="Erstellen">
      <View style={s.grid}>
        {ITEMS.map((it) => (
          <Pressable
            key={it.label}
            accessibilityRole="button"
            accessibilityLabel={it.label}
            onPress={() => {
              // The sheet closes first, so a panel the action opens is not closed again.
              if (CLOSES_FIRST.has(it.label)) setState({ panel: 'none' });
              it.run();
            }}
            style={({ pressed }) => [s.item, pressed && { backgroundColor: C.panel2 }]}
          >
            <View style={s.icon}>
              <Txt style={s.iconText}>{it.icon}</Txt>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt style={s.label}>{it.label}</Txt>
              <Txt style={s.hint} numberOfLines={2}>
                {it.hint}
              </Txt>
            </View>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  grid: { gap: 8, padding: 14 },
  item: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(198,255,61,0.13)' },
  iconText: { ...font(700), fontSize: 18, color: C.accent },
  label: { ...font(600), fontSize: 15 },
  hint: { fontSize: 12, color: C.muted },
});
