import { useMemo, useState, type MutableRefObject } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { C, font, mono } from '../../constants/theme';
import { presetHitCounts, sampleMatches, shortKey } from '../../lib/browser';
import { KEY_NOTES, keyPicked, type KeyPick } from '../../lib/keyFilter';
import { allFolders, childFolders, isStemSample, moveSamples, normPath, parentOf, prettyPath, samplesIn } from '../../lib/folders';
import { SAMPLE_TYPES, TYPE_CATEGORY, TYPE_LABEL } from '../../audio/category';
import type { KickKind } from '../../lib/kickKind';
import { sampleFormOf, sampleTypeOf } from '../../lib/sampleType';
import { keysFit, sortSamples, type SortBy } from '../../lib/libraryFilter';
import { CATEGORY_COLORS, KEYS } from '../../lib/project';
import { deleteSample } from '../../lib/samples';
import { downloadSample } from '../../lib/actions';
import { getState, removeSamples, setSamples, toast, upsertSample, upsertSamples, useStore } from '../../lib/store';
import { db } from '../../storage/db';
import type { Sample, SampleType } from '../../types';
import { confirmDestructive } from '../confirm';
import { Check } from '../icons';
import { Btn, Txt } from '../kit';
import { openBrowserAt } from '../commands';
import { FolderBar, FolderPicker, FolderRows } from '../LibraryFolders';
import { BrowserRow, RowAction, browserStyles } from './Row';
import { useNav, type NavList } from './nav';

// The samples of the library, like Live's content pane: tag filters (category, project tempo, key), a sortable column header,
// folders to browse (without a search or filter) and one compact row per sample. Row ids: `s:<sampleId>`, folders `f:<path>`.

/** Karl's sorting: all, the favourites, then every type (Kick … Vocal). */
type Filter = 'all' | 'fav' | SampleType;
const FILTERS: Filter[] = ['all', 'fav', ...SAMPLE_TYPES];
// Schranz has its own colour (pink); the other types take the colour of their coarse category.
const typeColor = (t: SampleType | undefined) => (t === 'schranz' ? '#ff4fa3' : CATEGORY_COLORS[t ? TYPE_CATEGORY[t] : 'other']);
/** The low-end kind a type stands for (the arranger's finished-kick rule reads it). */
const TYPE_KICK_KIND: Partial<Record<SampleType, KickKind>> = { kick: 'finished', punch: 'punch', rumble: 'rumble', bass: 'bass' };
export const COL_BPM = 40;
export const COL_KEY = 40;


export const baseName = (name: string) => name.replace(/\.[a-z0-9]+$/i, '');

interface Props {
  words: string[];
  sel: string | null;
  setSel: (id: string | null) => void;
  nav: MutableRefObject<NavList | null>;
  /** Which part of the library: the samples (stems left out) or the stems of separated tunes (Orte › Stems). */
  scope?: 'library' | 'stems';
  path: string;
  setPath: (p: string) => void;
  /** A tap auditions (Live's preview switch). */
  autoPreview: boolean;
  /** Empties the search field (offered when nothing matches). */
  clearSearch?: () => void;
  audition: (x: Sample, restart?: boolean) => void;
  insert: (x: Sample) => void;
}

export function SampleList({ words, sel, setSel, nav, scope = 'library', path, setPath, autoPreview, clearSearch, audition, insert }: Props) {
  const all = useStore((st) => st.samples);
  const samples = useMemo(() => all.filter((x) => isStemSample(x) === (scope === 'stems')), [all, scope]);
  const extra = useStore((st) => st.folders);
  const bpm = useStore((st) => st.project.bpm);
  const key = useStore((st) => st.project.key);
  const [filter, setFilter] = useState<Filter>('all');
  const [formFilter, setFormFilter] = useState<'loop' | 'shot' | null>(null);
  const [tempoMatch, setTempoMatch] = useState(false);
  const [keyMatch, setKeyMatch] = useState(false);
  const [keyPick, setKeyPick] = useState<KeyPick>({});
  const picked = !!(keyPick.note || keyPick.mode);
  const [sortBy, setSortBy] = useState<SortBy>('name');
  const [editing, setEditing] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false);
  // Without a search or filter the library is browsed folder by folder; with one, all folders are searched at once.
  const browsing = !words.length && filter === 'all' && !tempoMatch && !keyMatch && !picked && !formFilter;

  const list = useMemo(() => {
    if (browsing) return sortSamples(samplesIn(samples, path), sortBy);
    return sortSamples(
      samples
        .filter((x) => filter === 'all' || (filter === 'fav' ? !!x.favorite : sampleTypeOf(x) === filter))
        .filter((x) => !formFilter || sampleFormOf(x, bpm) === formFilter)
        .filter((x) => sampleMatches(x, words))
        .filter((x) => !tempoMatch || !x.bpm || Math.abs(x.bpm - bpm) <= 2)
        .filter((x) => !keyMatch || keysFit(x.key, key))
        .filter((x) => keyPicked(x.key, keyPick)),
      sortBy,
    );
  }, [samples, filter, words, tempoMatch, keyMatch, keyPick, formFilter, sortBy, bpm, key, browsing, path]);
  const folders = browsing ? childFolders(allFolders(samples, extra), path) : [];

  const tick = (id: string) =>
    setTicked((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setTicked(new Set());
    setPicking(false);
  };
  const moveTo = async (folder: string) => {
    const changed = moveSamples(samples, ticked, folder);
    await upsertSamples(changed);
    toast(changed.length ? `${changed.length} Sample(s) nach „${folder ? prettyPath(folder) : 'Hauptebene'}“ verschoben` : 'Die Samples liegen dort schon.');
    stopSelecting();
  };
  const removeTicked = async () => {
    const doomed = samples.filter((x) => ticked.has(x.id));
    if (!doomed.length) return;
    const ok = await confirmDestructive(`${doomed.length} Sample(s) löschen?`, 'Sie werden auch aus deinem Drive-Ordner LOOPVX entfernt (Papierkorb). Clips in Projekten, die diese Samples nutzen, werden stumm. Deine Originale in Drive bleiben unberührt.', 'Löschen');
    if (!ok) return;
    await removeSamples(doomed, deleteSample);
    toast(`${doomed.length} Sample(s) gelöscht`);
    stopSelecting();
  };

  const byId = new Map(list.map((x) => [`s:${x.id}`, x]));
  // The keys moved onto a sample: it plays like a tap (Live auditions while you walk the list).
  const pick = (x: Sample) => {
    setSel(`s:${x.id}`);
    if (autoPreview) audition(x);
  };
  useNav(nav, {
    pick: (id) => (byId.get(id) ? pick(byId.get(id)!) : setSel(id)),
    ids: [...folders.map((f) => `f:${f}`), ...list.map((x) => `s:${x.id}`)],
    activate: (id) => {
      if (id.startsWith('f:')) setPath(id.slice(2));
      else if (byId.get(id)) insert(byId.get(id)!);
    },
    open: (id) => {
      if (!id.startsWith('f:')) return false;
      setPath(id.slice(2));
      return true;
    },
    back: () => {
      if (!browsing || !path) return false;
      setSel(`f:${path}`);
      setPath(parentOf(path));
      return true;
    },
  });
  const sortHead = (k: SortBy, label: string, width?: number) => (
    <Pressable accessibilityLabel={`Sortieren nach ${label}`} onPress={() => setSortBy(k)} style={width ? { width, alignItems: 'flex-end' } : undefined} hitSlop={4}>
      <Txt style={[s.head, sortBy === k && { color: C.accent }]}>{`${label}${sortBy === k ? ' ▾' : ''}`}</Txt>
    </Pressable>
  );

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.tags}>
        {FILTERS.map((f) => (
          <Tag
            key={f}
            on={filter === f}
            onPress={() => setFilter(filter === f && f !== 'all' ? 'all' : f)}
            color={f === 'all' || f === 'fav' ? undefined : typeColor(f)}
            label={f === 'all' ? 'Alle' : f === 'fav' ? '★ Favoriten' : TYPE_LABEL[f]}
            a11y={f === 'all' ? 'Alle Samples' : f === 'fav' ? 'Nur Favoriten' : `Nur ${TYPE_LABEL[f]}`}
          />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={[s.tags, { paddingTop: 0 }]}>
        <Tag on={formFilter === 'loop'} onPress={() => setFormFilter(formFilter === 'loop' ? null : 'loop')} label="Loops" a11y="Nur Loops" />
        <Tag on={formFilter === 'shot'} onPress={() => setFormFilter(formFilter === 'shot' ? null : 'shot')} label="Shots" a11y="Nur One-Shots" />
        <Tag on={tempoMatch} onPress={() => setTempoMatch(!tempoMatch)} label={`${bpm} BPM`} a11y="Nur im Projekttempo" />
        <Tag on={keyMatch} onPress={() => setKeyMatch(!keyMatch)} label={`♮ ${key}`} a11y="Nur passende Tonarten" />
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={[s.tags, { paddingTop: 0 }]}>
        <Tag on={keyPick.mode === 'minor'} onPress={() => setKeyPick({ ...keyPick, mode: keyPick.mode === 'minor' ? undefined : 'minor' })} label="Moll" a11y="Nur Moll (minor)" />
        <Tag on={keyPick.mode === 'major'} onPress={() => setKeyPick({ ...keyPick, mode: keyPick.mode === 'major' ? undefined : 'major' })} label="Dur" a11y="Nur Dur (major)" />
        {KEY_NOTES.map((n) => (
          <Tag key={n} on={keyPick.note === n} onPress={() => setKeyPick({ ...keyPick, note: keyPick.note === n ? undefined : n })} label={n} a11y={`Nur Tonart ${n}`} />
        ))}
      </ScrollView>

      {browsing && <FolderBar path={path} setPath={setPath} selecting={selecting} onSelecting={(on) => (on ? setSelecting(true) : stopSelecting())} />}
      {selecting && (
        <View style={s.selectBar}>
          <Txt style={s.note}>{`${ticked.size} ausgewählt`}</Txt>
          <RowAction label="Alle hier" onPress={() => setTicked(new Set(list.map((x) => x.id)))} />
          <RowAction label="Keine" onPress={() => setTicked(new Set())} />
          <Btn small kind="primary" disabled={!ticked.size} accessibilityLabel="Ausgewählte verschieben" onPress={() => setPicking(true)}>
            Verschieben …
          </Btn>
          <Btn small disabled={!ticked.size} accessibilityLabel="Ausgewählte löschen" onPress={() => void removeTicked()}>
            <Txt style={{ color: C.danger, fontSize: 12 }}>Löschen</Txt>
          </Btn>
        </View>
      )}
      {picking && <FolderPicker count={ticked.size} onPick={(f) => void moveTo(f)} onClose={() => setPicking(false)} />}

      <View style={s.headRow}>
        {sortHead('name', 'Name')}
        {sortHead('new', 'Neu')}
        <View style={{ flex: 1 }} />
        {sortHead('bpm', 'BPM', COL_BPM)}
        {sortHead('key', 'Tonart', COL_KEY)}
        <View style={{ width: 28 }} />
      </View>

      {browsing && <FolderRows path={path} setPath={setPath} selected={sel?.startsWith('f:') ? sel.slice(2) : null} />}

      {words.length > 0 && <PresetHint words={words} />}

      {list.length === 0 && !browsing && (
        <View>
          <Txt style={browserStyles.empty}>Keine Samples gefunden.</Txt>
          {!!clearSearch && words.length > 0 && <Btn small accessibilityLabel="Suche löschen" onPress={clearSearch} style={{ marginHorizontal: 10, alignSelf: 'flex-start' }}>Suche löschen</Btn>}
        </View>
      )}
      {list.length === 0 && browsing && !samples.length && <Txt style={browserStyles.empty}>Noch keine Samples. Starte mit den eingebauten <Txt style={font(700)} onPress={() => openBrowserAt('drums')}>Drums</Txt> oder lade Samples vom Gerät hoch (Orte › Aufnahmen).</Txt>}

      {list.map((x) => {
        const id = `s:${x.id}`;
        const isSel = sel === id;
        const type = sampleTypeOf(x);
        return (
          <View key={x.id}>
            <BrowserRow
              id={id}
              onPlay={() => audition(x)}
              title={`${x.favorite ? '★ ' : ''}${baseName(x.name)}`}
              sub={[type ? TYPE_LABEL[type] : 'Sonstiges', sampleFormOf(x, bpm) === 'loop' ? 'Loop' : 'Shot', !browsing && x.folder ? prettyPath(normPath(x.folder)) : undefined].filter(Boolean).join(' · ')}
              color={typeColor(type)}
              glyph={selecting ? (ticked.has(x.id) ? '☑' : '☐') : undefined}
              cols={[
                { text: x.bpm ? String(Math.round(x.bpm * 10) / 10) : '—', width: COL_BPM },
                { text: shortKey(x.key), width: COL_KEY },
              ]}
              selected={isSel}
              onSelect={() => (selecting ? tick(x.id) : pick(x))}
              onActivate={selecting ? undefined : () => insert(x)}
              addLabel="Hinzufügen"
              drag={selecting ? null : { kind: 'sample', sampleId: x.id, name: x.name }}
              actions={
                !selecting ? (
                  <>
                    <RowAction label={x.favorite ? '★' : '☆'} accessibilityLabel={x.favorite ? `${x.name} aus den Favoriten nehmen` : `${x.name} als Favorit markieren`} onPress={() => void upsertSample({ ...x, favorite: !x.favorite || undefined })} />
                    <RowAction label="⋯" accessibilityLabel={`${x.name} bearbeiten`} onPress={() => setEditing(editing === x.id ? null : x.id)} />
                  </>
                ) : undefined
              }
            />
            {editing === x.id && isSel && !selecting && (
              <SampleEditor
                sample={x}
                onDone={() => setEditing(null)}
                onMove={() => {
                  setEditing(null);
                  setSelecting(true);
                  setTicked(new Set([x.id]));
                  setPicking(true);
                }}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}

function Tag({ on, onPress, label, color, a11y }: { on: boolean; onPress: () => void; label: string; color?: string; a11y: string }) {
  return (
    <Pressable accessibilityLabel={a11y} accessibilityState={{ selected: on }} onPress={onPress} style={[s.tag, on && s.tagOn]}>
      {color && <View style={[s.tagDot, { backgroundColor: color }]} />}
      <Txt style={[s.tagText, on && { color: C.accentInk }]}>{label}</Txt>
    </Pressable>
  );
}

function SampleEditor({ sample, onDone, onMove }: { sample: Sample; onDone: () => void; onMove: () => void }) {
  const [bpm, setBpm] = useState(sample.bpm ? String(sample.bpm) : '');
  const [key, setKey] = useState(sample.key ?? '');
  // Type and loop/shot: left on "Auto" they are read from the name (sampleType.ts), set here they stay.
  const [type, setType] = useState<SampleType | undefined>(sample.type);
  const [form, setForm] = useState<'loop' | 'shot' | undefined>(sample.form);
  const [favorite, setFavorite] = useState(!!sample.favorite);
  const projectBpm = useStore((st) => st.project.bpm);
  const autoType = sampleTypeOf({ ...sample, type: undefined });
  const autoForm = sampleFormOf({ ...sample, type, form: undefined }, projectBpm);
  const keys = ['', ...KEYS, ...(key && !KEYS.includes(key) ? [key] : [])];

  const save = async () => {
    const v = Number(bpm.replace(',', '.'));
    // A type set by hand also sets the coarse category (the arranger's) and the low-end kind, and marks it as the user's choice.
    const byHand = type ? { type, category: TYPE_CATEGORY[type], categorySet: true, kickKind: TYPE_KICK_KIND[type] } : { type: undefined };
    await upsertSample({ ...sample, bpm: v >= 40 && v <= 250 ? v : undefined, key: key || undefined, ...byHand, form, favorite: favorite || undefined });
    onDone();
  };
  const remove = async () => {
    await deleteSample(sample);
    await db.deleteSample(sample.id);
    setSamples(getState().samples.filter((x) => x.id !== sample.id));
    onDone();
  };
  const cycle = <T,>(list: T[], current: T) => list[(list.indexOf(current) + 1) % list.length];

  return (
    <View style={s.edit}>
      <TextInput style={[s.field, s.fieldInput]} inputMode="decimal" placeholder="BPM" placeholderTextColor={C.dim} value={bpm} onChangeText={setBpm} accessibilityLabel="Tempo" />
      <Pressable style={s.field} accessibilityLabel="Tonart" onPress={() => setKey(cycle(keys, key))}>
        <Txt numberOfLines={1} style={s.fieldText}>
          {key || 'Tonart'}
        </Txt>
      </Pressable>
      <Pressable style={s.field} accessibilityLabel="Art" onPress={() => setType(cycle<SampleType | undefined>([undefined, ...SAMPLE_TYPES], type))}>
        <Txt numberOfLines={1} style={s.fieldText}>
          {type ? TYPE_LABEL[type] : `Auto: ${autoType ? TYPE_LABEL[autoType] : 'Sonstiges'}`}
        </Txt>
      </Pressable>
      <Pressable style={s.field} accessibilityLabel="Loop oder Shot" onPress={() => setForm(cycle<'loop' | 'shot' | undefined>([undefined, 'loop', 'shot'], form))}>
        <Txt numberOfLines={1} style={s.fieldText}>
          {form ? (form === 'loop' ? 'Loop' : 'Shot') : `Auto: ${autoForm === 'loop' ? 'Loop' : 'Shot'}`}
        </Txt>
      </Pressable>
      <Pressable style={s.field} accessibilityLabel={favorite ? 'Kein Favorit' : 'Favorit'} onPress={() => setFavorite(!favorite)}>
        <Txt numberOfLines={1} style={[s.fieldText, favorite && { color: C.accent }]}>
          {favorite ? '★ Favorit' : '☆ Favorit'}
        </Txt>
      </Pressable>
      <Txt style={[s.note, { width: '100%' }]}>{(form ?? autoForm) === 'loop' ? 'Loop: wird als Audio-Clip geladen.' : 'Shot: wird als Sampler mit MIDI-Pattern geladen (Kick 4/4, Hats auf den Offbeats, Claps auf 2 und 4).'}</Txt>
      <Btn small style={s.cell} accessibilityLabel="Sample in Ordner verschieben" onPress={onMove}>
        In Ordner
      </Btn>
      <Btn small kind="danger" style={s.cell} onPress={() => void remove()}>
        Entfernen
      </Btn>
      <Btn small style={s.cell} onPress={() => void downloadSample(sample)}>
        Download
      </Btn>
      <Btn small kind="primary" style={s.cell} onPress={() => void save()}>
        <Check size={14} color={C.accentInk} />
        Speichern
      </Btn>
    </View>
  );
}

const s = StyleSheet.create({
  note: { color: C.muted, fontSize: 12 },
  tags: { gap: 5, paddingHorizontal: 8, paddingVertical: 6 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  tagOn: { backgroundColor: C.accent, borderColor: C.accent },
  tagDot: { width: 6, height: 6, borderRadius: 3 },
  tagText: { ...font(600), fontSize: 11, color: C.text },
  selectBar: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', paddingHorizontal: 8, paddingVertical: 6 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 20, paddingRight: 6, height: 24, borderBottomWidth: 1, borderBottomColor: C.line, backgroundColor: C.bg },
  head: { ...font(600), fontSize: 10, letterSpacing: 0.6, color: C.muted },
  edit: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 8, backgroundColor: C.panel, borderBottomWidth: 1, borderBottomColor: C.line },
  field: { flexBasis: '31%', flexGrow: 1, height: 32, borderRadius: 6, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel2, paddingHorizontal: 8, justifyContent: 'center' },
  fieldInput: { color: C.text, ...font(400), fontSize: 13, outlineWidth: 0 },
  fieldText: { fontSize: 13 },
  cell: { flexBasis: '31%', flexGrow: 1 },
  mono: { ...mono(), fontSize: 11 },
});

/** The search also matches built-in drum voices and sounds, which live in their own tabs: say so and jump there. */
function PresetHint({ words }: { words: string[] }) {
  const hits = presetHitCounts(words);
  if (!hits.drums && !hits.sounds) return null;
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 6 }}>
      {hits.drums > 0 && (
        <Btn small accessibilityLabel="Treffer in Drums zeigen" onPress={() => openBrowserAt('drums')} style={{ alignSelf: 'flex-start' }}>
          {`${hits.drums} Treffer in Drums ansehen`}
        </Btn>
      )}
      {hits.sounds > 0 && (
        <Btn small accessibilityLabel="Treffer in Sounds zeigen" onPress={() => openBrowserAt('sounds')} style={{ alignSelf: 'flex-start' }}>
          {`${hits.sounds} Treffer in Sounds ansehen`}
        </Btn>
      )}
    </View>
  );
}
