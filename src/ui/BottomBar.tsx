import { createContext, useContext, useState, type ReactNode } from 'react';
import { useRef } from 'react';
import { PanResponder, Platform, Pressable, ScrollView, StyleSheet, View, type GestureResponderHandlers } from 'react-native';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { BlurView } from 'expo-blur';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, font, mono } from '../constants/theme';
import { engine } from '../audio/engine';
import { deleteSelectedClip, deleteSelectedTrack, duplicateSelectedClip, duplicateSelectedTrack, splitSelectedClip, toggleMuteSelectedClips } from '../lib/actions';
import { shortcutText } from '../lib/keymap';
import { redo, selectedClipIds, setClipSelection, setState, undo, useStore } from '../lib/store';
import { MAX_ZOOM, MIN_ZOOM } from './ArrangeView';
import { commandById, isMac } from './commands';
import { confirmDestructive } from './confirm';
import { AutoIcon, Check, DrawIcon, LibraryIcon, LoopIcon, Metronome, MuteIcon, Copy, GridIcon, Mixer, More, Pencil, Redo, Scissors, Sparkle, TimelineIcon, Trash, Undo, Users, ZoomIn, ZoomOut } from './icons';
import { FEATURES } from '../lib/features';
import { NATIVE_TABS, TAB_BAR_EXTRA, tabOfState, type Tab } from '../lib/nativeTabs';
import { applyTab } from '../lib/tabActions';
import { totalUnread, useSocial } from '../lib/social';
import { updateProject, setMetronome, getState } from '../lib/store';
import { addMarker } from '../lib/markers';
import { useAppDims, useSmall } from './hooks';
import { Txt } from './kit';

// The bar under the arrangement. Phone: two rows of big captioned buttons (Karl: "the tool buttons are too small"), the tools
// of the moment on top (scrolling sideways when they do not fit), the views, undo and zoom below. Desktop: Live's look, square
// lit buttons in segments and a status line that names the button under the mouse with its shortcut (Live's info view), or
// what is selected.

type Mode = 'phone' | 'desk';

/** The desktop status line: what the mouse is over. */
const HintCtx = createContext<(text: string | null) => void>(() => {});

interface ToolProps {
  mode: Mode;
  /** Accessibility label and the status line text. */
  label: string;
  /** Caption under the icon on a phone (and next to it on the desktop with `text`); the label when not given. */
  caption?: string;
  icon: (color: string, size: number) => ReactNode;
  /** A command id: its shortcut goes into the status line. */
  cmd?: string;
  on?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Desktop: caption next to the icon. */
  text?: boolean;
  /** Phone: share the row's width. */
  grow?: boolean;
  /** Phone: button width when the caption is longer than the default 62. */
  width?: number;
  onPress: () => void;
}

function hintText(label: string, cmd?: string): string {
  const key = cmd ? commandById(cmd)?.keys?.[0] : undefined;
  return key ? `${label}  ·  ${shortcutText(key, isMac())}` : label;
}

function Tool({ mode, label, caption, icon, cmd, on, danger, disabled, text, grow, width, onPress }: ToolProps) {
  const hint = useContext(HintCtx);
  const phone = mode === 'phone';
  const color = danger ? C.danger : on ? (phone ? C.accent : C.accentInk) : C.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={on === undefined ? { disabled } : { selected: on, disabled }}
      disabled={disabled}
      onPress={() => {
        hint(null); // the button may vanish with the selection, and then no hover-out arrives
        onPress();
      }}
      onHoverIn={() => hint(hintText(label, cmd))}
      onHoverOut={() => hint(null)}
      style={(st) => {
        const hovered = (st as { hovered?: boolean }).hovered;
        return phone
          ? [s.pTool, grow && s.pGrow, width != null && { width }, on && s.pOn, st.pressed && s.pPressed, disabled && s.off]
          : [s.dTool, text && s.dText, hovered && !on && s.dHover, on && s.dOn, st.pressed && s.dPressed, disabled && s.off];
      }}
    >
      {icon(color, phone ? 22 : 19)}
      {phone ? (
        <Txt numberOfLines={1} style={[s.pCap, on && { color: C.accent }, danger && { color: C.danger }]}>
          {caption ?? label}
        </Txt>
      ) : (
        text && <Txt style={[s.dCap, { color }]}>{caption ?? label}</Txt>
      )}
    </Pressable>
  );
}

/** iOS 26's real liquid glass where the system has it, else a frosted blur: blurred backdrop, a light edge and a faint sheen. */
const LIQUID = Platform.OS === 'ios' && isLiquidGlassAvailable();

function Glass({ children, style, radius = 28, handlers }: { children: ReactNode; style?: object; radius?: number; handlers?: GestureResponderHandlers }) {
  if (LIQUID) {
    return (
      <GlassView glassEffectStyle="regular" colorScheme="dark" isInteractive style={[{ borderRadius: radius }, style]} {...handlers}>
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[s.glass, { borderRadius: radius }, style]} {...handlers}>
      <BlurView intensity={Platform.OS === 'web' ? 30 : 55} tint="dark" style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.glassSheen, { borderRadius: radius }]} />
      {children}
    </View>
  );
}

/** One icon of the glass tab bar: the open one sits in a lit pill, like iOS' tab bar. */
function NavItem({ label, caption, icon, on, disabled, badge, onPress }: { label: string; caption: string; badge?: number; icon: (color: string, size: number) => ReactNode; on?: boolean; disabled?: boolean; onPress: () => void }) {
  const color = on ? C.accent : C.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!on, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [s.nav, on && s.navOn, pressed && { opacity: 0.7 }, disabled && s.off]}>
      <View>
        {icon(color, 24)}
        {badge ? (
          <View style={s.navBadge}>
            <Txt style={s.navBadgeText}>{badge > 9 ? '9+' : badge}</Txt>
          </View>
        ) : null}
      </View>
      <Txt numberOfLines={1} style={[s.navCap, { color: on ? C.accent : C.muted }]}>
        {caption}
      </Txt>
    </Pressable>
  );
}

/** Desktop: buttons that belong together in one framed segment, Live style. */
function Seg({ children }: { children: ReactNode }) {
  return <View style={s.seg}>{children}</View>;
}

/** Phone: a thin line between tool groups. */
const Gap = () => <View style={s.pSep} />;

/** What is selected, for the status line when the mouse is over nothing. */
function useSelectionText(): string {
  return useStore((st) => {
    const ids = selectedClipIds(st);
    if (st.view === 'arrange' && ids.length > 1) return `${ids.length} Clips ausgewählt`;
    for (const t of st.project.tracks) {
      const clip = ids.length === 1 ? t.clips.find((c) => c.id === ids[0]) : undefined;
      if (!clip) continue;
      const name = clip.notes ? 'MIDI-Clip' : (st.samples.find((x) => x.id === clip.sampleId)?.name.replace(/\.[a-z0-9]+$/i, '') ?? 'Clip');
      const end = clip.start + clip.length;
      return `${t.name} › ${name}  ·  Takt ${+(clip.start + 1).toFixed(2)} – ${+(end + 1).toFixed(2)}`;
    }
    const track = st.project.tracks.find((t) => t.id === st.selectedTrackId);
    if (track) return `Spur: ${track.name}`;
    return isMac() ? 'Rechtsklick oder ⌃-Klick öffnet die Befehle' : 'Rechtsklick öffnet die Befehle';
  });
}

export function BottomBar({ pillOnly = false }: { pillOnly?: boolean } = {}) {
  const view = useStore((s) => s.view);
  const mixerOpen = useStore((s) => s.panel === 'mixer');
  const zoom = useStore((s) => s.zoom);
  const selectedClipId = useStore((s) => s.selectedClipId);
  const multiSelect = useStore((s) => s.multiSelect);
  const autoMode = useStore((s) => s.autoMode);
  // All selected clips muted: the button shows "on" (pressing it unmutes them).
  const clipMuted = useStore((s) => {
    const ids = new Set(selectedClipIds(s));
    const picked = s.project.tracks.flatMap((t) => t.clips.filter((c) => ids.has(c.id)));
    return picked.length > 0 && picked.every((c) => c.muted);
  });
  const drawMode = useStore((s) => s.drawMode);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const hasSelectedTrack = useStore((s) => s.project.tracks.some((t) => t.id === s.selectedTrackId));
  const insets = useSafeAreaInsets();
  const small = useSmall();
  const wide = useAppDims().width >= 1000;
  const selection = useSelectionText();
  const [hint, setHint] = useState<string | null>(null);
  const vocalsOpen = useStore((st) => st.vocalsOpen);
  const communityOpen = useStore((st) => st.panel === 'community');
  const unread = useSocial((st) => totalUnread(st));
  const mode: Mode = small ? 'phone' : 'desk';
  const arrange = view === 'arrange';

  const switchView = (v: 'arrange' | 'session') => {
    if (v === view) return;
    engine.stop();
    setState({ view: v, armedSampleId: null });
  };
  const zoomBy = (f: number) => setState({ zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * f)) });

  const t = (props: Omit<ToolProps, 'mode'>) => <Tool key={props.label} mode={mode} {...props} />;

  const mixer = t({ label: 'Mixer', text: wide, grow: true, cmd: 'mixer', on: mixerOpen, icon: (c, z) => <Mixer size={z} color={c} />, onPress: () => setState((st) => ({ panel: st.panel === 'mixer' ? 'none' : 'mixer' })) });
  const arrBtn = t({ label: 'Arrangement', caption: small ? 'Arrange' : 'Arrangement', text: wide, grow: true, cmd: 'view', on: arrange, icon: (c, z) => <TimelineIcon size={z} color={c} />, onPress: () => switchView('arrange') });
  const sesBtn = t({ label: 'Session-Grid', caption: 'Session', text: wide, grow: true, cmd: 'view', on: !arrange, icon: (c, z) => <GridIcon size={z} color={c} />, onPress: () => switchView('session') });
  const undoBtn = t({ label: 'Rückgängig', caption: 'Rückgängig', grow: true, cmd: 'undo', disabled: !canUndo, icon: (c, z) => <Undo size={z} color={c} />, onPress: undo });
  const redoBtn = t({ label: 'Wiederholen', caption: 'Vor', grow: true, cmd: 'redo', disabled: !canRedo, icon: (c, z) => <Redo size={z} color={c} />, onPress: redo });
  const zoomOut = t({ label: 'Herauszoomen', caption: 'Zoom −', grow: true, cmd: 'zoomOut', icon: (c, z) => <ZoomOut size={z} color={c} />, onPress: () => zoomBy(1 / 1.4) });
  const zoomIn = t({ label: 'Hineinzoomen', caption: 'Zoom +', grow: true, cmd: 'zoomIn', icon: (c, z) => <ZoomIn size={z} color={c} />, onPress: () => zoomBy(1.4) });

  const modes = [
    t({
      label: 'Mehrfachauswahl',
      caption: 'Auswahl',
      on: multiSelect,
      icon: (c, z) => <Check size={z} color={c} />,
      onPress: () => {
        setState({ multiSelect: !multiSelect });
        if (multiSelect) setClipSelection(selectedClipId);
      },
    }),
    t({ label: 'Automations-Modus', caption: 'Automation', cmd: 'autoMode', on: autoMode, icon: (c, z) => <AutoIcon size={z} color={c} />, onPress: () => setState({ autoMode: !autoMode }) }),
    t({ label: 'Automation zeichnen', caption: 'Kurve', cmd: 'drawMode', on: drawMode, icon: (c, z) => <DrawIcon size={z} color={c} />, onPress: () => setState({ drawMode: !drawMode }) }),
  ];
  // Phone, arrangement: the everyday tools (the selection / automation / draw modes live in the menu and on the desktop bar).
  const loopOn = useStore((st) => st.project.loop.enabled);
  const metroOn = useStore((st) => st.metronome);
  const general = [
    t({ label: 'Rückgängig', caption: 'Rückgängig', width: 86, disabled: !canUndo, icon: (c, z) => <Undo size={z} color={c} />, onPress: undo }),
    t({ label: 'Wiederholen', caption: 'Vor', disabled: !canRedo, icon: (c, z) => <Redo size={z} color={c} />, onPress: redo }),
    t({ label: 'Loop an / aus', caption: 'Loop', cmd: 'loop', on: loopOn, icon: (c, z) => <LoopIcon size={z} color={c} />, onPress: () => updateProject((p) => ({ ...p, loop: { ...p.loop, enabled: !p.loop.enabled } })) }),
    t({ label: 'Metronom', caption: 'Metronom', cmd: 'metronome', on: metroOn, icon: (c, z) => <Metronome size={z} color={c} />, onPress: () => setMetronome(!getState().metronome) }),
    t({ label: 'Marker hinzufügen', caption: 'Marker', cmd: 'marker', icon: (c, z) => <Pencil size={z} color={c} />, onPress: () => updateProject((p) => addMarker(p, getState().cursor), { reschedule: false }) }),
  ];
  const clipTools = arrange && selectedClipId
    ? [
        t({ label: clipMuted ? 'Clip einschalten' : 'Clip stummschalten', caption: 'Stumm', cmd: 'muteClip', on: clipMuted, icon: (c, z) => <MuteIcon size={z} color={c} />, onPress: toggleMuteSelectedClips }),
        t({ label: 'Teilen', cmd: 'split', icon: (c, z) => <Scissors size={z} color={c} />, onPress: splitSelectedClip }),
        t({ label: 'Duplizieren', caption: 'Kopie', cmd: 'duplicate', icon: (c, z) => <Copy size={z} color={c} />, onPress: duplicateSelectedClip }),
        t({ label: 'Löschen', cmd: 'delete', icon: (c, z) => <Trash size={z} color={c} />, onPress: deleteSelectedClip }),
        t({ label: 'Clip: Länge & Tempo', caption: 'Clip …', cmd: 'clipView', icon: (c, z) => <More size={z} color={c} />, onPress: () => setState({ panel: 'clip' }) }),
      ]
    : [];
  const trackTools = arrange && !selectedClipId && hasSelectedTrack
    ? [
        t({ label: 'Spur bearbeiten', caption: 'Spur …', cmd: 'rename', icon: (c, z) => <Pencil size={z} color={c} />, onPress: () => setState({ panel: 'track' }) }),
        t({ label: 'Spur duplizieren', caption: 'Kopie', cmd: 'duplicate', icon: (c, z) => <Copy size={z} color={c} />, onPress: duplicateSelectedTrack }),
        t({ label: 'Spur löschen', caption: 'Löschen', danger: true, icon: (c, z) => <Trash size={z} color={c} />, onPress: () => void deleteSelectedTrack(confirmDestructive) }),
      ]
    : [];

  // The same five tabs as the iPhone's system bar: Arrange, Session, Mixer, Library, Chat (Mixer, Library and Chat are pages of their own).
  const activeTab: Tab = useStore((st) => tabOfState(st) ?? (st.view === 'session' ? 'session' : 'arrange'));
  const choose = (tab: Tab) => {
    // The open page's own tab again goes back to the arrangement or the session grid.
    if (tab === activeTab && (tab === 'mixer' || tab === 'library' || tab === 'community')) applyTab(getState().view === 'session' ? 'session' : 'arrange');
    else applyTab(tab);
  };
  const navItems = [
    { label: 'Arrangement', caption: 'Arrange', on: activeTab === 'arrange', badge: 0, icon: (c: string, z: number) => <TimelineIcon size={z} color={c} />, press: () => choose('arrange') },
    ...(FEATURES.session ? [{ label: 'Session-Grid', caption: 'Session', on: activeTab === 'session', badge: 0, icon: (c: string, z: number) => <GridIcon size={z} color={c} />, press: () => choose('session') }] : []),
    { label: 'Mixer', caption: 'Mixer', on: activeTab === 'mixer', badge: 0, icon: (c: string, z: number) => <Mixer size={z} color={c} />, press: () => choose('mixer') },
    { label: 'Sample-Library', caption: 'Library', on: activeTab === 'library', badge: 0, icon: (c: string, z: number) => <LibraryIcon size={z} color={c} />, press: () => choose('library') },
    { label: 'Community', caption: 'Chat', on: activeTab === 'community', badge: unread, icon: (c: string, z: number) => <Users size={z} color={c} />, press: () => choose('community') },
  ];
  // Swipe across the bar like on iOS' tab bar: the item under the finger lights up, lifting the finger opens it.
  const pillRef = useRef<View>(null);
  const pillBox = useRef({ left: 0, width: 1 });
  const [drag, setDrag] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  const itemsRef = useRef(navItems);
  itemsRef.current = navItems;
  const indexAt = (x: number) => {
    const n = itemsRef.current.length;
    return Math.max(0, Math.min(n - 1, Math.floor(((x - pillBox.current.left) / pillBox.current.width) * n)));
  };
  const swipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (_e, g) => {
        pillRef.current?.measureInWindow((x, _y, w) => {
          pillBox.current = { left: x, width: Math.max(1, w) };
          dragRef.current = indexAt(g.x0 + g.dx);
          setDrag(dragRef.current);
        });
      },
      onPanResponderMove: (_e, g) => {
        const i = indexAt(g.moveX);
        if (i !== dragRef.current) {
          dragRef.current = i;
          setDrag(i);
        }
      },
      onPanResponderRelease: () => {
        const i = dragRef.current;
        dragRef.current = null;
        setDrag(null);
        const it = i === null ? undefined : itemsRef.current[i];
        if (it && !it.on) it.press();
      },
      onPanResponderTerminate: () => {
        dragRef.current = null;
        setDrag(null);
      },
    }),
  ).current;

  if (small) {
    return (
      <View pointerEvents="box-none" style={[s.phone, { paddingBottom: 6 + insets.bottom + TAB_BAR_EXTRA }]}>
        {arrange && !pillOnly && (
          // The tools of the moment scroll sideways when they do not fit (the edge fade shows there is more).
          <View style={s.pToolRow}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.pScroll}>
              {general}
              {clipTools.length > 0 && <Gap />}
              {clipTools}
              {trackTools.length > 0 && <Gap />}
              {trackTools}
            </ScrollView>
          </View>
        )}
        {!NATIVE_TABS && (
        <View ref={pillRef} collapsable={false}>
          <Glass style={s.pNavGlass} handlers={swipe.panHandlers}>
            {navItems.map((it, i) => (
              <NavItem key={it.label} label={it.label} caption={it.caption} on={drag === null ? it.on : drag === i} badge={it.badge} icon={it.icon} onPress={it.press} />
            ))}
          </Glass>
        </View>
        )}
      </View>
    );
  }

  return (
    <HintCtx.Provider value={setHint}>
      <View style={[s.desk, { paddingBottom: 7 + insets.bottom }]}>
        <Seg>{mixer}</Seg>
        <Seg>
          {arrBtn}
          {FEATURES.session && sesBtn}
        </Seg>
        <Seg>
          {undoBtn}
          {redoBtn}
        </Seg>
        {arrange && <Seg>{modes}</Seg>}
        {clipTools.length > 0 && <Seg>{clipTools}</Seg>}
        {trackTools.length > 0 && <Seg>{trackTools}</Seg>}
        <View style={s.status}>
          <Txt numberOfLines={1} style={[s.statusText, hint !== null && { color: C.text }]}>
            {hint ?? selection}
          </Txt>
        </View>
        {arrange && (
          <Seg>
            {zoomOut}
            {zoomIn}
          </Seg>
        )}
      </View>
    </HintCtx.Provider>
  );
}

const s = StyleSheet.create({
  off: { opacity: 0.35 },

  // Phone
  phone: { paddingTop: 6, paddingHorizontal: 10, gap: 8, zIndex: 5 },
  pToolRow: { minWidth: 0 },
  pScroll: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 24 },
  glass: { overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(40,40,46,0.55)' },
  glassSheen: { backgroundColor: 'rgba(255,255,255,0.04)', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)' },
  pNavGlass: { flexDirection: 'row', alignItems: 'center', padding: 6, gap: 2 },
  nav: { flex: 1, minWidth: 0, height: 56, borderRadius: 24, alignItems: 'center', justifyContent: 'center', gap: 3 },
  navOn: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  navBadge: { position: 'absolute', top: -5, right: -9, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  navBadgeText: { ...font(700), fontSize: 10, color: C.accentInk },
  navCap: { ...font(600), fontSize: 10.5 },
  pTool: { width: 62, height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)' },
  pGrow: { flex: 1, width: undefined, minWidth: 0 },
  pOn: { backgroundColor: 'rgba(198,255,61,0.13)', borderColor: 'rgba(198,255,61,0.45)' },
  pPressed: { backgroundColor: C.panel2 },
  pCap: { ...font(600), fontSize: 10, color: C.muted, letterSpacing: 0.1 },
  pSep: { width: 1, height: 34, marginHorizontal: 3, backgroundColor: C.line },
  fade: { position: 'absolute', top: 0, bottom: 0, right: 0, width: 24 },

  // Desktop (Live)
  desk: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 7,
    paddingHorizontal: 10,
    borderTopWidth: 1,
    borderTopColor: C.line,
    backgroundColor: '#141417',
    zIndex: 5,
  },
  seg: { flexDirection: 'row', gap: 1, padding: 1, borderRadius: 6, backgroundColor: '#0a0a0c', borderWidth: 1, borderColor: C.line },
  dTool: { minWidth: 40, height: 34, paddingHorizontal: 10, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', borderRadius: 4, backgroundColor: '#232328' },
  dText: { paddingHorizontal: 12 },
  dHover: { backgroundColor: '#2e2e35' },
  dOn: { backgroundColor: C.accent },
  dPressed: { opacity: 0.8 },
  dCap: { ...font(600), fontSize: 12 },
  status: { flex: 1, minWidth: 0, height: 34, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 6, backgroundColor: '#0a0a0c', borderWidth: 1, borderColor: C.lineSoft },
  statusText: { ...mono(), fontSize: 12, color: C.muted },
});
