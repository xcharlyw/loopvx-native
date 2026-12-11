// Profiles, follows (mutual follow = friends), chat rooms and messages, backed by Supabase.
// New messages arrive live through Realtime (postgres_changes, filtered by RLS).
import { useMemo, useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { Message, Profile, Room } from '../types';
import { friendIds, isMissingProfileColumn, profileName, socialErrorMessage } from './sharing';
import { getState as getAppState, setState as setAppState, toast } from './store';
import { PUSH_ENDPOINT } from '../config';
import { getSession, supabase } from './supabase';

export interface SocialState {
  /** Signed-in user id; null when signed out or Supabase is missing. */
  me: string | null;
  ready: boolean;
  profile: Profile | null;
  profiles: Map<string, Profile>;
  following: string[];
  followers: string[];
  rooms: Room[];
  unread: Record<string, number>;
  messages: Record<string, Message[]>;
  activeRoomId: string | null;
  /** Someone started a video call in one of my rooms (shown as a banner until joined, dismissed or 60 s old). */
  incomingCall: { roomId: string; userId: string; at: number } | null;
  /** The last profile load failed (offline, Supabase down): the panel must not offer to create a profile then. */
  loadError: string | null;
}

let state: SocialState = {
  me: null,
  ready: false,
  profile: null,
  profiles: new Map(),
  following: [],
  followers: [],
  rooms: [],
  unread: {},
  messages: {},
  activeRoomId: null,
  incomingCall: null,
  loadError: null,
};
const listeners = new Set<() => void>();

function set(patch: Partial<SocialState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/** Patch the state directly (tests; the app changes it through the functions below). */
export function patchSocial(patch: Partial<SocialState>) {
  set(patch);
}

export function getSocial(): SocialState {
  return state;
}

export function useSocial<T>(selector: (s: SocialState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selector(state),
    // Server snapshot: the web build is pre-rendered in Node, where React needs
    // it (without it the whole page bailed out to client rendering, error #419).
    () => selector(state),
  );
}

export function friends(s: SocialState = state): string[] {
  return friendIds(s.following, s.followers);
}

/**
 * Friend ids for a component. Never `useSocial((st) => friends(st))`: that selector returns a new array on every
 * call, which useSyncExternalStore treats as a change and re-renders forever (React error #185).
 */
export function useFriends(): string[] {
  const following = useSocial((st) => st.following);
  const followers = useSocial((st) => st.followers);
  return useMemo(() => friendIds(following, followers), [following, followers]);
}

const client = supabase;

function me(): string {
  if (!state.me) throw new Error('Bitte zuerst anmelden');
  return state.me;
}

function fail(error: { message: string }): never {
  throw new Error(socialErrorMessage(error?.message));
}

// ---------------- profiles ----------------

interface ProfileRow {
  user_id: string;
  handle: string;
  display_name: string;
  avatar_url?: string | null;
  genre?: string | null;
  bio?: string | null;
}

const FULL_COLUMNS = 'user_id, handle, display_name, avatar_url, genre, bio';
const BASIC_COLUMNS = 'user_id, handle, display_name, avatar_url';
/** Falls to false once the database says genre / bio do not exist (migration not run): profiles still load without them. */
let hasGenreBio = true;
const profileColumns = () => (hasGenreBio ? FULL_COLUMNS : BASIC_COLUMNS);

/** Run a profiles query; when it fails only because genre / bio are missing, retry once without them. */
async function withProfileColumns<T extends { error: { message: string } | null }>(run: (columns: string) => PromiseLike<T>): Promise<T> {
  const first = await run(profileColumns());
  if (hasGenreBio && first.error && isMissingProfileColumn(first.error.message)) {
    hasGenreBio = false;
    return run(profileColumns());
  }
  return first;
}

const toProfile = (r: ProfileRow): Profile => ({
  userId: r.user_id,
  handle: r.handle,
  displayName: r.display_name,
  avatarUrl: r.avatar_url ?? undefined,
  genre: r.genre || undefined,
  bio: r.bio || undefined,
});

function cacheProfiles(list: Profile[]) {
  if (!list.length) return;
  const profiles = new Map(state.profiles);
  for (const p of list) profiles.set(p.userId, p);
  set({ profiles });
}

/** Fetch profiles that are not cached yet. */
export async function loadProfiles(ids: string[]): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => !state.profiles.has(id));
  if (!missing.length) return;
  const { data, error } = await withProfileColumns((c) => client().from('profiles').select(c).in('user_id', missing));
  if (error) fail(error);
  cacheProfiles(((data ?? []) as unknown as ProfileRow[]).map(toProfile));
}

export function nameOf(id: string): string {
  return id === state.me ? 'Du' : profileName(state.profiles.get(id));
}

export async function saveProfile(handle: string, displayName: string, genre = '', bio = ''): Promise<void> {
  const { data, error } = await withProfileColumns((c) =>
    client()
      .from('profiles')
      .upsert({
        user_id: me(),
        handle,
        display_name: displayName.trim(),
        ...(hasGenreBio ? { genre: genre.trim().slice(0, 40) || null, bio: bio.trim().slice(0, 200) || null } : {}),
      })
      .select(c)
      .single(),
  );
  if (error) fail(error);
  const profile = toProfile(data as unknown as ProfileRow);
  cacheProfiles([profile]);
  set({ profile });
}

export async function searchProfiles(query: string): Promise<Profile[]> {
  const q = query.trim().replace(/^@/, '').replace(/[%_,()]/g, ' ').trim();
  if (q.length < 2) return [];
  const { data, error } = await withProfileColumns((c) =>
    client().from('profiles').select(c).or(`handle.ilike.${q}%,display_name.ilike.%${q}%`).neq('user_id', me()).limit(20),
  );
  if (error) fail(error);
  const list = ((data ?? []) as unknown as ProfileRow[]).map(toProfile);
  cacheProfiles(list);
  return list;
}

// ---------------- follows ----------------

async function loadFollows() {
  const id = me();
  const { data, error } = await client().from('follows').select('follower_id, followee_id');
  if (error) fail(error);
  const rows = (data ?? []) as { follower_id: string; followee_id: string }[];
  const following = rows.filter((r) => r.follower_id === id).map((r) => r.followee_id);
  const followers = rows.filter((r) => r.followee_id === id).map((r) => r.follower_id);
  set({ following, followers });
  await loadProfiles([...following, ...followers]);
}

export async function follow(userId: string): Promise<void> {
  const { error } = await client().from('follows').insert({ follower_id: me(), followee_id: userId });
  if (error && !error.message.includes('duplicate')) fail(error);
  set({ following: [...new Set([...state.following, userId])] });
}

export async function unfollow(userId: string): Promise<void> {
  const { error } = await client().from('follows').delete().eq('follower_id', me()).eq('followee_id', userId);
  if (error) fail(error);
  set({ following: state.following.filter((id) => id !== userId) });
}

// ---------------- rooms ----------------

interface RoomRow {
  id: string;
  kind: 'dm' | 'collab';
  name: string | null;
  created_at: string;
  room_members: { user_id: string }[];
}

export async function loadRooms(): Promise<void> {
  const [rooms, activity] = await Promise.all([
    client().from('rooms').select('id, kind, name, created_at, room_members(user_id)'),
    client().rpc('room_activity'),
  ]);
  if (rooms.error) fail(rooms.error);
  if (activity.error) fail(activity.error);
  const act = new Map(((activity.data ?? []) as { room_id: string; unread: number; last_at: string | null }[]).map((a) => [a.room_id, a]));
  const list: Room[] = ((rooms.data ?? []) as RoomRow[]).map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    memberIds: r.room_members.map((m) => m.user_id),
    createdAt: Date.parse(r.created_at),
    lastMessageAt: act.get(r.id)?.last_at ? Date.parse(act.get(r.id)!.last_at!) : undefined,
  }));
  const unread: Record<string, number> = {};
  for (const [id, a] of act) if (Number(a.unread) > 0 && id !== state.activeRoomId) unread[id] = Number(a.unread);
  set({ rooms: list, unread });
  await loadProfiles(list.flatMap((r) => r.memberIds));
}

interface MessageRow {
  id: number;
  room_id: string;
  user_id: string;
  body: string;
  sample_id: string | null;
  kind?: 'text' | 'call';
  created_at: string;
}

const MESSAGE_COLUMNS = 'id, room_id, user_id, body, sample_id, kind, created_at';

const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  roomId: r.room_id,
  userId: r.user_id,
  body: r.body,
  sampleId: r.sample_id,
  kind: r.kind ?? 'text',
  createdAt: Date.parse(r.created_at),
});

function addMessage(m: Message) {
  const list = state.messages[m.roomId];
  const rooms = state.rooms.map((r) => (r.id === m.roomId ? { ...r, lastMessageAt: Math.max(r.lastMessageAt ?? 0, m.createdAt) } : r));
  if (!list) {
    set({ rooms });
    return;
  }
  if (list.some((x) => x.id === m.id)) return;
  set({ rooms, messages: { ...state.messages, [m.roomId]: [...list, m].slice(-200) } });
}

export async function openRoom(roomId: string | null): Promise<void> {
  const { [roomId ?? '']: _, ...unread } = state.unread;
  set({ activeRoomId: roomId, unread });
  if (!roomId) return;
  const { data, error } = await client()
    .from('messages')
    .select(MESSAGE_COLUMNS)
    .eq('room_id', roomId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) fail(error);
  const list = ((data ?? []) as MessageRow[]).map(toMessage).reverse();
  set({ messages: { ...state.messages, [roomId]: list } });
  void client().rpc('mark_room_read', { p_room: roomId });
}

export async function sendMessage(roomId: string, body: string, sampleId: string | null = null, kind: Message['kind'] = 'text'): Promise<void> {
  const text = body.trim().slice(0, 2000);
  if (!text && !sampleId) return;
  const { data, error } = await client()
    .from('messages')
    .insert({ room_id: roomId, user_id: me(), body: text, sample_id: sampleId, kind })
    .select(MESSAGE_COLUMNS)
    .single();
  if (error) fail(error);
  const m = toMessage(data as MessageRow);
  addMessage(m);
  void notifyRoom(m.id);
}

/**
 * Ask api/push.ts to send the push notifications for a message I just wrote. Best effort: the message is
 * already in the room; a server without push keys (503) or a member without notifications simply gets none.
 */
async function notifyRoom(messageId: number): Promise<void> {
  try {
    const session = await getSession();
    if (!session) return;
    await fetch(PUSH_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ messageId }),
    });
  } catch (e) {
    console.warn('Benachrichtigung nicht gesendet', e);
  }
}

/** Tell the room that I started a video call (they get a "Beitreten" banner and a push). */
export async function announceCall(roomId: string): Promise<void> {
  await sendMessage(roomId, 'Video-Call gestartet', null, 'call');
}

export function dismissIncomingCall() {
  set({ incomingCall: null });
}

/** Open (or create) the direct chat with a friend. */
export async function openDm(friendId: string): Promise<string> {
  const { data, error } = await client().rpc('open_dm', { p_other: friendId });
  if (error) fail(error);
  await loadRooms();
  await openRoom(data as string);
  return data as string;
}

export async function createCollab(name: string, memberIds: string[]): Promise<string> {
  const { data, error } = await client().rpc('create_collab', { p_name: name.trim() || 'Collab', p_members: memberIds });
  if (error) fail(error);
  await loadRooms();
  await openRoom(data as string);
  return data as string;
}

export async function addCollabMember(roomId: string, userId: string): Promise<void> {
  const { error } = await client().rpc('add_collab_member', { p_room: roomId, p_user: userId });
  if (error) fail(error);
  await loadRooms();
}

export async function leaveCollab(roomId: string): Promise<void> {
  const { error } = await client().rpc('leave_collab', { p_room: roomId });
  if (error) fail(error);
  set({ activeRoomId: null });
  await loadRooms();
}

// ---------------- session ----------------

let channel: RealtimeChannel | null = null;

function onIncoming(m: Message) {
  const known = state.rooms.some((r) => r.id === m.roomId);
  addMessage(m);
  if (m.userId === state.me) return;
  if (m.kind === 'call') {
    set({ incomingCall: { roomId: m.roomId, userId: m.userId, at: Date.now() } });
    const callAt = m.createdAt;
    setTimeout(() => {
      if (state.incomingCall?.roomId === m.roomId && Date.now() - callAt >= 59_000) dismissIncomingCall();
    }, 60_000);
    void loadProfiles([m.userId]);
  }
  const app = getAppState();
  const visible = state.activeRoomId === m.roomId && app.panel === 'community' && app.communityTab === 'chats';
  if (visible) {
    void client().rpc('mark_room_read', { p_room: m.roomId });
    return;
  }
  set({ unread: { ...state.unread, [m.roomId]: (state.unread[m.roomId] ?? 0) + 1 } });
  if (!known) void loadRooms().catch(() => undefined);
  if (m.kind !== 'call') void loadProfiles([m.userId]).then(() => toast(`💬 ${nameOf(m.userId)}: ${m.body.slice(0, 60) || 'hat ein Sample geschickt'}`));
}

/** Load the signed-in user's social data and start listening for messages. Safe to call repeatedly. */
export async function initSocial(): Promise<void> {
  const session = await getSession();
  if (!session) {
    set({ me: null, ready: true, profile: null, rooms: [], unread: {}, following: [], followers: [], loadError: null });
    return;
  }
  const id = session.user.id;
  set({ me: id });
  try {
    const { data, error } = await withProfileColumns((c) => client().from('profiles').select(c).eq('user_id', id).maybeSingle());
    if (error) {
      set({ loadError: socialErrorMessage(error.message) });
      fail(error);
    }
    const profile = data ? toProfile(data as unknown as ProfileRow) : null;
    if (profile) cacheProfiles([profile]);
    set({ profile, loadError: null });
    if (profile) await Promise.all([loadFollows(), loadRooms()]);
  } finally {
    set({ ready: true });
  }
  if (!channel) {
    channel = client()
      .channel('loopvx-messages')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => onIncoming(toMessage(payload.new as MessageRow)))
      .subscribe();
  }
}

export function totalUnread(s: SocialState = state): number {
  return Object.values(s.unread).reduce((a, b) => a + b, 0);
}

export function openChatWith(roomId: string) {
  setAppState({ panel: 'community', communityTab: 'chats' });
  void openRoom(roomId);
}

let watching = false;

/** Reload on sign-in / sign-out (and drop the message listener and cached data of the previous account). */
export function watchSocialAuth(onSignedOut: () => void) {
  if (watching) return;
  watching = true;
  client().auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      if (channel) void client().removeChannel(channel);
      channel = null;
      set({ me: null, profile: null, profiles: new Map(), following: [], followers: [], rooms: [], unread: {}, messages: {}, activeRoomId: null, incomingCall: null });
      onSignedOut();
    } else if (event === 'SIGNED_IN' && state.me === null) {
      void initSocial().catch(() => undefined);
    }
  });
}

/** Upload a new profile picture (already a small JPEG/PNG/WebP, see avatarImage) and point the profile at it. */
export async function setAvatar(image: { data: Blob | ArrayBuffer; type: string }): Promise<void> {
  const id = me();
  const path = `${id}/avatar.${image.type === 'image/png' ? 'png' : image.type === 'image/webp' ? 'webp' : 'jpg'}`;
  const up = await client().storage.from('avatars').upload(path, image.data, { upsert: true, contentType: image.type });
  if (up.error) fail(up.error);
  const url = `${client().storage.from('avatars').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
  const { data, error } = await withProfileColumns((c) => client().from('profiles').update({ avatar_url: url }).eq('user_id', id).select(c).single());
  if (error) fail(error);
  const profile = toProfile(data as unknown as ProfileRow);
  cacheProfiles([profile]);
  set({ profile });
}

export async function removeAvatar(): Promise<void> {
  const id = me();
  const { data, error } = await withProfileColumns((c) => client().from('profiles').update({ avatar_url: null }).eq('user_id', id).select(c).single());
  if (error) fail(error);
  const profile = toProfile(data as unknown as ProfileRow);
  cacheProfiles([profile]);
  set({ profile });
}
