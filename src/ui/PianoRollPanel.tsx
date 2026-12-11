import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';
import { engine } from '../audio/engine';
import { formatBarPosition } from '../audio/timing';
import { applyPreset, presetById, SUGGESTED_PRESET } from '../audio/presets';
import { padAt } from '../audio/drum909';
import { SLICE_ROOT, isDrumWave } from '../audio/synth';
import { C, mono } from '../constants/theme';
import { exportMidiClip, togglePlay } from '../lib/actions';
import { noteName } from '../lib/midi';
import { hearTrackNote } from '../lib/midiControl';
import { DRUM_STYLES, generatePattern, isDrumStyle, isKitStyle, KEY_NAMES, KIT_STYLES, PATTERN_GROUPS, usesScale, type PatternStyle } from '../lib/patterns';
import { pitchClasses, progressionLabel, SCALES, scaleOf, type ScaleName } from '../lib/melody';
import {
  ARTICULATIONS, addOctave, answer, articulate, busier, sparser, chordify, doubleTime, euclidRiff, fillEnding, fitToScale, grooveVelocity, halfTime, invertNotes, legato, reverseNotes, sketch, staccato, variation,
} from '../lib/noteTools';
import { addNote, duplicateNote, findClip, findNote, mapTrack, noteIndexAt, parseKey, projectHarmony, quantizeNotes, transposeNotes, updateClip, updateNote } from '../lib/project';
import { discardLastHistory, recordHistory, setState, toast, updateProject, useStore } from '../lib/store';
import { canGenerate, learnedRiff } from '../lib/styleProfile';
import { learnFromNotes, useBrain } from '../lib/styleRun';
import { learnKeptIdea, useTraining } from '../lib/melodyTrain';
import { MIN_PHRASES, bestIdeas, learnModel } from '../lib/melodyModel';
import { clampPitch, clampScroll, edgeScrollSpeed, GRIP_W, movedNote, noteHitAreas, resizedNote } from '../lib/noteDrag';
import type { Note } from '../types';

/** How close "Mein Stil" stays to the trained phrases (kept while the app runs). */
let lastCloseness = 0.6;
const CLOSENESS = [
  { label: 'Nah dran', value: 0.85 },
  { label: 'Frei', value: 0.35 },
];
import { useDrag, web } from './drag';
import { tapX, tapY } from './events';
import { Fader } from './Fader';
import { Btn, Chip, Section, Txt } from './kit';
import { Sheet } from './Sheet';

const ROW_H = 22;
const STEP_W = 24; // one 16th note
const STEPS_PER_BAR = 16;
const KEYS_W = 44;
const IDEA_W = 96;
const IDEA_H = 36;
const ROWS = 25; // two octaves and the C above
const LENGTHS: { label: string; bars: number }[] = [
  { label: '1/16', bars: 1 / 16 },
  { label: '1/8', bars: 1 / 8 },
  { label: '1/4', bars: 1 / 4 },
  { label: '1/2', bars: 1 / 2 },
  { label: '1 Takt', bars: 1 },
];
const BLACK = new Set([1, 3, 6, 8, 10]);
const clampLow = (v: number) => Math.max(0, Math.min(127 - ROWS + 1, v));
const pct = (v: number) => `${Math.round(v * 100)} %`;
const lengthText = (bars: number) => LENGTHS.find((l) => Math.abs(l.bars - bars) < 1e-6)?.label ?? `${Math.round(bars * 64)}/64`;

/**
 * Lowest shown pitch. Empty clip: C1 (bass range), C2 for drum instruments (C3 in view). Otherwise the
 * grid starts just under the lowest note when the whole clip fits in two octaves (a trance lead spanning
 * 57..80 shows completely), else at the octave of the lowest note.
 */
function initialLow(notes: Note[], sampler = false, kit = false): number {
  if (kit) return 36; // the 909's pads sit on C1..G#2: one view shows them all
  if (!notes.length) return sampler ? 48 : 36;
  const lowest = Math.min(...notes.map((n) => n.pitch));
  const highest = Math.max(...notes.map((n) => n.pitch));
  if (sampler) return clampLow(Math.floor(lowest / 12) * 12 - 12); // drums sit on C3: keep an octave below in view too
  if (highest - lowest <= ROWS - 3) return clampLow(lowest - 2);
  return clampLow(Math.floor(lowest / 12) * 12);
}

// The generator's last style, kept while the app runs. Key, scale and chord progression belong to the project.
let lastStyle: PatternStyle = 'rumble';
let lastDrum: PatternStyle = 'kick';
let lastKit: PatternStyle = 'kit-techno';

/**
 * Step piano roll, two octaves at a time. Tap an empty cell to add a note (and hear it), tap a note to
 * select it: then move, lengthen, soften or duplicate it below the grid. "Radierer" removes notes by tap.
 */
export function PianoRollPanel() {
  const project = useStore((st) => st.project);
  const selectedClipId = useStore((st) => st.selectedClipId);
  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  const [low, setLow] = useState(() => initialLow(found?.clip.notes ?? [], !!found?.track.synth && isDrumWave(found.track.synth.wave), found?.track.synth?.wave === 'kit909'));
  const [noteLen, setNoteLen] = useState(1 / 16);
  const [dragging, setDragging] = useState(false);
  /** What the drag handlers need at the moment of the gesture (they are created once, the state moves on). */
  const live = useRef<{ notes: Note[]; selIndex: number; clipId: string; clipLength: number; low: number; high: number; contentWidth: number; hear: (pitch: number) => void } | null>(null);
  /**
   * The running gesture: the notes as they were when it began, so every move is computed from the start,
   * plus the finger and the visible area for auto-scroll. `dx`/`dy` are the finger's offset on screen; the
   * distance the grid has scrolled since the start is added, so the note stays under the finger.
   */
  const gesture = useRef<{
    mode: 'move' | 'resize';
    notes: Note[];
    index: number;
    base: Note;
    last: Note;
    recorded: boolean;
    scrollStart: number;
    dx: number;
    dy: number;
    fingerX?: number;
    viewLeft?: number;
    viewRight?: number;
    tickAt: number;
  } | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const viewRef = useRef<View>(null);
  const scrollX = useRef(0);
  const viewW = useRef(0);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTicker = () => {
    if (ticker.current) clearInterval(ticker.current);
    ticker.current = null;
  };
  useEffect(() => stopTicker, []);
  const [tool, setTool] = useState<'draw' | 'erase'>('draw');
  /** Ideas to try (each a whole clip of notes), the one on the clip now, and the notes before the first try. */
  const [ideas, setIdeas] = useState<{ label: string; notes: Note[] }[]>([]);
  const brainProfile = useBrain().profile;
  const corpus = useTraining().corpus;
  const [closeness, setCloseness] = useState(lastCloseness);
  const [ideaPick, setIdeaPick] = useState<number | null>(null);
  const [original, setOriginal] = useState<Note[] | null>(null);
  /** The selected note, by identity (pitch and start): stays valid across undo and re-sorting. */
  const [sel, setSel] = useState<{ pitch: number; start: number } | null>(null);

  /** Put the dragged note where the finger is now (including what the grid scrolled since the start). */
  const applyDrag = () => {
    const g = gesture.current;
    const c = live.current;
    if (!g || !c) return;
    const dx = g.dx + (scrollX.current - g.scrollStart);
    const patch = g.mode === 'move' ? movedNote(g.base, dx, g.dy, STEP_W, ROW_H) : resizedNote(g.base, dx, STEP_W);
    if (patch.pitch !== undefined) patch.pitch = clampPitch(patch.pitch, c.low, c.high);
    const r = updateNote(g.notes, g.index, patch, c.clipLength);
    const l = g.last;
    if (r.note.pitch === l.pitch && Math.abs(r.note.start - l.start) < 1e-9 && Math.abs(r.note.length - l.length) < 1e-9) return;
    if (!g.recorded) {
      recordHistory(); // the whole drag is one undo step, however long it takes
      g.recorded = true;
    }
    if (r.note.pitch !== l.pitch) c.hear(r.note.pitch);
    g.last = r.note;
    setSel({ pitch: r.note.pitch, start: r.note.start });
    updateProject((p) => updateClip(p, c.clipId, { notes: r.notes }), { record: false });
  };

  /** Every frame of a drag: near an edge of the visible grid, scroll it (the finger may be holding still). */
  const autoScroll = () => {
    const g = gesture.current;
    const c = live.current;
    if (!g || !c || g.fingerX === undefined || g.viewLeft === undefined || g.viewRight === undefined) return;
    const now = Date.now();
    const dt = Math.min(50, now - g.tickAt);
    g.tickAt = now;
    const speed = edgeScrollSpeed(g.fingerX, g.viewLeft, g.viewRight);
    if (!speed) return;
    const next = clampScroll(scrollX.current + (speed * dt) / 1000, c.contentWidth, viewW.current);
    if (next === scrollX.current) return;
    scrollX.current = next;
    scrollRef.current?.scrollTo({ x: next, animated: false });
    applyDrag();
  };

  const drag = (mode: 'move' | 'resize', dx: number, dy: number, phase: 'move' | 'end' | 'cancel', at?: { x: number; y: number }) => {
    const c = live.current;
    if (!c) return;
    if (phase !== 'move') {
      const g = gesture.current;
      // Dragged out and back to where it began: nothing changed, so there is nothing to undo either.
      if (g?.recorded && g.last.pitch === g.base.pitch && Math.abs(g.last.start - g.base.start) < 1e-9 && Math.abs(g.last.length - g.base.length) < 1e-9) discardLastHistory();
      stopTicker();
      gesture.current = null;
      setDragging(false);
      return;
    }
    let g = gesture.current;
    if (!g) {
      if (c.selIndex < 0) return;
      const base = c.notes[c.selIndex];
      g = gesture.current = { mode, notes: c.notes, index: c.selIndex, base, last: base, recorded: false, scrollStart: scrollX.current, dx: 0, dy: 0, tickAt: Date.now() };
      setDragging(true);
      // Where the visible grid is on screen, to tell when the finger is at its edge.
      viewRef.current?.measureInWindow((x, _y, w) => {
        if (gesture.current) {
          gesture.current.viewLeft = x;
          gesture.current.viewRight = x + w;
        }
      });
      stopTicker();
      ticker.current = setInterval(autoScroll, 16);
    }
    g.dx = dx;
    g.dy = dy;
    if (at) g.fingerX = at.x;
    applyDrag();
  };
  const moveDrag = useDrag('start', true, (dx, dy, phase, at) => drag('move', dx, dy, phase, at));
  const resizeDrag = useDrag('start', true, (dx, _dy, phase, at) => drag('resize', dx, 0, phase, at));
  const kit = found?.track.synth?.wave === 'kit909'; // the 909: grooves over its pads
  const sliceCount = found?.track.synth?.slices?.length ?? 0; // a slicer: the keys from C1 up are its slices
  const sampler = !!found?.track.synth && isDrumWave(found.track.synth.wave); // drum styles, C3 centred
  const mode = kit ? 'kit' : sampler ? 'drum' : 'synth';
  const [picked, setStyle] = useState(kit ? lastKit : sampler ? lastDrum : lastStyle);
  // The instrument may change while the roll is open: kit grooves only for the kit, drum styles only for sample instruments.
  const kindOfStyle = (st: PatternStyle) => (isKitStyle(st) ? 'kit' : isDrumStyle(st) ? 'drum' : 'synth');
  const style = kindOfStyle(picked) === mode ? picked : mode === 'kit' ? lastKit : mode === 'drum' ? lastDrum : lastStyle;
  const projectKey = useStore((st) => st.project.key);
  const projectScale = useStore((st) => st.project.scale);
  const projectProgression = useStore((st) => st.project.progression);
  const { root, scale, progression } = projectHarmony({ key: projectKey, scale: projectScale, progression: projectProgression });
  /** Key, scale and progression are the project's: every generator on every track plays in them. */
  const setHarmony = (patch: { key?: string; scale?: ScaleName | undefined; progression?: number }) => updateProject((p) => ({ ...p, ...patch }), { reschedule: false });

  if (!found?.clip.notes) {
    return (
      <Sheet title="Piano Roll">
        <Txt style={s.note}>Wähle einen MIDI-Clip aus. Einen neuen legst du über „Spur bearbeiten“ an.</Txt>
      </Sheet>
    );
  }
  const { clip, track } = found;
  const notes = clip.notes ?? [];
  const steps = Math.round(clip.length * STEPS_PER_BAR);
  const width = steps * STEP_W;
  const height = ROWS * ROW_H;
  const high = low + ROWS - 1;
  const pitchAtRow = (row: number) => high - row;
  const selIndex = sel ? findNote(notes, sel.pitch, sel.start) : -1;
  const selected = selIndex >= 0 ? notes[selIndex] : null;
  const setNotes = (next: Note[], opts: { merge?: boolean } = {}) => updateProject((p) => updateClip(p, clip.id, { notes: next }), opts);
  const hear = (pitch: number) => hearTrackNote(track, pitch);
  live.current = { notes, selIndex, clipId: clip.id, clipLength: clip.length, low, high, contentWidth: steps * STEP_W, hear };

  const onTap = (e: Parameters<typeof tapX>[0]) => {
    const step = Math.floor(tapX(e) / STEP_W);
    const row = Math.floor(tapY(e) / ROW_H);
    if (step < 0 || step >= steps || row < 0 || row >= ROWS) return;
    const pitch = pitchAtRow(row);
    const start = step / STEPS_PER_BAR;
    const hit = noteIndexAt(notes, pitch, start);
    if (hit >= 0) {
      if (tool === 'erase') {
        if (selected === notes[hit]) setSel(null);
        setNotes(notes.filter((_, i) => i !== hit));
      } else {
        setSel({ pitch, start: notes[hit].start });
        hear(pitch);
      }
      return;
    }
    if (tool === 'erase') return;
    const note: Note = { pitch, start, length: Math.min(noteLen, clip.length - start), velocity: 0.8 };
    setSel({ pitch, start });
    hear(pitch);
    setNotes(addNote(notes, note));
  };

  /** Change the selected note; the grid follows it when it leaves the visible octaves. */
  const edit = (patch: Partial<Note>, opts: { merge?: boolean; hear?: boolean } = {}) => {
    if (!selected) return;
    const r = updateNote(notes, selIndex, patch, clip.length);
    setSel({ pitch: r.note.pitch, start: r.note.start });
    if (r.note.pitch < low || r.note.pitch > high) setLow(clampLow(r.note.pitch - 12));
    if (opts.hear && r.note.pitch !== selected.pitch) hear(r.note.pitch);
    setNotes(r.notes, { merge: opts.merge });
  };
  const removeSelected = () => {
    if (!selected) return;
    setSel(null);
    setNotes(notes.filter((_, i) => i !== selIndex));
  };
  const duplicateSelected = () => {
    const d = duplicateNote(notes, selIndex, clip.length);
    if (!d) return;
    setSel({ pitch: d.note.pitch, start: d.note.start });
    setNotes(d.notes);
  };
  const playClip = () => {
    if (!engine.playing) setState({ cursor: clip.start });
    void togglePlay();
  };

  const generate = () => {
    if (isKitStyle(style)) lastKit = style;
    else if (isDrumStyle(style)) lastDrum = style;
    else lastStyle = style;
    const next = generatePattern(style, { root, bars: clip.length, seed: Math.floor(Math.random() * 2 ** 31), scale, progression });
    updateProject((p) => updateClip(p, clip.id, { notes: next }));
    setLow(initialLow(next, sampler, kit));
    setSel(null);
  };
  const newSeed = () => Math.floor(Math.random() * 2 ** 31);
  /** Four ideas at once: the chosen style with new seeds, variations of the clip, Euclid riffs. Nothing changes until one is tapped. */
  const makeIdeas = (kind: 'style' | 'vary' | 'euclid' | 'mine') => {
    const label = styleLabel;
    // the trained model (melody training) writes the best four of many candidates; the older profile fills in without training
    const trained = kind === 'mine' && corpus.length >= MIN_PHRASES ? bestIdeas(learnModel(corpus), { root, scale, bars: clip.length, seed: newSeed(), closeness }) : [];
    const list = Array.from({ length: 4 }, (_, i) => {
      const seed = newSeed();
      if (kind === 'vary') return { label: `Variante ${i + 1}`, notes: i % 2 ? answer(variation(notes, root, scale, clip.length, seed, 0.25), root, scale, clip.length) : variation(notes, root, scale, clip.length, seed, 0.2 + i * 0.1) };
      if (kind === 'mine') {
        const own = trained[i];
        if (own) return { label: `nach ${own.from}`, notes: own.notes };
        return { label: `Mein Stil ${i + 1}`, notes: learnedRiff(brainProfile, { root, scale, bars: clip.length, seed }) };
      }
      if (kind === 'euclid') return { label: `Euclid ${i + 1}`, notes: euclidRiff({ root, scale, bars: clip.length, seed, base: notes.length ? Math.round(notes.reduce((a, x) => a + x.pitch, 0) / notes.length / 12) * 12 : 48 }) };
      return { label: `${label} ${i + 1}`, notes: generatePattern(style, { root, bars: clip.length, seed, scale, progression }) };
    });
    setIdeas(list);
    setIdeaPick(null);
    setOriginal(null);
  };
  /** Put an idea on the clip (one undo step) and let it play, so the next tap can compare. */
  const tryIdea = (i: number) => {
    if (original === null) setOriginal(notes);
    setIdeaPick(i);
    setSel(null);
    setNotes(ideas[i].notes);
    setLow(initialLow(ideas[i].notes, sampler, kit));
    if (!engine.playing) playClip();
  };
  const backToOriginal = () => {
    if (original) setNotes(original);
    setIdeaPick(null);
    setOriginal(null);
  };
  const closeIdeas = () => {
    // "Behalten" teaches the brain the kept idea's rhythm and contour (melodic tracks only).
    if (ideaPick !== null && pitched && ideas[ideaPick]) {
      const kept = ideas[ideaPick];
      void Promise.all([learnFromNotes(kept.notes, root, scale), learnKeptIdea(kept.notes, root, scale, kept.label)]).then(([a, b]) => (a || b) && toast('✓ Gemerkt: die App lernt deinen Geschmack'));
    }
    setIdeas([]);
    setIdeaPick(null);
    setOriginal(null);
  };
  /** A tool on the whole clip: one undo step. */
  const apply = (fn: (n: Note[]) => Note[]) => {
    setSel(null);
    setNotes(fn(notes));
  };
  const pitched = !sampler && !kit;
  const TOOLS: { label: string; hint: string; run: () => void; pitch?: boolean }[] = [
    { label: 'Variation', hint: 'Ein paar Noten ändern sich leicht', run: () => apply((n) => variation(n, root, scale, clip.length, newSeed(), 0.3)), pitch: true },
    { label: 'Antwort', hint: 'Takt 2 und 4 antworten auf 1 und 3', run: () => apply((n) => answer(n, root, scale, clip.length)), pitch: true },
    { label: 'Fill', hint: 'Letzter Schlag jedes 4. Takts als 16tel-Fill', run: () => apply((n) => fillEnding(n, root, scale, clip.length)) },
    { label: 'Umkehren', hint: 'Rückwärts', run: () => apply((n) => reverseNotes(n, clip.length)) },
    { label: 'Spiegeln', hint: 'Auf wird ab, in der Tonleiter', run: () => apply((n) => invertNotes(n, root, scale, clip.length)), pitch: true },
    { label: '×2 schnell', hint: 'Doppelt so schnell', run: () => apply((n) => doubleTime(n, clip.length)) },
    { label: '½ langsam', hint: 'Halb so schnell', run: () => apply((n) => halfTime(n, clip.length)) },
    { label: 'Groove', hint: 'Betonung auf den Schlägen', run: () => apply((n) => grooveVelocity(n, newSeed())) },
    { label: 'Dichter', hint: 'Kurze Zwischennoten in die Lücken, Harmonie bleibt', run: () => apply((n) => busier(n, root, scale, clip.length, newSeed())) },
    { label: 'Luftiger', hint: 'Ein Drittel der Noten neben dem Schlag fällt weg', run: () => apply((n) => sparser(n, clip.length, newSeed())) },
    ...ARTICULATIONS.map((a) => ({ label: a.label, hint: a.hint, run: () => apply((n) => articulate(n, a.id, clip.length)) })),
    { label: 'Legato', hint: 'Noten bis zur nächsten', run: () => apply((n) => legato(n, clip.length)) },
    { label: 'Staccato', hint: 'Kurze Noten', run: () => apply((n) => staccato(n, clip.length)) },
    { label: '+ Oktave', hint: 'Jede Note eine Oktave höher dazu', run: () => apply((n) => addOctave(n, 12, clip.length)), pitch: true },
    { label: 'Akkorde', hint: 'Terz und Quinte dazu', run: () => apply((n) => chordify(n, root, scale, clip.length)), pitch: true },
    { label: 'In Tonart', hint: 'Falsche Töne auf die Tonleiter', run: () => apply((n) => fitToScale(n, root, scale, clip.length)), pitch: true },
  ];
  const keyClasses = pitchClasses(root, scale);
  const styleLabel = [...KIT_STYLES, ...DRUM_STYLES, ...PATTERN_GROUPS.flatMap((g) => g.styles)].find((x) => x.id === style)?.label ?? 'Würfeln';
  const shiftKey = (by: number) => setHarmony({ key: `${KEY_NAMES[(root + by + 12) % 12]} ${parseKey(projectKey).mode}` });
  /** The preset that suits the chosen style, unless the track plays a sample or already has it. */
  const suggestion = presetById(SUGGESTED_PRESET[style]);
  const offerSuggestion = !!suggestion && track.synth?.wave !== 'sample' && track.synth?.preset !== suggestion.id && !(sampler && !isDrumStyle(style)) && !kit;
  const loadSuggestion = () => {
    if (!suggestion) return;
    updateProject((p) => mapTrack(p, track.id, (t) => applyPreset(t, suggestion)));
    void engine.previewNote(suggestion.synth, suggestion.note);
  };

  return (
    <Sheet title="Piano Roll">
      <View style={s.toolbar}>
        <Chip variant={tool === 'draw' ? 'on' : 'ghost'} onPress={() => setTool('draw')}>
          Zeichnen
        </Chip>
        <Chip variant={tool === 'erase' ? 'on' : 'ghost'} onPress={() => setTool('erase')}>
          Radierer
        </Chip>
        <Btn small onPress={playClip}>
          Abspielen / Stop
        </Btn>
        {/* The generator lives below the grid; this rolls the chosen style without scrolling there (a phone shows only the grid). */}
        <Btn small kind="primary" accessibilityLabel="Pattern würfeln" onPress={generate}>
          {`🎲 ${styleLabel}`}
        </Btn>
        <Btn small accessibilityLabel="Vier Ideen erzeugen" onPress={() => makeIdeas('style')}>
          ✦ 4 Ideen
        </Btn>
        {notes.length > 0 && (
          <Btn small accessibilityLabel="Vier Varianten des Clips" onPress={() => makeIdeas('vary')}>
            ✦ Varianten
          </Btn>
        )}
        {pitched && (canGenerate(brainProfile) || corpus.length >= MIN_PHRASES) && (
          <Btn small accessibilityLabel="Vier Ideen in meinem Stil" onPress={() => makeIdeas('mine')}>
            ✦ Mein Stil
          </Btn>
        )}
        {pitched && corpus.length >= MIN_PHRASES && (
          <>
            {CLOSENESS.map((c) => (
              <Chip key={c.label} variant={closeness === c.value ? 'on' : 'ghost'} accessibilityLabel={`Mein Stil: ${c.label}`} onPress={() => setCloseness((lastCloseness = c.value))}>
                {c.label}
              </Chip>
            ))}
          </>
        )}
        {pitched && (
          <Btn small accessibilityLabel="Melodie-Training öffnen" onPress={() => setState({ panel: 'melodytrain' })}>
            ✦ Training{corpus.length ? ` (${corpus.length})` : ''}
          </Btn>
        )}
        {pitched && (
          <Btn small accessibilityLabel="Vier Euclid-Riffs" onPress={() => makeIdeas('euclid')}>
            ✦ Euclid
          </Btn>
        )}
      </View>
      {ideas.length > 0 && (
        <View style={s.ideas}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {ideas.map((idea, i) => (
              <Pressable key={i} accessibilityLabel={`Idee ${idea.label} ausprobieren`} onPress={() => tryIdea(i)} style={[s.idea, ideaPick === i && s.ideaOn]}>
                <Svg width={IDEA_W} height={IDEA_H}>
                  {sketch(idea.notes, clip.length).map((d, k) => (
                    <Rect key={k} x={d.x * IDEA_W} y={d.y * (IDEA_H - 4)} width={Math.max(2, d.w * IDEA_W - 1)} height={3} rx={1} fill={ideaPick === i ? C.accent : track.color} />
                  ))}
                </Svg>
                <Txt style={s.ideaLabel} numberOfLines={1}>{idea.label}</Txt>
              </Pressable>
            ))}
          </ScrollView>
          <View style={[s.toolbar, { marginTop: 6 }]}>
            <Txt style={[s.note, { flex: 1 }]}>{ideaPick === null ? 'Tippe eine Idee: sie kommt auf den Clip und spielt.' : 'Gefällt sie: „Behalten“. Sonst die nächste antippen.'}</Txt>
            {original && (
              <Chip variant="ghost" accessibilityLabel="Zurück zum Original" onPress={backToOriginal}>
                Original
              </Chip>
            )}
            <Chip variant={ideaPick === null ? 'ghost' : 'on'} accessibilityLabel="Ideen schließen" onPress={closeIdeas}>
              {ideaPick === null ? 'Schließen' : 'Behalten'}
            </Chip>
          </View>
        </View>
      )}
      <View style={[s.toolbar, { marginTop: 8 }]}>
        <Txt style={s.range}>Neue Note</Txt>
        {LENGTHS.map((l) => (
          <Chip key={l.label} variant={noteLen === l.bars ? 'on' : 'ghost'} onPress={() => setNoteLen(l.bars)}>
            {l.label}
          </Chip>
        ))}
      </View>
      <View style={[s.toolbar, { marginTop: 8 }]}>
        <Btn small onPress={() => setLow((v) => Math.min(127 - ROWS + 1, v + 12))}>
          Oktave ▲
        </Btn>
        <Btn small onPress={() => setLow((v) => Math.max(0, v - 12))}>
          Oktave ▼
        </Btn>
        <Txt style={s.range}>{`${noteName(low)}–${noteName(high)}`}</Txt>
      </View>

      <View style={[s.roll, { height: height + 2, minHeight: height + 2, flexShrink: 0 }]}>
        <View style={{ width: KEYS_W, height, flexShrink: 0 }}>
          {Array.from({ length: ROWS }, (_, row) => {
            const pitch = pitchAtRow(row);
            const black = BLACK.has(pitch % 12);
            return (
              <View key={row} style={[s.key, black && s.keyBlack]}>
                {kit ? padAt(pitch) && <Txt style={s.keyText}>{padAt(pitch)!.short}</Txt> : sliceCount && pitch >= SLICE_ROOT && pitch < SLICE_ROOT + sliceCount ? <Txt style={s.keyText}>{`S${pitch - SLICE_ROOT + 1}`}</Txt> : pitch % 12 === 0 && <Txt style={s.keyText}>{noteName(pitch)}</Txt>}
              </View>
            );
          })}
        </View>
        <View ref={viewRef} style={{ flex: 1, height, minHeight: height }} onLayout={(e) => (viewW.current = e.nativeEvent.layout.width)}>
        <ScrollView
          ref={scrollRef}
          horizontal
          style={{ flex: 1, height, minHeight: height }}
          contentContainerStyle={{ height }}
          scrollEnabled={!dragging}
          scrollEventThrottle={16}
          onScroll={(e) => {
            // While dragging we drive the offset ourselves; a late scroll event must not set it back.
            if (!gesture.current) scrollX.current = e.nativeEvent.contentOffset.x;
          }}
        >
          <View style={{ width, height }}>
            <Svg width={width} height={height}>
              {Array.from({ length: ROWS }, (_, row) => {
                const pc = pitchAtRow(row) % 12;
                // Melodic tracks show the project's key like Ableton's scale mode: the root row lit, tones outside the key darker.
                if (pitched) {
                  if (pc === root) return <Rect key={`r${row}`} x={0} y={row * ROW_H} width={width} height={ROW_H} fill={C.accent} opacity={0.09} />;
                  return keyClasses.has(pc) ? null : <Rect key={`r${row}`} x={0} y={row * ROW_H} width={width} height={ROW_H} fill="#0e0e11" />;
                }
                return BLACK.has(pc) ? <Rect key={`r${row}`} x={0} y={row * ROW_H} width={width} height={ROW_H} fill="#141417" /> : null;
              })}
              {Array.from({ length: ROWS + 1 }, (_, row) => (
                <Line key={`h${row}`} x1={0} x2={width} y1={row * ROW_H} y2={row * ROW_H} stroke="#1f1f24" strokeWidth={1} />
              ))}
              {Array.from({ length: steps + 1 }, (_, step) => (
                <Line
                  key={`v${step}`}
                  x1={step * STEP_W}
                  x2={step * STEP_W}
                  y1={0}
                  y2={height}
                  stroke={step % STEPS_PER_BAR === 0 ? '#3a3a42' : step % 4 === 0 ? '#2a2a30' : '#1c1c21'}
                  strokeWidth={step % STEPS_PER_BAR === 0 ? 2 : 1}
                />
              ))}
              {notes
                .filter((n) => n.pitch >= low && n.pitch <= high)
                .map((n, i) => (
                  <Rect
                    key={i}
                    x={n.start * STEPS_PER_BAR * STEP_W + 1}
                    y={(high - n.pitch) * ROW_H + 2}
                    width={Math.max(4, n.length * STEPS_PER_BAR * STEP_W - 2)}
                    height={ROW_H - 4}
                    rx={3}
                    fill={track.color}
                    opacity={0.5 + 0.5 * n.velocity}
                    stroke={n === selected ? '#fff' : 'none'}
                    strokeWidth={n === selected ? 2 : 0}
                  />
                ))}
            </Svg>
            <Pressable accessibilityLabel="Notenraster" onPress={onTap} style={StyleSheet.absoluteFill} />
            {selected && tool === 'draw' && selected.pitch >= low && selected.pitch <= high && (() => {
              const x = selected.start * STEPS_PER_BAR * STEP_W;
              const w = Math.max(4, selected.length * STEPS_PER_BAR * STEP_W);
              const top = (high - selected.pitch) * ROW_H;
              const hit = noteHitAreas(x, w, width);
              return (
                <>
                  <View
                    {...moveDrag}
                    accessibilityLabel="Note verschieben"
                    style={[s.noteHit, { left: hit.move.left, top: top - 4, width: hit.move.width, height: ROW_H + 8 }, web({ touchAction: 'none', cursor: 'grab' })]}
                  />
                  <View
                    {...resizeDrag}
                    accessibilityLabel="Notenlänge ziehen"
                    style={[s.noteGrip, { left: hit.grip.left, width: hit.grip.width, top: top - 9, alignItems: hit.gripInside ? 'center' : 'flex-start', paddingLeft: hit.gripInside ? 0 : 4 }, web({ touchAction: 'none', cursor: 'ew-resize' })]}
                  >
                    <View pointerEvents="none" style={s.gripBar} />
                  </View>
                </>
              );
            })()}
          </View>
        </ScrollView>
        </View>
      </View>

      <Section title="Note" style={{ marginTop: 14 }}>
        {selected ? (
          <>
            <Txt style={s.value}>{`${noteName(selected.pitch)} · ${formatBarPosition(selected.start)} · ${lengthText(selected.length)} · Anschlag ${pct(selected.velocity)}`}</Txt>
            <Txt style={[s.note, { marginTop: 6 }]}>Im Raster ziehen: Note bewegen. Weißen Griff am Ende ziehen: Länge ändern.</Txt>
            <Txt style={[s.sub, { marginTop: 10 }]}>Verschieben</Txt>
            <View style={s.toolbar}>
              <Btn small accessibilityLabel="Note früher" onPress={() => edit({ start: selected.start - 1 / STEPS_PER_BAR })}>
                ◀ 1/16
              </Btn>
              <Btn small accessibilityLabel="Note später" onPress={() => edit({ start: selected.start + 1 / STEPS_PER_BAR })}>
                1/16 ▶
              </Btn>
              <Btn small accessibilityLabel="Note höher" onPress={() => edit({ pitch: selected.pitch + 1 }, { hear: true })}>
                ▲ Halbton
              </Btn>
              <Btn small accessibilityLabel="Note tiefer" onPress={() => edit({ pitch: selected.pitch - 1 }, { hear: true })}>
                ▼ Halbton
              </Btn>
              <Btn small accessibilityLabel="Note eine Oktave höher" onPress={() => edit({ pitch: selected.pitch + 12 }, { hear: true })}>
                ▲ Oktave
              </Btn>
              <Btn small accessibilityLabel="Note eine Oktave tiefer" onPress={() => edit({ pitch: selected.pitch - 12 }, { hear: true })}>
                ▼ Oktave
              </Btn>
            </View>
            <Txt style={[s.sub, { marginTop: 12 }]}>Länge</Txt>
            <View style={s.toolbar}>
              {LENGTHS.map((l) => (
                <Chip key={l.label} variant={Math.abs(selected.length - l.bars) < 1e-6 ? 'on' : 'ghost'} onPress={() => edit({ length: l.bars })}>
                  {l.label}
                </Chip>
              ))}
            </View>
            <View style={[s.toolbar, { marginTop: 12, flexWrap: 'nowrap' }]}>
              <Txt style={{ width: 74, fontSize: 13 }}>Anschlag</Txt>
              <Fader value={selected.velocity} min={0.05} max={1} onChange={(v) => edit({ velocity: Math.round(v * 100) / 100 }, { merge: true })} />
              <Txt style={[s.value, { width: 52, textAlign: 'right' }]}>{pct(selected.velocity)}</Txt>
            </View>
            <View style={[s.toolbar, { marginTop: 12 }]}>
              <Btn small onPress={duplicateSelected}>
                Duplizieren
              </Btn>
              <Btn small kind="danger" onPress={removeSelected}>
                Löschen
              </Btn>
              <Btn small onPress={() => setSel(null)}>
                Fertig
              </Btn>
            </View>
          </>
        ) : (
          <Txt style={s.note}>
            {tool === 'erase'
              ? 'Radierer: Tippe eine Note an, um sie zu löschen.'
              : 'Tippe eine leere Zelle, um eine Note zu setzen. Tippe eine Note an, um sie auszuwählen: dann kannst du sie im Raster ziehen, am Griff verlängern oder unten leiser machen.'}
          </Txt>
        )}
      </Section>

      {notes.length > 0 && (
        <Section title="MIDI-Werkzeuge" style={{ marginTop: 14 }}>
          <View style={s.toolbar}>
            {TOOLS.filter((t) => pitched || !t.pitch).map((t) => (
              <Chip key={t.label} variant="ghost" accessibilityLabel={`${t.label}: ${t.hint}`} onPress={t.run}>
                {t.label}
              </Chip>
            ))}
          </View>
          <Txt style={[s.note, { marginTop: 8 }]}>
            {pitched
              ? `Wirkt auf den ganzen Clip, in ${KEY_NAMES[root]} ${scaleOf(scale).label}. Jeder Schritt lässt sich rückgängig machen.`
              : 'Wirkt auf den ganzen Clip. Jeder Schritt lässt sich rückgängig machen.'}
          </Txt>
        </Section>
      )}

      <Section title="Pattern-Generator" style={{ marginTop: 14 }}>
        {sampler || kit ? (
          <View style={s.toolbar}>
            {(kit ? KIT_STYLES : DRUM_STYLES).map((p) => (
              <Chip key={p.id} variant={style === p.id ? 'on' : 'ghost'} onPress={() => setStyle(p.id)}>
                {p.label}
              </Chip>
            ))}
          </View>
        ) : (
          PATTERN_GROUPS.map((g, i) => (
            <View key={g.label} style={{ marginTop: i ? 10 : 0 }}>
              <Txt style={s.sub}>{g.label}</Txt>
              <View style={s.toolbar}>
                {g.styles.map((p) => (
                  <Chip key={p.id} variant={style === p.id ? 'on' : 'ghost'} onPress={() => setStyle(p.id)}>
                    {p.label}
                  </Chip>
                ))}
              </View>
            </View>
          ))
        )}
        {usesScale(style) && (
          <View style={{ marginTop: 12 }}>
            <Txt style={s.sub}>Tonleiter</Txt>
            <View style={s.toolbar}>
              {SCALES.map((sc) => (
                <Chip key={sc.id} variant={scale === sc.id ? 'on' : 'ghost'} onPress={() => setHarmony({ scale: sc.id, progression: 0 })}>
                  {sc.label}
                </Chip>
              ))}
            </View>
            <Txt style={[s.sub, { marginTop: 10 }]}>Akkordfolge (gilt für das ganze Projekt: Bass, Arp und Pads passen zusammen)</Txt>
            <View style={s.toolbar}>
              {scaleOf(scale).progressions.map((prog, i) => (
                <Chip key={i} variant={progression === i ? 'on' : 'ghost'} onPress={() => setHarmony({ progression: i })}>
                  {progressionLabel(scale, prog)}
                </Chip>
              ))}
            </View>
          </View>
        )}
        <View style={[s.toolbar, { marginTop: 12 }]}>
          {!isDrumStyle(style) && !isKitStyle(style) && (
            <>
              <Btn small onPress={() => shiftKey(-1)} accessibilityLabel="Tonart tiefer">
                ◀
              </Btn>
              <Txt style={s.key2}>{usesScale(style) ? `${KEY_NAMES[root]} ${scaleOf(scale).label}` : `${KEY_NAMES[root]}-Moll`}</Txt>
              <Btn small onPress={() => shiftKey(1)} accessibilityLabel="Tonart höher">
                ▶
              </Btn>
            </>
          )}
          <Btn small kind="primary" onPress={generate}>
            Würfeln
          </Btn>
        </View>
        <Txt style={[s.note, { marginTop: 8 }]}>Ersetzt die Noten des Clips. Gefällt es nicht: nochmal würfeln oder rückgängig machen. Melodie, Reese, Pad und Rave-Stabs folgen der Tonleiter und einer Akkordfolge.</Txt>
        {offerSuggestion && suggestion && (
          <View style={[s.toolbar, { marginTop: 10 }]}>
            <Txt style={[s.note, { flex: 1 }]}>{`Passender Sound: ${suggestion.name}`}</Txt>
            <Btn small onPress={loadSuggestion}>
              Sound laden
            </Btn>
          </View>
        )}
      </Section>

      <Section title="Clip" style={{ marginTop: 14 }}>
        <Txt style={s.note}>{`${notes.length} ${notes.length === 1 ? 'Note' : 'Noten'} · ${clip.length} ${clip.length === 1 ? 'Takt' : 'Takte'} · Instrument der Spur „${track.name}“`}</Txt>
        {notes.length > 0 && (
          <>
            <Txt style={[s.sub, { marginTop: 10 }]}>Alle Noten transponieren</Txt>
            <View style={s.toolbar}>
              {[-12, -1, 1, 12].map((by) => (
                <Btn key={by} small accessibilityLabel={`Alle Noten ${by > 0 ? '+' : ''}${by}`} onPress={() => setNotes(transposeNotes(notes, by))}>
                  {`${by > 0 ? '+' : '−'}${Math.abs(by)}`}
                </Btn>
              ))}
              <Btn small onPress={() => setNotes(quantizeNotes(notes))}>
                Auf Raster
              </Btn>
            </View>
          </>
        )}
        <View style={[s.toolbar, { marginTop: 10 }]}>
          <Btn small onPress={() => void exportMidiClip(clip, track.name)}>
            Als .mid exportieren
          </Btn>
          {notes.length > 0 && (
            <Btn small kind="danger" onPress={() => {
              setSel(null);
              setNotes([]);
            }}>
              Alle Noten löschen
            </Btn>
          )}
        </View>
      </Section>
    </Sheet>
  );
}

const s = StyleSheet.create({
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  range: { ...mono(), fontSize: 12, color: C.muted, marginLeft: 4 },
  roll: { flexDirection: 'row', marginTop: 12, borderWidth: 1, borderColor: C.line, borderRadius: 10, overflow: 'hidden', backgroundColor: C.bg },
  key: { height: ROW_H, justifyContent: 'center', paddingLeft: 6, backgroundColor: '#1d1d22', borderBottomWidth: 1, borderBottomColor: '#141417' },
  keyBlack: { backgroundColor: '#101013' },
  keyText: { ...mono(), fontSize: 10, color: C.muted },
  key2: { ...mono(), fontSize: 13, minWidth: 64, textAlign: 'center' },
  note: { color: C.muted, fontSize: 12, lineHeight: 17 },
  value: { ...mono(), fontSize: 13 },
  // Touch targets over the selected note: the body moves it, the strip at its right edge changes its length.
  noteHit: { position: 'absolute' },
  noteGrip: { position: 'absolute', width: GRIP_W, height: ROW_H + 18, alignItems: 'center', justifyContent: 'center' },
  gripBar: { width: 4, height: ROW_H - 4, borderRadius: 2, backgroundColor: '#fff' },
  sub: { color: C.muted, fontSize: 13, marginBottom: 8 },
  ideas: { marginTop: 10 },
  idea: { width: IDEA_W + 12, padding: 6, borderRadius: 8, borderWidth: 1, borderColor: C.line, backgroundColor: '#141417' },
  ideaOn: { borderColor: C.accent },
  ideaLabel: { ...mono(), fontSize: 10, color: C.muted, marginTop: 4 },
});
