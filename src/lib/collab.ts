// Live collaboration: one person shares the open project in a chat room, everyone in the room who joins edits the same project at the
// same time. Changes travel over a Supabase Realtime channel of the room (only its members know its id) as patches of whole tracks and
// project settings (collabMath.ts: last writer wins per piece, the same result on every device). Samples the project plays are
// uploaded once as private community samples attached to the room's chat, so every member may download them. Everybody sees the
// others' pointers in their own colour, and clips someone else changed flash in that person's colour.
import { useSyncExternalStore } from 'react';
import type { Project, Sample } from '../types';
import { arrangementSampleIds, uid } from './project';
import { storeSampleAudio } from './samples';
import { fileExtension } from './sharing';
import { shareSample } from './community';
import { getSocial, nameOf } from './social';
import { applyRemoteProject, flushSave, getState, openProject, setSamples, subscribeStore, toast } from './store';
import { supabase } from './supabase';
import {
  ChunkCollector,
  applyPatch,
  colorFor,
  makePatch,
  splitText,
  type Chunk,
  type CollabCursor,
  type CollabPatch,
  type Revs,
} from './collabMath';

export interface CollabMember {
  id: string;
  name: string;
  color: string;
  host: boolean;
}

export interface CollabState {
  status: 'idle' | 'starting' | 'live';
  room: string;
  host: boolean;
  projectId: string | null;
  projectName: string;
  members: CollabMember[];
  cursors: Record<string, CollabCursor & { color: string; name: string }>;
  /** Clip id -> the colour of whoever changed it last, while it flashes. */
  flashes: Record<string, string>;
  /** What is going on right now ("Lade 3 Samples …"), shown in the room. */
  note: string | null;
}

const IDLE: CollabState = { status: 'idle', room: '', host: false, projectId: null, projectName: '', members: [], cursors: {}, flashes: {}, note: null };
let state: CollabState = IDLE;
const listeners = new Set<() => void>();

function setCollab(patch: Partial<CollabState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const getCollab = () => state;

export function useCollab<T>(select: (s: CollabState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => select(state),
    () => select(state),
  );
}

/** A sample the shared project plays: its library id, the community copy everyone may download, and its metadata. */
interface SampleEntry {
  id: string;
  cid: string;
  meta: Sample;
}

type Envelope =
  | { type: 'snapshot'; project: Project; revs: Revs; samples: SampleEntry[]; from: string }
  | { type: 'patch'; patch: CollabPatch; samples: SampleEntry[]; from: string };

type Channel = ReturnType<ReturnType<typeof supabase>['channel']>;

let channel: Channel | null = null;
let revs: Revs = {};
/** The project as it was last sent or received: the next local change is the difference to it. */
let last: Project | null = null;
let applying = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let sending: Promise<void> = Promise.resolve();
let unsubscribe: (() => void) | null = null;
const collector = new ChunkCollector();
/** Samples that are already available to the room (uploaded here or received). */
const known = new Map<string, SampleEntry>();
const importing = new Map<string, Promise<void>>();

const me = () => getSocial().me;
const myName = () => getSocial().profile?.displayName || 'Ich';

function send(env: Envelope) {
  const ch = channel;
  if (!ch) return;
  for (const chunk of splitText(uid(), JSON.stringify(env))) void ch.send({ type: 'broadcast', event: 'chunk', payload: chunk });
}

/** Every sample a project plays (clips, instruments, session slots). */
function projectSampleIds(project: Project, tracks = project.tracks): Set<string> {
  const ids = arrangementSampleIds({ ...project, tracks });
  for (const t of tracks) for (const s of t.slots ?? []) if (s?.sampleId) ids.add(s.sampleId);
  return ids;
}

/** Make samples downloadable for the room: upload each one once (private, attached to the room's chat). */
async function publish(ids: Iterable<string>): Promise<SampleEntry[]> {
  const out: SampleEntry[] = [];
  const library = new Map(getState().samples.map((s) => [s.id, s]));
  for (const id of ids) {
    const have = known.get(id);
    if (have) {
      out.push(have);
      continue;
    }
    const sample = library.get(id);
    if (!sample) continue;
    try {
      setCollab({ note: `Teile „${sample.name}“ …` });
      const shared = await shareSample(sample, 'private');
      // The chat message makes the private sample visible to the room's members (the database's rule for private samples).
      await supabase().from('messages').insert({ room_id: state.room, user_id: me(), body: `🎛 Sample im gemeinsamen Projekt: ${sample.name}`, sample_id: shared.id, kind: 'text' });
      const { uri: _uri, driveId: _drive, ...meta } = sample;
      const entry: SampleEntry = { id, cid: shared.id, meta: meta as Sample };
      known.set(id, entry);
      out.push(entry);
    } catch (e) {
      toast(`„${sample.name}“ konnte nicht geteilt werden: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  }
  setCollab({ note: null });
  return out;
}

/** Download the samples someone else brought in, under the same ids as in the shared project. */
async function receive(entries: SampleEntry[], fromName: string): Promise<void> {
  const have = new Set(getState().samples.map((s) => s.id));
  const todo = entries.filter((e) => !have.has(e.id));
  for (const e of entries) known.set(e.id, e);
  if (!todo.length) return;
  await Promise.all(
    todo.map((e) => {
      const running = importing.get(e.id);
      if (running) return running;
      const job = (async () => {
        const { data: row } = await supabase().from('community_samples').select('storage_path').eq('id', e.cid).single();
        const path = (row as { storage_path?: string } | null)?.storage_path;
        if (!path) throw new Error('nicht gefunden');
        const { data, error } = await supabase().storage.from('community').download(path);
        if (error || !data) throw new Error(error?.message ?? 'Download fehlgeschlagen');
        const sample = await storeSampleAudio({ ...e.meta, id: e.id, folder: `Geteilt/${fromName}`, updatedAt: Date.now() }, await data.arrayBuffer(), fileExtension(path) || 'wav');
        setSamples([...getState().samples.filter((x) => x.id !== sample.id), sample]);
      })()
        .catch((err) => toast(`Sample „${e.meta.name}“ fehlt: ${err instanceof Error ? err.message : String(err)}`, 'error'))
        .finally(() => importing.delete(e.id));
      importing.set(e.id, job);
      return job;
    }),
  );
}

/** Send what changed in the shared project since the last message (own edits only). */
function flushNow() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  const current = getState().project;
  const self = me();
  if (!channel || !last || !self || state.status !== 'live' || current.id !== state.projectId) return;
  const { patch, revs: nextRevs } = makePatch(last, current, self, revs);
  last = current;
  if (!patch) return;
  revs = nextRevs;
  const ids = projectSampleIds(current, patch.tracks?.map((t) => t.track) ?? []);
  sending = sending.then(async () => {
    const samples = await publish(ids);
    send({ type: 'patch', patch, samples, from: self });
  });
}

function onStoreChange() {
  if (applying || state.status !== 'live') return;
  const current = getState().project;
  if (current === last || current.id !== state.projectId) return;
  if (!flushTimer) flushTimer = setTimeout(flushNow, 120);
}

function flash(clips: string[], color: string) {
  if (!clips.length) return;
  setCollab({ flashes: { ...state.flashes, ...Object.fromEntries(clips.map((c) => [c, color])) } });
  setTimeout(() => {
    const next = { ...state.flashes };
    for (const c of clips) if (next[c] === color) delete next[c];
    setCollab({ flashes: next });
  }, 1800);
}

async function onEnvelope(env: Envelope) {
  const self = me();
  if (!self || env.from === self) return;
  if (env.type === 'snapshot') {
    // Only a guest who is still waiting takes a whole project: once live, patches keep it up to date.
    if (state.host || state.status === 'live') return;
    setCollab({ note: 'Lade die Samples des Projekts …' });
    await receive(env.samples, nameOf(env.from));
    revs = env.revs;
    last = env.project;
    await flushSave(); // my own project is saved before the shared one opens
    applying = true;
    await openProject(env.project);
    applying = false;
    setCollab({ status: 'live', projectId: env.project.id, projectName: env.project.name, note: null });
    toast(`Gemeinsames Projekt „${env.project.name}“ ist offen`);
    return;
  }
  if (state.status !== 'live') return;
  flushNow(); // my own change that is still waiting goes out first, so it is part of `last`
  await receive(env.samples, nameOf(env.from));
  const current = getState().project;
  if (current.id !== state.projectId) return;
  const res = applyPatch(current, env.patch, revs);
  revs = res.revs;
  if (res.project === current) return;
  applying = true;
  applyRemoteProject(res.project);
  last = res.project;
  applying = false;
  flash(res.clips, colorFor(env.from));
}

function updateMembers(ch: Channel) {
  const presence = ch.presenceState<{ name?: string; host?: boolean }>();
  const members = Object.entries(presence).map(([id, metas]) => ({
    id,
    name: String(metas[0]?.name ?? 'Gast').slice(0, 24),
    color: colorFor(id),
    host: !!metas[0]?.host,
  }));
  // Pointers of people who left disappear.
  const cursors = Object.fromEntries(Object.entries(state.cursors).filter(([id]) => members.some((m) => m.id === id)));
  setCollab({ members, cursors });
}

async function open(room: string, host: boolean): Promise<Channel> {
  const self = me();
  if (!self) throw new Error('Bitte zuerst anmelden');
  const ch = supabase().channel(`loopvx-collab-${room}`, { config: { broadcast: { self: false }, presence: { key: self } } });
  ch.on('broadcast', { event: 'chunk' }, ({ payload }) => {
    const text = collector.add(payload as Chunk);
    if (!text) return;
    try {
      void onEnvelope(JSON.parse(text) as Envelope).catch((e) => console.warn('Collab-Nachricht fehlgeschlagen', e));
    } catch {
      /* a broken message: ignore */
    }
  })
    .on('broadcast', { event: 'hello' }, () => {
      // A guest asks for the project: the host sends it.
      if (!state.host || state.status !== 'live') return;
      void sendSnapshot();
    })
    .on('broadcast', { event: 'cursor' }, ({ payload }) => {
      const c = payload as CollabCursor;
      if (!c || c.from === self) return;
      const member = state.members.find((m) => m.id === c.from);
      setCollab({ cursors: { ...state.cursors, [c.from]: { ...c, color: colorFor(c.from), name: member?.name ?? nameOf(c.from) } } });
    })
    .on('presence', { event: 'sync' }, () => updateMembers(ch));
  await new Promise<void>((resolve, reject) => {
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') void ch.track({ name: myName(), host }).then(() => resolve());
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(new Error('Verbindung zum Server fehlgeschlagen'));
    });
  });
  return ch;
}

async function sendSnapshot() {
  const project = getState().project;
  const self = me();
  if (!self || project.id !== state.projectId) return;
  flushNow();
  await sending;
  const samples = await publish(projectSampleIds(project));
  send({ type: 'snapshot', project, revs, samples, from: self });
}

/** Share the open project in a room: the others can join and edit it with you. */
export async function startCollab(room: string): Promise<void> {
  if (state.status !== 'idle') return;
  const project = getState().project;
  setCollab({ ...IDLE, status: 'starting', room, host: true, projectId: project.id, projectName: project.name, note: 'Teile die Samples des Projekts …' });
  try {
    known.clear();
    revs = {};
    last = project;
    channel = await open(room, true);
    setCollab({ status: 'live' });
    unsubscribe = subscribeStore(onStoreChange);
    await sendSnapshot();
    setCollab({ note: null });
  } catch (e) {
    await stopCollab();
    toast(`Teilen fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
}

/** Join the project someone shares in the room: it opens here and stays in sync while you are in the session. */
export async function joinCollab(room: string): Promise<void> {
  if (state.status !== 'idle') return;
  setCollab({ ...IDLE, status: 'starting', room, host: false, note: 'Warte auf das Projekt …' });
  try {
    known.clear();
    revs = {};
    last = null;
    channel = await open(room, false);
    unsubscribe = subscribeStore(onStoreChange);
    const ask = () => void channel?.send({ type: 'broadcast', event: 'hello', payload: { from: me() } });
    ask();
    // Ask again while nothing came (the host may have joined a moment later).
    for (const ms of [3000, 8000, 15000]) setTimeout(() => state.status === 'starting' && state.room === room && ask(), ms);
  } catch (e) {
    await stopCollab();
    toast(`Beitreten fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
}

export async function stopCollab(): Promise<void> {
  flushNow();
  unsubscribe?.();
  unsubscribe = null;
  const ch = channel;
  channel = null;
  last = null;
  setCollab(IDLE);
  if (ch) await supabase().removeChannel(ch);
}

let lastCursor = 0;
/** Tell the others where I point in the arrangement (at most ~20 times a second). */
export function sendCursor(bar: number, trackId: string | null, y: number) {
  const self = me();
  if (!channel || state.status !== 'live' || !self || getState().project.id !== state.projectId) return;
  const now = Date.now();
  if (now - lastCursor < 50) return;
  lastCursor = now;
  const c: CollabCursor = { from: self, bar, trackId, y, at: now };
  void channel.send({ type: 'broadcast', event: 'cursor', payload: c });
}
