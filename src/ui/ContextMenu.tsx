import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { engine } from '../audio/engine';
import { cursorGrid, snapBars } from '../audio/timing';
import { C } from '../constants/theme';
import { setCursor } from '../lib/actions';
import { MENU_PAD, MENU_W, SEP, contextItems, menuHeight, menuPosition, type CtxKind } from '../lib/contextMenu';
import { findClip, groupOf, trackKind } from '../lib/project';
import { getState, selectedClipIds, setClipSelection, setState } from '../lib/store';
import { commandById } from './commands';
import { layoutPx } from './events';
import { useAppDims } from './hooks';
import { MenuItem } from './MenuBar';

// Right click (Ctrl+click on a Mac) in the arrangement opens Live's context menu: the clip, track header or lane under the
// pointer is selected first (a clip already in the selection keeps the selection), then the commands that fit it are listed
// with their shortcuts. Web only; the targets carry `data-ctx` / `data-ctxid` (`ctxProps.ts`), one listener finds them.

interface Open {
  x: number;
  y: number;
  items: string[];
}

/** Selects what was clicked and returns the menu for it. */
function prepare(kind: CtxKind, id: string, el: Element, clientX: number): string[] {
  const { project, zoom } = getState();
  if (kind === 'clip') {
    const found = findClip(project, id);
    if (!found) return [];
    if (!selectedClipIds().includes(id)) setClipSelection(id);
    setState({ selectedTrackId: found.track.id });
    if (!engine.playing) {
      // Like a left click on a clip (and Live's insert marker): "Clip teilen" and Paste act where the click was.
      const box = el.getBoundingClientRect();
      const at = snapBars(found.clip.start + layoutPx(clientX - box.left) / zoom, cursorGrid(zoom));
      setCursor(Math.min(found.clip.start + found.clip.length, Math.max(found.clip.start, at)));
    }
    return contextItems('clip', { midi: !!found.clip.notes });
  }
  const track = project.tracks.find((t) => t.id === id);
  if (!track) return [];
  setState({ selectedTrackId: track.id, selectedClipId: null });
  const facts = { midi: trackKind(track) === 'midi', group: trackKind(track) === 'group', inGroup: !!groupOf(project, track) };
  if (kind === 'lane' && !engine.playing) {
    // Like Live's insert marker: Paste and "MIDI-Clip einfügen" act where the click was.
    const box = el.getBoundingClientRect();
    setCursor(Math.max(0, snapBars(layoutPx(clientX - box.left) / zoom, cursorGrid(zoom))));
  }
  return contextItems(kind, facts);
}

export function ContextMenuHost() {
  const [open, setOpen] = useState<Open | null>(null);
  const dims = useAppDims();

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    // A long press on a phone also fires `contextmenu`: fingers keep their own long-press actions.
    let touch = false;
    const down = (e: PointerEvent) => {
      touch = e.pointerType === 'touch';
    };
    const onMenu = (e: MouseEvent) => {
      if (touch) return;
      // The topmost element under the pointer that is not the open menu or its backdrop.
      const under = document.elementsFromPoint(e.clientX, e.clientY).find((el) => !el.closest('[data-ctxmenu]'));
      if (under && /^(INPUT|TEXTAREA)$/.test(under.tagName)) return; // text fields keep the browser's menu (paste)
      const target = under?.closest('[data-ctx]');
      const kind = target?.getAttribute('data-ctx') as CtxKind | null;
      const id = target?.getAttribute('data-ctxid');
      if (!target || !kind || !id) {
        if (document.querySelector('[data-ctxmenu]')) {
          e.preventDefault();
          setOpen(null);
        }
        return;
      }
      e.preventDefault();
      const items = prepare(kind, id, target, e.clientX);
      setOpen(items.length ? { x: layoutPx(e.clientX), y: layoutPx(e.clientY), items } : null);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('contextmenu', onMenu, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('contextmenu', onMenu, true);
    };
  }, []);

  useEffect(() => {
    if (!open || Platform.OS !== 'web') return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(null);
      }
    };
    const close = () => setOpen(null);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('wheel', close);
    };
  }, [open]);

  if (!open) return null;
  const pos = menuPosition(open.x, open.y, MENU_W, menuHeight(open.items), dims.width, dims.height);
  const close = () => setOpen(null);
  return (
    <>
      <Pressable {...ctxMenuMark} accessibilityLabel="Kontextmenü schließen" style={s.catcher} onPress={close} />
      <View {...ctxMenuMark} accessibilityRole="menu" style={[s.menu, { left: pos.left, top: pos.top }]}>
        {open.items.map((id, i) => {
          if (id === SEP) return <View key={`sep${i}`} style={s.sep} />;
          const cmd = commandById(id);
          return cmd ? <MenuItem key={id} cmd={cmd} onDone={close} /> : null;
        })}
      </View>
    </>
  );
}

const ctxMenuMark = Platform.OS === 'web' ? ({ dataSet: { ctxmenu: '1' } } as object) : {};

const s = StyleSheet.create({
  catcher: { position: 'fixed' as 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 300 },
  menu: {
    position: 'fixed' as 'absolute',
    zIndex: 301,
    width: MENU_W,
    paddingVertical: MENU_PAD,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  sep: { height: 1, backgroundColor: C.lineSoft, marginVertical: 4, marginHorizontal: 8 },
});
