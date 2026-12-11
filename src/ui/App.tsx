import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { BarlowCondensed_600SemiBold, BarlowCondensed_700Bold } from '@expo-google-fonts/barlow-condensed';
import { JetBrainsMono_400Regular, JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono';
import { useFonts } from 'expo-font';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { engine } from '../audio/engine';
import { preparePageAudio } from '../audio/pageAudio';
import { C, font } from '../constants/theme';
import { matchesKey } from '../lib/keymap';
import { boot, dismissToast, getState, setBrowserW, setState, toast, useStore } from '../lib/store';
import { getSession, useAuthReady, useSession } from '../lib/supabase';
import { driveGrantedScope, driveLinked } from '../lib/drive';
import { DRIVE_RECONNECT_HINT, googleHasOldScopes } from '../lib/googleScopes';
import { fetchSampleAudio, noteAudioUsed, startSync, syncNow } from '../lib/sync';
import { SignInGate } from './SignInGate';
import { isEmailOnlyUser } from '../lib/emailAuth';
import { ArrangeView } from './ArrangeView';
import { BottomBar } from './BottomBar';
import { ClipPanel } from './ClipPanel';
import { ExportPanel } from './ExportPanel';
import { Txt } from './kit';
import { LibraryPanel } from './LibraryPanel';
import { MixerPanel } from './MixerPanel';
import { ArrangerPanel } from './ArrangerPanel';
import { MarkersPanel } from './MarkersPanel';
import { AutomationPanel } from './AutomationPanel';
import { DevicePanel } from './DevicePanel';
import { InstrumentPanel } from './InstrumentPanel';
import { PianoRollPanel } from './PianoRollPanel';
import { ProjectsPanel } from './ProjectsPanel';
import { PromptBar } from './PromptBar';
import { SessionView } from './SessionView';
import { TrackPanel } from './TrackPanel';
import { AccountButton, TopBar } from './TopBar';
import { COMMANDS } from './commands';
import { SampleDragGhost } from './dnd';
import { ContextMenuHost } from './ContextMenu';
import { FileDropHost } from './FileDrop';
import { MENU_BAR_H, MenuBar, MenuPanel, ShortcutsPanel } from './MenuBar';
import { SlicePanel } from './SlicePanel';
import { RecordPanel } from './RecordPanel';
import { ElevenPanel } from './ElevenPanel';
import { PluginPanel } from './PluginPanel';
import { MidiPanel } from './MidiPanel';
import { bootMidi, setRemoteRunner } from '../lib/midiControl';
import type { Panel } from '../lib/store';
import { NATIVE_TABS, PAGE_TABS, TABS, TAB_BAR_EXTRA, type Tab } from '../lib/nativeTabs';
import { BarInsetContext, useAppDims, useSmall } from './hooks';
import { browserWidth, clampScale, fullHeight, placementFor } from './sheetLayout';
import { useDrag, web } from './drag';
import { SheetPlace } from './Sheet';
import { ExportProgressCard } from './ExportProgressCard';
import { FloatingWindow } from './FloatingWindow';
import { NoteFxPanel } from './NoteFxPanel';
import { openWindow, refitWindows } from '../lib/windowActions';
import { isFloatPanel, type WinId } from '../lib/windows';
import type { ReactNode } from 'react';
import { leaveChat } from '../lib/call';
import { watchNotificationTaps } from '../lib/push';
import { targetFromSearch, withoutOpen } from '../lib/deepLink';
import { initSocial, openChatWith, watchSocialAuth } from '../lib/social';
import { CallDock } from './CallDock';
import { IncomingCall } from './IncomingCall';
import { CommunityPanel } from './CommunityPanel';
import { CreatePanel } from './CreatePanel';
import { PacksPanel } from './PacksPanel';
import { SongtextPanel } from './SongtextPanel';
import { NotesPanel } from './NotesPanel';
import { SettingsPanel } from './SettingsPanel';
import { MelodyTrainPanel } from './MelodyTrainPanel';

const getStateBrowserW = () => getState().browserW;

/** A tab page of the iPhone's system bar: full screen, no close button (the tab bar is the way out). */
const PAGE_PLACE = { column: true, page: true, onClose: () => setState({ panel: 'none' }) };

const BROWSER_PLACE = { column: true, onClose: () => setState({ browserOpen: false }) };

const WINDOW_PANELS: Record<WinId, ReactNode> = { instrument: <InstrumentPanel />, devices: <DevicePanel />, notefx: <NoteFxPanel /> };

function panelBody(panel: Panel) {
  return (
    <>
      {panel === 'library' && <LibraryPanel />}
      {panel === 'mixer' && <MixerPanel />}
      {panel === 'projects' && <ProjectsPanel />}
      {panel === 'clip' && <ClipPanel />}
      {panel === 'track' && <TrackPanel />}
      {panel === 'export' && <ExportPanel />}
      {panel === 'piano' && <PianoRollPanel />}
      {panel === 'instrument' && <InstrumentPanel />}
      {panel === 'devices' && <DevicePanel />}
      {panel === 'notefx' && <NoteFxPanel />}
      {panel === 'automation' && <AutomationPanel />}
      {panel === 'arranger' && <ArrangerPanel />}
      {panel === 'songtext' && <SongtextPanel />}
      {panel === 'notes' && <NotesPanel />}
      {panel === 'melodytrain' && <MelodyTrainPanel />}
      {panel === 'settings' && <SettingsPanel />}
      {panel === 'markers' && <MarkersPanel />}
      {panel === 'shortcuts' && <ShortcutsPanel />}
      {panel === 'menu' && <MenuPanel />}
      {panel === 'slice' && <SlicePanel />}
      {panel === 'record' && <RecordPanel />}
      {panel === 'midi' && <MidiPanel />}
      {panel === 'eleven' && <ElevenPanel />}
      {panel === 'plugins' && <PluginPanel />}
      {panel === 'community' && <CommunityPanel />}
      {panel === 'create' && <CreatePanel />}
      {panel === 'packs' && <PacksPanel />}
    </>
  );
}

export function Shell({ page }: { page?: Tab } = {}) {
  const view = useStore((st) => st.view);
  const panel = useStore((st) => st.panel);
  const sheetSize = useStore((st) => st.sheetSize);
  const sheetScale = useStore((st) => st.sheetScale);
  const toasts = useStore((st) => st.toasts);
  const insets = useSafeAreaInsets();
  const { width, height } = useAppDims();
  const small = useSmall();
  const menuBar = Platform.OS === 'web' && !small;
  const [bottomH, setBottomH] = useState(0);
  const floatBar = useSmall() && !NATIVE_TABS && !(PAGE_TABS as string[]).includes(panel);
  // Library, Packs and Community are pages of their own on a phone (nothing behind them), not sheets over the arrangement; Studio and Create show the arrangement.
  // Without the system bar the phone gets the same layout from the in-app bar: the page follows the state.
  const inAppTabs = small && !NATIVE_TABS;
  const pagePanel: Tab | null = page && PAGE_TABS.includes(page) ? page : inAppTabs && (PAGE_TABS as string[]).includes(panel) ? (panel as Tab) : null;
  const close = () => setState({ panel: 'none' });
  const windows = useStore((st) => st.windows);
  // Wide screens: the plugin panels float as windows instead of opening as a sheet (see the effect below).
  const floated = menuBar && isFloatPanel(panel);
  const open = panel !== 'none' && !floated && panel !== pagePanel;
  const browserOpen = useStore((st) => st.browserOpen);
  const browser = menuBar && browserOpen;
  const wantedW = useStore((st) => st.browserW);
  const browserW = browser ? browserWidth(width, wantedW) : 0;
  // The browser's right edge: drag it to make the column wider or narrower (remembered on this device).
  const edgeStart = useRef(0);
  const edge = useDrag('start', browser, (dx, _dy, phase) => {
    if (phase === 'cancel') return;
    if (edgeStart.current === 0) edgeStart.current = browserW;
    setState({ browserW: browserWidth(width, edgeStart.current + dx) });
    if (phase === 'end') {
      setBrowserW(getStateBrowserW());
      edgeStart.current = 0;
    }
  });
  const layout = placementFor(panel, sheetSize, { width: width - browserW, height }, menuBar, sheetScale);
  const docked = open && layout.docked;
  // A tab panel's sheet and backdrop stop above the in-app tab bar, so the next tab opens with one tap instead of the backdrop eating it.
  const barClear = !NATIVE_TABS && (TABS as string[]).includes(panel) ? bottomH : 0;
  // The handle on a docked sheet's top edge: drag up or down to make it as tall as you need (kept as a fraction of its full height).
  const dragStart = useRef(0);
  const fullH = fullHeight(panel, { height }, menuBar);
  const handle = useDrag('start', docked && sheetSize !== 'bar', (_dx, dy, phase) => {
    if (phase === 'cancel') return;
    if (dragStart.current === 0) dragStart.current = layout.height ?? 0;
    const next = clampScale((dragStart.current - dy) / fullH);
    setState({ sheetSize: 'full', sheetScale: next });
    if (phase === 'end') dragStart.current = 0;
  });

  // Live layout: on a wide screen the Library is the browser column, not a panel.
  useEffect(() => {
    if (menuBar && panel === 'library') setState({ panel: 'none', browserOpen: true });
  }, [menuBar, panel]);

  // Plugin windows: opening Sound, Geräte or MIDI-Effekte on a wide screen opens (or raises) a floating window.
  useEffect(() => {
    if (floated && isFloatPanel(panel)) openWindow(panel);
  }, [floated, panel]);
  // A resized browser window pulls the plugin windows back on screen.
  useEffect(() => {
    refitWindows();
  }, [width, height]);

  // The Android back button closes the panel (the panel used to be a Modal that did this).
  useEffect(() => {
    if (!open || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setState({ panel: 'none' });
      return true;
    });
    return () => sub.remove();
  }, [open]);

  return (
    <View style={[s.app, { paddingTop: insets.top }]}>
      {menuBar && <MenuBar />}
      {!pagePanel && <TopBar />}
      {/* A docked panel takes its height from the arrangement, so the tracks above stay visible and scrollable. */}
      <View style={s.row}>
        {browser && (
          <View style={[s.browser, { width: browserW }]}>
            <SheetPlace.Provider value={BROWSER_PLACE}>
              <LibraryPanel />
            </SheetPlace.Provider>
            <View {...edge} accessibilityLabel="Browserbreite ziehen" style={[s.edge, web({ touchAction: 'none', cursor: 'ew-resize' })]} />
          </View>
        )}
        {pagePanel ? (
          <View style={[s.main, { backgroundColor: C.bg2, paddingBottom: insets.bottom + TAB_BAR_EXTRA }]}>
            <SheetPlace.Provider value={PAGE_PLACE}>{panelBody(pagePanel as Panel)}</SheetPlace.Provider>
            {/* The pages have no top bar: Settings / profile stays reachable at the top right. */}
            <View style={s.pageAccount}>
              <AccountButton />
            </View>
          </View>
        ) : (
          <View style={[s.main, docked && { marginBottom: (layout.height ?? 0) + (floatBar ? bottomH : 0) }]}>
            <BarInsetContext.Provider value={floatBar && !docked ? bottomH : 0}>
              {view === 'arrange' ? <ArrangeView /> : <SessionView />}
              <PromptBar />
            </BarInsetContext.Provider>
          </View>
        )}
      </View>
      {/* On a phone the bar floats over the bottom of the content (frosted glass needs something behind it to blur). */}
      {(!pagePanel || inAppTabs) && (
        <View onLayout={(e) => setBottomH(e.nativeEvent.layout.height)} pointerEvents="box-none" style={floatBar && bottomH > 0 ? { marginTop: -bottomH, zIndex: 5 } : undefined}>
          <BottomBar pillOnly={!!pagePanel} />
        </View>
      )}

      {open && (
        <View style={[s.overlay, docked ? { left: layout.detail ? browserW : 0, right: 0, bottom: bottomH, height: layout.height } : { top: menuBar ? MENU_BAR_H : 0, left: 0, right: 0, bottom: barClear }]} pointerEvents="box-none">
          <View style={docked ? s.dockRow : layout.center ? s.centerRow : s.modalRow} pointerEvents="box-none">
            {!docked && !layout.modeless && <Pressable style={layout.center ? s.backdropFill : s.backdrop} onPress={close} />}
            {(docked && !layout.detail) || layout.modeless ? <View style={{ flex: 1 }} pointerEvents="none" /> : null}
            <View
              style={[
                s.sheet,
                docked ? s.sheetDocked : layout.center ? [s.dialog, { maxHeight: Math.round(height * 0.86) }] : { paddingTop: insets.top, paddingBottom: insets.bottom + TAB_BAR_EXTRA },
                layout.detail ? { flex: 1, borderTopLeftRadius: 0 } : { width: layout.width },
              ]}
            >
              {docked && sheetSize !== 'bar' && (
                <View {...handle} accessibilityLabel="Fenstergröße ziehen" style={[s.grip, web({ touchAction: 'none', cursor: 'ns-resize' })]}>
                  <View style={s.gripPill} />
                </View>
              )}
              {panelBody(panel)}
            </View>
          </View>
        </View>
      )}

      {menuBar &&
        windows.map((w, i) => (
          <FloatingWindow key={w.id} win={w} z={i}>
            {WINDOW_PANELS[w.id]}
          </FloatingWindow>
        ))}

      <View pointerEvents="box-none" style={[s.toasts, { bottom: 150 + insets.bottom + TAB_BAR_EXTRA, width: Math.min(440, width - 24), left: (width - Math.min(440, width - 24)) / 2 }]}>
        {toasts.map((t) => (
          <View key={t.id} pointerEvents={t.action ? 'auto' : 'none'} style={[s.toast, t.action && s.toastAction, t.kind === 'error' && { borderColor: C.danger }]}>
            <Txt>{t.text}</Txt>
            {t.action && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.action.label}
                onPress={() => {
                  const run = t.action?.run;
                  dismissToast(t.id);
                  run?.();
                }}
                style={s.toastBtn}
              >
                <Txt style={[font(700), { color: C.accent }]}>{t.action.label}</Txt>
              </Pressable>
            )}
          </View>
        ))}
      </View>
      <CallDock />
      <IncomingCall top={insets.top + 8} />
      <ExportProgressCard bottom={96 + insets.bottom + TAB_BAR_EXTRA} />
      <SampleDragGhost />
      <ContextMenuHost />
      <FileDropHost />
    </View>
  );
}

/**
 * Web: start audio on the first tap anywhere, and again after iOS paused it (lock screen, call).
 * Safari only allows that inside a gesture, and a later async step (decoding, loading) is too late.
 */
function useAudioUnlock() {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onGesture = () => {
      preparePageAudio(); // iOS pauses the silent player in the background
      if (engine.ctx?.state !== 'running') void engine.unlock().catch(() => undefined);
    };
    const events = ['touchend', 'click', 'keydown'] as const;
    events.forEach((ev) => window.addEventListener(ev, onGesture, true));
    return () => events.forEach((ev) => window.removeEventListener(ev, onGesture, true));
  }, []);
}

// MIDI remote control (channel 16 notes) runs the same commands as the keys and menus.
setRemoteRunner((id) => {
  const cmd = COMMANDS.find((c) => c.id === id);
  if (!cmd || (cmd.enabled && !cmd.enabled())) return false;
  cmd.run();
  return true;
});

/** Keyboard shortcuts (web): Ableton Live's, from the command table in `commands.ts`. */
function useShortcuts() {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      // A focused button already handles Space itself (react-native-web presses it).
      if (e.code === 'Space' && target !== document.body && target?.closest?.('[tabindex], button, [role="button"]')) return;
      for (const cmd of COMMANDS) {
        if (!cmd.keys?.some((k) => matchesKey(e, k))) continue;
        if (cmd.enabled && !cmd.enabled()) continue;
        e.preventDefault();
        cmd.run();
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Zooms the whole interface (web): CSS zoom scales the content, the box keeps filling the window. */
function ZoomBox({ children }: { children: ReactNode }) {
  const scale = useStore((st) => st.uiScale);
  if (Platform.OS !== 'web' || scale === 1) return <>{children}</>;
  const zoomed = { zoom: scale, width: '100%', height: '100%' } as unknown as object;
  return <View style={zoomed}>{children}</View>;
}

let oldScopeHinted = false;

/** Once per launch: the stored Drive token still carries drive.readonly, so the user should reconnect. */
function hintOldDriveScopes() {
  if (oldScopeHinted) return;
  void driveGrantedScope().then((scope) => {
    if (oldScopeHinted || !googleHasOldScopes(scope ?? undefined)) return;
    oldScopeHinted = true;
    toast(DRIVE_RECONNECT_HINT);
  });
}

/** `signedIn` replaces the usual single screen once the Google account is signed in (Drive is a second step). */
export function App({ signedIn }: { signedIn?: ReactNode } = {}) {
  const ready = useStore((st) => st.ready);
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
    BarlowCondensed_600SemiBold,
    BarlowCondensed_700Bold,
  });

  const session = useSession();
  const authReady = useAuthReady();

  useShortcuts();
  useAudioUnlock();

  useEffect(() => {
    // getSession restores the login (on web it also finishes a Google sign-in that just redirected
    // back with ?code=), then Drive sync starts.
    engine.fetchAudio = fetchSampleAudio; // Drive is the master copy: missing audio is fetched from there
    engine.onAudioUsed = noteAudioUsed;
    engine.onLoadFailed = (names, reason) => toast(`Kein Ton: ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''} nicht geladen (${reason})`, 'error');
    void Promise.all([boot(), getSession()]).then(async ([, s]) => {
      startSync();
      // Signed in without a Drive grant: the connect step is the next thing to do. A deep link below still wins.
      // an e-mail account has no Google, so no Drive step
      if (s && isEmailOnlyUser(s.user)) {
        /* nothing to connect */
      } else if (s && !(await driveLinked())) setState({ panel: 'settings' });
      else if (s) hintOldDriveScopes();
      // "?open=songtext" (the Ableton Bridge's "Stil trainieren in der SAMPLEVX-App") opens that tool once
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const target = targetFromSearch(window.location.search);
        if (target) {
          window.history.replaceState(null, '', window.location.pathname + withoutOpen(window.location.search));
          setState(target === 'vocals' ? { vocalsOpen: true } : { panel: target });
        }
      }
    });
    // Friends, chats and unread messages (a quiet no-op when signed out or the community tables are missing).
    watchSocialAuth(() => void leaveChat());
    void getSession()
      .then(() => initSocial())
      .then(() => watchNotificationTaps((roomId) => openChatWith(roomId)))
      .catch((e) => console.warn('Community nicht verfügbar', e));
    void bootMidi();
  }, []);

  return (
    <SafeAreaProvider style={{ backgroundColor: C.bg }}>
      {ready && fontsLoaded && authReady && !session ? (
        <SignInGate
          onDone={() => {
            void driveLinked().then((ok) => {
              if (!ok) setState({ panel: 'settings' });
              else hintOldDriveScopes();
            });
          }}
        />
      ) : ready && fontsLoaded && authReady && session ? (
        signedIn ?? (
          <ZoomBox>
            <Shell />
          </ZoomBox>
        )
      ) : (
        <View style={s.app} />
      )}
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  app: { flex: 1, backgroundColor: C.bg, overflow: 'hidden' },
  main: { flex: 1, minHeight: 0, minWidth: 0 },
  pageAccount: { position: 'absolute', top: 10, right: 12, zIndex: 6 },
  row: { flex: 1, flexDirection: 'row', minHeight: 0 },
  browser: { backgroundColor: C.bg2, borderRightWidth: 1, borderRightColor: C.line },
  edge: { position: 'absolute', top: 0, bottom: 0, right: -4, width: 8, zIndex: 25 },
  overlay: { position: 'absolute', zIndex: 30 },
  modalRow: { flex: 1, flexDirection: 'row' },
  dockRow: { flex: 1, flexDirection: 'row' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  backdropFill: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.45)' },
  centerRow: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  dialog: { borderWidth: 1, borderColor: C.line, borderRadius: 16, overflow: 'hidden' },
  sheet: { backgroundColor: C.bg2, borderLeftWidth: 1, borderLeftColor: C.line },
  grip: { position: 'absolute', top: 0, left: 0, right: 0, height: 18, zIndex: 20, alignItems: 'center', justifyContent: 'center' },
  gripPill: { width: 44, height: 4, borderRadius: 2, backgroundColor: C.dim },
  sheetDocked: { borderTopWidth: 1, borderTopColor: C.line, borderTopLeftRadius: 14, overflow: 'hidden' },
  toasts: { position: 'absolute', gap: 6, zIndex: 40 },
  toast: {
    backgroundColor: C.panel2,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  toastAction: { gap: 8 },
  toastBtn: { alignSelf: 'flex-start', paddingVertical: 2 },
});
