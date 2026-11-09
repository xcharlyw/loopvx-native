// The context menu (right click, or Ctrl+click on a Mac), Ableton Live style: what was clicked decides the commands offered,
// each with its shortcut. Pure: the lists are command ids from `COMMANDS` (ui/commands.ts) and '-' for a separator line.

export type CtxKind = 'clip' | 'track' | 'lane';

export interface CtxFacts {
  /** The track is a MIDI track (or the clip a MIDI clip). */
  midi?: boolean;
  /** The track is a group track. */
  group?: boolean;
  /** The track plays in a group. */
  inGroup?: boolean;
}

export const SEP = '-';

export function contextItems(kind: CtxKind, f: CtxFacts = {}): string[] {
  const items =
    kind === 'clip'
      ? [
          'cut', 'copy', 'paste', 'duplicate', 'delete', SEP,
          'split', 'consolidate', f.midi ? 'quantize' : 'slice', f.midi ? null : 'audioToMidi', f.midi ? null : 'audioToMidiMelody', f.midi ? null : 'audioToMidiChords', SEP,
          'muteClip', 'loopSel', SEP,
          f.midi ? 'pianoRoll' : null, 'clipProps',
        ]
      : kind === 'track'
        ? [
            'rename', 'duplicateTrack', 'deleteTrack', SEP,
            f.group || f.inGroup ? 'ungroupTrack' : 'groupTrack', f.group ? null : 'freezeTrack', SEP,
            f.midi ? 'midiClip' : null, f.group ? null : 'selectAll', 'devices', f.midi ? 'instrument' : null, SEP,
            'audioTrack', 'midiTrack',
          ]
        : ['paste', f.midi ? 'midiClip' : null, 'marker', f.group ? null : 'selectAll', SEP, 'audioTrack', 'midiTrack'];
  return tidy(items.filter((x): x is string => x !== null));
}

/** No separator at the start or end, never two in a row. */
function tidy(items: string[]): string[] {
  const out: string[] = [];
  for (const it of items) if (it !== SEP || (out.length && out[out.length - 1] !== SEP)) out.push(it);
  while (out[out.length - 1] === SEP) out.pop();
  return out;
}

export const ITEM_H = 28;
export const SEP_H = 9;
export const MENU_PAD = 6;
export const MENU_W = 310;

export const menuHeight = (items: string[]) => items.reduce((h, it) => h + (it === SEP ? SEP_H : ITEM_H), 2 * MENU_PAD + 2);

/** Where the menu opens: at the pointer, moved left/up when it would leave the screen (like a desktop menu). */
export function menuPosition(x: number, y: number, w: number, h: number, screenW: number, screenH: number, margin = 6): { left: number; top: number } {
  const flip = (at: number, size: number, screen: number) =>
    at + size + margin <= screen ? at : at - size >= margin ? at - size : Math.max(margin, screen - size - margin);
  return { left: flip(x, w, screenW), top: flip(y, h, screenH) };
}
