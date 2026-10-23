import { ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C } from '../constants/theme';
import { engine } from '../audio/engine';
import { deleteSelectedClip, deleteSelectedTrack, duplicateSelectedClip, duplicateSelectedTrack, splitSelectedClip, toggleMuteSelectedClips } from '../lib/actions';
import { redo, selectedClipIds, setClipSelection, setState, undo, useStore } from '../lib/store';
import { MAX_ZOOM, MIN_ZOOM } from './ArrangeView';
import { confirmDestructive } from './confirm';
import { AutoIcon, Check, DrawIcon, MuteIcon, Copy, GridIcon, Mixer, More, Pencil, Redo, Scissors, TimelineIcon, Trash, Undo, ZoomIn, ZoomOut } from './icons';
import { useSmall } from './hooks';
import { IconBtn, PillGroup, Spacer, iconColor } from './kit';

export function BottomBar() {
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
  const selectedCount = useStore((s) => selectedClipIds(s).length);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const hasSelectedTrack = useStore((s) => s.project.tracks.some((t) => t.id === s.selectedTrackId));
  const insets = useSafeAreaInsets();
  const small = useSmall();

  const tools = (
    <>
      {view === 'arrange' && (
        <PillGroup>
          <IconBtn
            accessibilityLabel="Mehrfachauswahl"
            accessibilityState={{ selected: multiSelect }}
            onPress={() => {
              setState({ multiSelect: !multiSelect });
              if (multiSelect) setClipSelection(selectedClipId);
            }}
          >
            <Check size={16} color={iconColor(multiSelect)} />
          </IconBtn>
          <IconBtn accessibilityLabel="Automations-Modus" accessibilityState={{ selected: autoMode }} onPress={() => setState({ autoMode: !autoMode })}>
            <AutoIcon size={16} color={iconColor(autoMode)} />
          </IconBtn>
          <IconBtn accessibilityLabel="Zeichenmodus" accessibilityState={{ selected: drawMode }} onPress={() => setState({ drawMode: !drawMode })}>
            <DrawIcon size={16} color={iconColor(drawMode)} />
          </IconBtn>
        </PillGroup>
      )}

      {view === 'arrange' && selectedClipId && (
        <PillGroup>
          <IconBtn accessibilityLabel={clipMuted ? 'Clip einschalten' : 'Clip stummschalten'} accessibilityState={{ selected: clipMuted }} onPress={toggleMuteSelectedClips}>
            <MuteIcon size={16} color={iconColor(clipMuted)} />
          </IconBtn>
          <IconBtn accessibilityLabel="Teilen" onPress={splitSelectedClip}>
            <Scissors size={16} />
          </IconBtn>
          <IconBtn accessibilityLabel="Duplizieren" onPress={duplicateSelectedClip}>
            <Copy size={16} />
          </IconBtn>
          <IconBtn accessibilityLabel="Löschen" onPress={deleteSelectedClip}>
            <Trash size={16} />
          </IconBtn>
          <IconBtn accessibilityLabel="Clip: Länge & Tempo" onPress={() => setState({ panel: 'clip' })}>
            <More size={16} />
          </IconBtn>
        </PillGroup>
      )}

      {view === 'arrange' && !selectedClipId && hasSelectedTrack && (
        <PillGroup>
          <IconBtn accessibilityLabel="Spur bearbeiten" onPress={() => setState({ panel: 'track' })}>
            <Pencil size={16} />
          </IconBtn>
          <IconBtn accessibilityLabel="Spur duplizieren" onPress={duplicateSelectedTrack}>
            <Copy size={16} />
          </IconBtn>
          <IconBtn accessibilityLabel="Spur löschen" onPress={() => void deleteSelectedTrack(confirmDestructive)}>
            <Trash size={16} color={C.danger} />
          </IconBtn>
        </PillGroup>
      )}

      {!small && <Spacer />}

      {view === 'arrange' && (
        <PillGroup>
          <IconBtn accessibilityLabel="Herauszoomen" onPress={() => setState({ zoom: Math.max(MIN_ZOOM, zoom / 1.4) })}>
            <ZoomOut size={18} />
          </IconBtn>
          <IconBtn accessibilityLabel="Hineinzoomen" onPress={() => setState({ zoom: Math.min(MAX_ZOOM, zoom * 1.4) })}>
            <ZoomIn size={18} />
          </IconBtn>
        </PillGroup>
      )}
    </>
  );

  const switchView = (v: 'arrange' | 'session') => {
    if (v === view) return;
    engine.stop();
    setState({ view: v, armedSampleId: null });
  };

  return (
    <View style={[s.bar, small && s.barSm, { paddingBottom: 8 + insets.bottom }]}>
      <PillGroup>
        {/* a second tap closes it again, like Live's view buttons */}
        <IconBtn
          accessibilityLabel="Mixer"
          accessibilityState={{ selected: mixerOpen }}
          onPress={() => setState((st) => ({ panel: st.panel === 'mixer' ? 'none' : 'mixer' }))}
        >
          <Mixer size={18} color={iconColor(mixerOpen)} />
        </IconBtn>
      </PillGroup>
      <PillGroup>
        <IconBtn accessibilityLabel="Arrangement" onPress={() => switchView('arrange')}>
          <TimelineIcon size={18} color={iconColor(view === 'arrange')} />
        </IconBtn>
        <IconBtn accessibilityLabel="Session-Grid" onPress={() => switchView('session')}>
          <GridIcon size={18} color={iconColor(view === 'session')} />
        </IconBtn>
      </PillGroup>

      <PillGroup>
        <IconBtn accessibilityLabel="Rückgängig" disabled={!canUndo} onPress={undo}>
          <Undo size={16} />
        </IconBtn>
        <IconBtn accessibilityLabel="Wiederholen" disabled={!canRedo} onPress={redo}>
          <Redo size={16} />
        </IconBtn>
      </PillGroup>

      {small ? (
        // A phone has room for the fixed groups only: the tools of the moment scroll sideways (the edge
        // fade shows there is more), so nothing is cut off at the screen edge.
        <View style={s.scrollWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.scroll}>
            {tools}
          </ScrollView>
          <View pointerEvents="none" style={s.fade}>
            <Svg width="100%" height="100%">
              <Defs>
                <LinearGradient id="bar-fade" x1="0" y1="0" x2="1" y2="0">
                  <Stop offset="0" stopColor={C.bg} stopOpacity={0} />
                  <Stop offset="1" stopColor={C.bg} stopOpacity={1} />
                </LinearGradient>
              </Defs>
              <Rect width="100%" height="100%" fill="url(#bar-fade)" />
            </Svg>
          </View>
        </View>
      ) : (
        tools
      )}
    </View>
  );
}

const s = StyleSheet.create({
  barSm: { gap: 4, paddingHorizontal: 8 },
  scrollWrap: { flex: 1, minWidth: 0 },
  scroll: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 18 },
  fade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 18,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderTopColor: C.lineSoft,
    backgroundColor: C.bg,
    zIndex: 5,
  },
});
