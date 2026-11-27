import fs from 'fs';
import path from 'path';
import vm from 'vm';

// The Live side of the Ableton devices (ableton/src/loopvx-live.js, Max's ES5 [js]) run against a small fake Live set:
// a stand-in for Max's LiveAPI with the Live 12 properties and functions the script uses.
type Clip = { id: number; start: number; end: number; length: number; name: string; [k: string]: unknown };
interface FakeSet {
  tempo: number;
  root: number;
  scale: string;
  time: number;
  scene: number;
  cues: { id: number; time: number; name: string }[];
  tracks: { name: string; midi: boolean; group?: boolean; slots: (Clip | null)[]; arr: Clip[]; devices?: number }[];
  filePath?: string;
  canInsert?: boolean;
  calls: string[];
}

function run(set: FakeSet, deviceTrack: number) {
  let nextId = 1000;
  const byId = new Map<number, { kind: 'clip' | 'cue'; obj: Clip | FakeSet['cues'][number] }>();
  const reg = () => {
    for (const t of set.tracks) for (const c of [...t.slots, ...t.arr]) if (c) byId.set(c.id, { kind: 'clip', obj: c });
    for (const c of set.cues) byId.set(c.id, { kind: 'cue', obj: c });
  };
  const idList = (xs: { id: number }[]) => xs.flatMap((x) => ['id', x.id]);
  class LiveAPI {
    path: string;
    id: string;
    get info() {
      return set.filePath ? 'property file_path str' : 'property tempo float';
    }
    constructor(p: string) {
      this.path = p === 'this_device' ? `"live_set tracks ${deviceTrack} devices 0"` : p === 'live_set view selected_scene' ? `"live_set scenes ${set.scene}"` : `"${p}"`;
      const m = /clip_slots (\d+) clip$/.exec(p);
      const t = /^live_set tracks (\d+)/.exec(p);
      this.id = m && t ? String(set.tracks[+t[1]].slots[+m[1]]?.id ?? 0) : '0';
    }
    private parts() {
      return this.path.replace(/"/g, '');
    }
    get(prop: string): unknown[] {
      reg();
      const p = this.parts();
      if (p === 'live_set') return [({ tempo: set.tempo, signature_numerator: 4, root_note: set.root, scale_name: set.scale, current_song_time: set.time, file_path: set.filePath } as Record<string, unknown>)[prop] ?? idList(set.cues)].flat();
      const id = /^id (\d+)$/.exec(p);
      if (id) {
        const o = byId.get(+id[1])!.obj as Record<string, unknown>;
        return [prop === 'end_time' ? (o as Clip).end : prop === 'start_time' ? (o as Clip).start : o[prop] ?? 0];
      }
      const m = /^live_set tracks (\d+)(?: clip_slots (\d+))?( clip)?$/.exec(p)!;
      const tr = set.tracks[+m[1]];
      if (m[3]) return [(tr.slots[+m[2]] as Record<string, unknown> | null)![prop]];
      if (m[2]) return [tr.slots[+m[2]] ? 1 : 0];
      if (prop === 'name') return [tr.name];
      if (prop === 'has_midi_input') return [tr.midi ? 1 : 0];
      if (prop === 'is_foldable') return [tr.group ? 1 : 0];
      if (prop === 'arrangement_clips') return idList(tr.arr);
      if (prop === 'color') return [(tr as unknown as { color?: number }).color ?? 0];
      return [];
    }
    getcount(prop: string) {
      const p = this.parts();
      if (p === 'live_set') return set.tracks.length;
      if (prop === 'devices') return set.tracks[+/tracks (\d+)/.exec(p)![1]].devices ?? 0;
      return set.tracks[+/tracks (\d+)/.exec(p)![1]].slots.length && prop === 'clip_slots' ? set.tracks[+/tracks (\d+)/.exec(p)![1]].slots.length : 0;
    }
    set(prop: string, v: unknown) {
      const p = this.parts();
      if (p === 'live_set' && prop === 'current_song_time') set.time = Number(v);
      const id = /^id (\d+)$/.exec(p);
      if (id) (byId.get(+id[1])!.obj as Record<string, unknown>)[prop] = v;
      const tr = /^live_set tracks (\d+)$/.exec(p);
      if (tr) (set.tracks[+tr[1]] as unknown as Record<string, unknown>)[prop] = v;
    }
    call(fn: string, ...a: unknown[]) {
      const p = this.parts();
      set.calls.push(`${p}: ${fn} ${a.join(' ')}`.trim());
      if (fn === 'set_or_delete_cue') set.cues.push({ id: nextId++, time: set.time, name: '' });
      const t = /^live_set tracks (\d+)$/.exec(p);
      if (t && fn === 'create_audio_clip') set.tracks[+t[1]].arr.push({ id: nextId++, start: Number(a[1]), end: Number(a[1]) + 32, length: 32, name: String(a[0]) });
      const idm = /^id (\d+)$/.exec(p);
      if (idm && fn === 'get_notes_extended') return [JSON.stringify({ notes: ((byId.get(+idm[1])!.obj as Clip).notes as unknown[]) ?? [] })];
      if (t && fn === 'insert_device' && set.canInsert) set.tracks[+t[1]].devices = (set.tracks[+t[1]].devices ?? 0) + 1;
      if (fn === 'create_audio_track' || fn === 'create_midi_track') set.tracks.push({ name: 'neu', midi: fn === 'create_midi_track', slots: [null], arr: [] });
      if (t && fn === 'duplicate_clip_to_arrangement') {
        const src = byId.get(Number(a[1]))!.obj as Clip;
        set.tracks[+t[1]].arr.push({ id: nextId++, start: Number(a[2]), end: Number(a[2]) + src.length, length: src.length, name: src.name });
      }
    }
  }
  const out: unknown[][] = [];
  const ctx: Record<string, unknown> = {
    LiveAPI,
    outlet: (_n: number, msg: unknown[]) => out.push(msg),
    arrayfromargs: (a: IArguments) => Array.prototype.slice.call(a),
    JSON,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ableton', 'src', 'loopvx-live.js'), 'utf8'), ctx);
  return { ctx: ctx as Record<string, (...a: unknown[]) => void>, out };
}

const clip = (id: number, length: number, name: string, start = 0): Clip => ({ id, start, end: start + length, length, name });

describe('Ableton devices, Live side', () => {
  it('sends the vocal context (tempo, key, song time, the device\'s track) and places the file in the arrangement', () => {
    const set: FakeSet = { tempo: 155, root: 5, scale: 'Minor', time: 37.5, scene: 0, cues: [], tracks: [{ name: 'Kick', midi: false, slots: [null], arr: [] }, { name: 'Vox', midi: false, slots: [null], arr: [] }], calls: [] };
    const { ctx, out } = run(set, 1);
    ctx.vocal();
    expect(out[0][0]).toBe('vocal');
    expect(JSON.parse(String(out[0][1]))).toEqual({ tempo: 155, bpb: 4, key: 'F minor', time: 37.5, track: 'Vox', midi: false });
    ctx.place(36, '/Users/karl/Music/LOOPVX/AI', 'Vocals/LOOPVX Vocal x.mp3');
    expect(set.calls).toContain('live_set tracks 1: create_audio_clip /Users/karl/Music/LOOPVX/AI Vocals/LOOPVX Vocal x.mp3 36');
    expect(set.tracks[1].arr).toHaveLength(1);
    expect(out[1]).toEqual(['status', 'Vocal liegt im Arrangement bei Takt 10.']);
  });

  it('reads the session loops (selected scene first), skips groups, measures where the arrangement ends', () => {
    const set: FakeSet = {
      tempo: 150, root: 0, scale: 'Major', time: 0, scene: 1, cues: [],
      tracks: [
        { name: 'Kick', midi: false, slots: [clip(1, 4, 'Kick A'), clip(2, 8, 'Kick B')], arr: [clip(50, 16, 'old', 24)] },
        { name: 'Drums Group', midi: false, group: true, slots: [null, null], arr: [] },
        { name: 'Lead', midi: true, slots: [clip(3, 16, 'Hook'), null], arr: [] },
        { name: 'Empty', midi: false, slots: [null, null], arr: [] },
      ],
      calls: [],
    };
    const { ctx, out } = run(set, 0);
    ctx.arrange();
    const sent = JSON.parse(String(out[0][1]));
    expect(sent.arrEnd).toBe(40);
    expect(sent.key).toBe('C major');
    expect(sent.tracks).toEqual([
      { index: 0, name: 'Kick', midi: false, clipBeats: 8, clipName: 'Kick B' },
      { index: 2, name: 'Lead', midi: true, clipBeats: 16, clipName: 'Hook' },
      { index: 3, name: 'Empty', midi: false, clipBeats: 0, clipName: '' },
    ]);
    // the layout from the network side: copies, locators (an existing one at the same time is only renamed), song time restored
    set.cues.push({ id: 900, time: 40, name: 'old' });
    set.time = 12;
    ctx.layout(JSON.stringify({ placements: [{ index: 0, at: 40 }, { index: 0, at: 48 }, { index: 2, at: 56 }], cues: [{ at: 40, name: 'Intro' }, { at: 72, name: 'Drop' }] }));
    expect(set.tracks[0].arr.map((c) => c.start)).toEqual([24, 40, 48]);
    expect(set.tracks[2].arr.map((c) => [c.start, c.name])).toEqual([[56, 'Hook']]);
    expect(set.cues.map((c) => [c.time, c.name])).toEqual([[40, 'Intro'], [72, 'Drop']]);
    expect(set.time).toBe(12);
    expect(set.calls[0]).toBe('live_set: begin_undo_step');
    expect(set.calls[set.calls.length - 1]).toBe('live_set: end_undo_step');
    expect(out[out.length - 1]).toEqual(['done', 3, 3]);
  });

  it('captures the arrangement for a template and creates missing tracks before scanning again', () => {
    const set: FakeSet = {
      tempo: 155, root: 5, scale: 'Minor', time: 0, scene: 0, cues: [{ id: 901, time: 0, name: 'Intro' }, { id: 902, time: 32, name: 'Drop' }],
      tracks: [
        { name: 'Kick', midi: false, slots: [clip(1, 4, 'K')], arr: [clip(51, 28, 'K', 0), clip(52, 64, 'K', 32)] },
        { name: 'Group', midi: false, group: true, slots: [null], arr: [] },
      ],
      calls: [],
    };
    const { ctx, out } = run(set, 0);
    ctx.capture();
    const cap = JSON.parse(String(out[0][1]));
    expect(out[0][0]).toBe('capture');
    expect(cap.cues).toEqual([{ time: 0, name: 'Intro' }, { time: 32, name: 'Drop' }]);
    expect(cap.tracks).toEqual([{ name: 'Kick', midi: false, color: 0, clips: [[0, 28], [32, 96]] }]);
    ctx.ensure(JSON.stringify([{ name: 'Lead', midi: true, color: 255 }, { name: 'Vox', midi: false, color: 0 }]));
    expect(set.calls).toEqual(expect.arrayContaining(['live_set: create_midi_track -1', 'live_set: create_audio_track -1']));
    expect(set.tracks.slice(2).map((t) => [t.name, t.midi, (t as unknown as { color?: number }).color])).toEqual([['Lead', true, 255], ['Vox', false, undefined]]);
    const again = out[out.length - 1];
    expect(again[0]).toBe('tplctx');
    expect(JSON.parse(String(again[1])).tracks.map((t: { name: string }) => t.name)).toEqual(['Kick', 'Lead', 'Vox']);
  });

  it('sends the arrangement: name from the set file, locators, audio file paths, MIDI notes of the clip content', () => {
    const set: FakeSet = {
      tempo: 155, root: 5, scale: 'Minor', time: 0, scene: 0, filePath: '/Users/karl/Music/Afterglow Project/Afterglow.als',
      cues: [{ id: 901, time: 0, name: 'Intro' }],
      tracks: [
        { name: 'Kick', midi: false, slots: [null], arr: [{ ...clip(51, 64, 'Kick Loop', 0), file_path: '/Users/karl/Music/RY_KICK_LOOP_155_F.wav', start_marker: 4 }] },
        { name: 'Lead', midi: true, slots: [null], arr: [{ ...clip(52, 16, 'Hook', 32), looping: 1, loop_start: 0, loop_end: 8, notes: [{ pitch: 65, start_time: 0, duration: 1, velocity: 100, mute: 0 }] }] },
        { name: 'Group', midi: false, group: true, slots: [null], arr: [] },
      ],
      calls: [],
    };
    const { ctx, out } = run(set, 0);
    ctx.sendset();
    expect(out[0][0]).toBe('sendset');
    const sent = JSON.parse(String(out[0][1]));
    expect(sent).toMatchObject({ name: 'Afterglow', tempo: 155, key: 'F minor', cues: [{ time: 0, name: 'Intro' }] });
    expect(sent.tracks).toHaveLength(2);
    expect(sent.tracks[0].clips[0]).toMatchObject({ start: 0, end: 64, file: '/Users/karl/Music/RY_KICK_LOOP_155_F.wav', startMarker: 4 });
    expect(sent.tracks[1].clips[0]).toMatchObject({ start: 32, end: 48, looping: true, loopStart: 0, loopEnd: 8 });
    expect(sent.tracks[1].clips[0].notes).toEqual([{ pitch: 65, time: 0, duration: 1, velocity: 100, mute: false }]);
    expect(set.calls).toContain('id 52: get_notes_extended 0 128 0 8');
  });

  it('gives empty MIDI tracks an instrument by their name, and says when Live cannot', () => {
    const tracks = () => [
      { name: 'Drums', midi: true, slots: [null], arr: [] },
      { name: 'Reese Bass', midi: true, slots: [null], arr: [] },
      { name: 'Lead', midi: true, slots: [null], arr: [], devices: 1 },
      { name: 'Vox', midi: false, slots: [null], arr: [] },
    ];
    const set: FakeSet = { tempo: 150, root: 0, scale: 'Minor', time: 0, scene: 0, cues: [], tracks: tracks(), calls: [], canInsert: true };
    const { ctx, out } = run(set, 0);
    ctx.instruments();
    expect(set.calls.filter((c) => c.includes('insert_device'))).toEqual(['live_set tracks 0: insert_device Drum Rack 0', 'live_set tracks 1: insert_device Operator 0']);
    expect(String(out[out.length - 1][1])).toMatch(/^2 von 2 leeren MIDI-Spuren/);
    const old: FakeSet = { tempo: 150, root: 0, scale: 'Minor', time: 0, scene: 0, cues: [], tracks: tracks(), calls: [], canInsert: false };
    const r2 = run(old, 0);
    r2.ctx.instruments();
    expect(String(r2.out[r2.out.length - 1][1])).toMatch(/ab Live 12\.3/);
  });
});
