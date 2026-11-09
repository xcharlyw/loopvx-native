import { SEP, contextItems, menuHeight, menuPosition } from './contextMenu';

describe('contextItems', () => {
  it('a clip: edit commands, then MIDI or audio specific ones', () => {
    const midi = contextItems('clip', { midi: true });
    expect(midi.slice(0, 5)).toEqual(['cut', 'copy', 'paste', 'duplicate', 'delete']);
    expect(midi).toContain('quantize');
    expect(midi).toContain('pianoRoll');
    expect(midi).not.toContain('slice');
    const audio = contextItems('clip');
    expect(audio).toContain('slice');
    // All three Audio → MIDI ways, so a lead that "auto" misreads as chords can be read as a melody from the menu too.
    expect(audio).toEqual(expect.arrayContaining(['audioToMidi', 'audioToMidiMelody', 'audioToMidiChords']));
    expect(midi).not.toContain('audioToMidiMelody');
    expect(audio).not.toContain('pianoRoll');
  });

  it('a track: group tracks cannot be frozen and hold no clips; members can leave their group', () => {
    expect(contextItems('track', { midi: true })).toEqual(expect.arrayContaining(['rename', 'groupTrack', 'freezeTrack', 'midiClip', 'instrument']));
    const group = contextItems('track', { group: true });
    expect(group).toContain('ungroupTrack');
    expect(group).not.toContain('freezeTrack');
    expect(group).not.toContain('selectAll');
    expect(contextItems('track', { inGroup: true })).toContain('ungroupTrack');
  });

  it('separators never start, end or double up', () => {
    for (const list of [contextItems('lane'), contextItems('lane', { group: true }), contextItems('track', { group: true }), contextItems('clip')]) {
      expect(list[0]).not.toBe(SEP);
      expect(list[list.length - 1]).not.toBe(SEP);
      expect(list.some((x, i) => x === SEP && list[i + 1] === SEP)).toBe(false);
    }
  });
});

describe('menuPosition', () => {
  it('opens at the pointer and flips at the right and bottom edges', () => {
    expect(menuPosition(100, 100, 280, 300, 1440, 900)).toEqual({ left: 100, top: 100 });
    expect(menuPosition(1300, 100, 280, 300, 1440, 900).left).toBe(1020);
    expect(menuPosition(100, 800, 280, 300, 1440, 900).top).toBe(500);
    // taller than the room above and below: kept on screen
    expect(menuPosition(100, 300, 280, 600, 1440, 700).top).toBe(94);
  });

  it('height counts rows and separators', () => {
    expect(menuHeight(['a', SEP, 'b'])).toBe(2 * 6 + 2 + 28 + 9 + 28);
  });
});
