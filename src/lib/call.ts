// Video calls inside a chat room: WebRTC mesh (video/audio peer to peer), signaling over Supabase Realtime.
// Media never touches the server; only offers/answers/ICE candidates do. Text lives in the room's messages (social.ts).
// The channel name contains the room's uuid, which only its members can read.
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { TURN } from '../config';
import { isRoomFull, isSignal, shouldInitiate, type Peer, type Signal } from './callMath';
import { supabase } from './supabase';
import { loadWebrtc } from './webrtcGlobals';

/** Calls use the browser's WebRTC on the web and react-native-webrtc in the iPhone app (loaded when a call starts, `loadWebrtc`). */
export const callsSupported = (): boolean =>
  Platform.OS === 'ios' || (Platform.OS === 'web' && typeof RTCPeerConnection !== 'undefined' && !!globalThis.navigator?.mediaDevices?.getUserMedia);

export interface SignalingHandlers {
  onPeers(peers: Peer[]): void;
  onSignal(signal: Signal): void;
}

/** Transport for signaling. Supabase Realtime in the app, anything else in tests. */
export interface Signaling {
  join(self: Peer, handlers: SignalingHandlers): Promise<void>;
  sendSignal(signal: Signal): void;
  leave(): Promise<void> | void;
}

export function supabaseSignaling(room: string): Signaling {
  let channel: ReturnType<ReturnType<typeof supabase>['channel']> | null = null;
  return {
    join(self, h) {
      const ch = supabase().channel(`loopvx-call-${room}`, { config: { broadcast: { self: false }, presence: { key: self.id } } });
      channel = ch;
      ch.on('broadcast', { event: 'signal' }, ({ payload }) => {
        if (isSignal(payload)) h.onSignal(payload);
      }).on('presence', { event: 'sync' }, () => {
          const state = ch.presenceState<{ name?: string }>();
          h.onPeers(Object.entries(state).map(([id, metas]) => ({ id, name: String(metas[0]?.name ?? 'Gast').slice(0, 24) })));
        });
      return new Promise<void>((resolve, reject) => {
        ch.subscribe((status) => {
          if (status === 'SUBSCRIBED') void ch.track({ name: self.name }).then(() => resolve());
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(new Error('Verbindung zum Chat-Server fehlgeschlagen'));
        });
      });
    },
    sendSignal(signal) {
      void channel?.send({ type: 'broadcast', event: 'signal', payload: signal });
    },
    async leave() {
      if (channel) await supabase().removeChannel(channel);
      channel = null;
    },
  };
}

// ---------------- state ----------------

export interface RemotePeer extends Peer {
  stream: MediaStream | null;
  state: RTCPeerConnectionState | 'new';
}

export interface ChatState {
  status: 'idle' | 'joining' | 'live';
  room: string;
  error: string | null;
  local: MediaStream | null;
  camOn: boolean;
  micOn: boolean;
  peers: RemotePeer[];
}

const IDLE: ChatState = { status: 'idle', room: '', error: null, local: null, camOn: false, micOn: false, peers: [] };
let state: ChatState = IDLE;
const listeners = new Set<() => void>();

function setChat(patch: Partial<ChatState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getChat(): ChatState {
  return state;
}

export function useChat<T>(selector: (s: ChatState) => T): T {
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

// ---------------- session ----------------

interface Connection {
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
}

let signaling: Signaling | null = null;
let self: Peer | null = null;
const connections = new Map<string, Connection>();
/**
 * Remote streams by peer id, kept apart from the peer list: an offer (and with it the other side's camera) can arrive before the
 * presence sync lists that peer, and a stream set only on the list was then lost ("kein Stream" on the iPhone while the PC saw it).
 */
const remoteStreams = new Map<string, MediaStream>();

function iceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (TURN) servers.push(TURN);
  return servers;
}

function updatePeer(id: string, patch: Partial<RemotePeer>) {
  setChat({ peers: state.peers.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
}

function closeConnection(id: string) {
  const conn = connections.get(id);
  if (!conn) return;
  conn.pc.onicecandidate = null;
  conn.pc.ontrack = null;
  conn.pc.onconnectionstatechange = null;
  conn.pc.close();
  connections.delete(id);
  remoteStreams.delete(id);
}

function ensureConnection(remoteId: string): Connection {
  const existing = connections.get(remoteId);
  if (existing) return existing;
  const pc = new RTCPeerConnection({ iceServers: iceServers() });
  const conn: Connection = { pc, pendingIce: [] };
  connections.set(remoteId, conn);

  const local = state.local;
  for (const kind of ['video', 'audio'] as const) {
    const track = local?.getTracks().find((t) => t.kind === kind);
    if (track && local) pc.addTrack(track, local);
    else pc.addTransceiver(kind, { direction: 'recvonly' }); // still receive from the others
  }

  pc.onicecandidate = (e) => {
    if (e.candidate && self) signaling?.sendSignal({ from: self.id, to: remoteId, kind: 'ice', data: e.candidate.toJSON() });
  };
  pc.ontrack = (e) => {
    let stream: MediaStream | undefined = e.streams?.[0];
    if (!stream) {
      // A track without a stream: collect it into one stream per peer.
      stream = remoteStreams.get(remoteId) ?? new MediaStream();
      stream.addTrack(e.track);
    }
    remoteStreams.set(remoteId, stream);
    updatePeer(remoteId, { stream });
  };
  pc.onconnectionstatechange = () => updatePeer(remoteId, { state: pc.connectionState });
  return conn;
}

async function sendOffer(remoteId: string) {
  const { pc } = ensureConnection(remoteId);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  if (self) signaling?.sendSignal({ from: self.id, to: remoteId, kind: 'offer', data: pc.localDescription?.toJSON() });
}

async function flushIce(conn: Connection) {
  for (const c of conn.pendingIce.splice(0)) await conn.pc.addIceCandidate(c).catch(() => undefined);
}

async function handleSignal(sig: Signal) {
  if (!self || sig.to !== self.id) return;
  try {
    if (sig.kind === 'offer') {
      const conn = ensureConnection(sig.from);
      await conn.pc.setRemoteDescription(sig.data as RTCSessionDescriptionInit);
      await flushIce(conn);
      const answer = await conn.pc.createAnswer();
      await conn.pc.setLocalDescription(answer);
      signaling?.sendSignal({ from: self.id, to: sig.from, kind: 'answer', data: conn.pc.localDescription?.toJSON() });
    } else if (sig.kind === 'answer') {
      const conn = connections.get(sig.from);
      if (!conn || conn.pc.signalingState !== 'have-local-offer') return;
      await conn.pc.setRemoteDescription(sig.data as RTCSessionDescriptionInit);
      await flushIce(conn);
    } else {
      const conn = ensureConnection(sig.from);
      if (conn.pc.remoteDescription) await conn.pc.addIceCandidate(sig.data as RTCIceCandidateInit).catch(() => undefined);
      else conn.pendingIce.push(sig.data as RTCIceCandidateInit);
    }
  } catch (e) {
    console.warn('Chat-Signal fehlgeschlagen', e);
  }
}

function handlePeers(present: Peer[]) {
  if (!self) return;
  const others = present.filter((p) => p.id !== self!.id);
  const known = new Map(state.peers.map((p) => [p.id, p]));
  setChat({
    peers: others.map((p) => ({ ...p, stream: remoteStreams.get(p.id) ?? known.get(p.id)?.stream ?? null, state: connections.get(p.id)?.pc.connectionState ?? known.get(p.id)?.state ?? 'new' })),
  });
  for (const id of [...connections.keys()]) {
    if (!others.some((p) => p.id === id)) closeConnection(id);
  }
  for (const p of others) {
    if (!connections.has(p.id) && shouldInitiate(self.id, p.id)) void sendOffer(p.id).catch((e) => console.warn('Offer fehlgeschlagen', e));
  }
}

async function openMedia(wantVideo: boolean, wantAudio: boolean): Promise<{ stream: MediaStream | null; note?: string }> {
  if (!wantVideo && !wantAudio) return { stream: null };
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, note: Platform.OS === 'web' ? 'Kamera wird von diesem Browser nicht unterstützt (HTTPS nötig)' : 'Kamera nicht verfügbar' };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      // react-native-webrtc takes plain numbers, not the browser's { ideal } objects.
      video: wantVideo ? (Platform.OS === 'web' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } : { facingMode: 'user', width: 640, height: 480, frameRate: 24 }) : false,
      audio: wantAudio ? { echoCancellation: true, noiseSuppression: true } : false,
    });
    return { stream };
  } catch {
    return { stream: null, note: 'Kamera/Mikrofon nicht freigegeben, du bist als Zuschauer dabei' };
  }
}

export interface JoinOptions {
  /** Chat room id; everyone in the room can join the call. */
  room: string;
  self: Peer;
  video: boolean;
  audio: boolean;
  /** Override the transport (tests). */
  signaling?: Signaling;
}

export async function joinChat(opts: JoinOptions): Promise<void> {
  if (state.status !== 'idle') return;
  if (!opts.signaling && !callsSupported()) {
    setChat({ error: 'Video-Calls gehen bisher nur in der Web-App (Browser)' });
    return;
  }
  if (!opts.signaling) {
    try {
      loadWebrtc();
    } catch (e) {
      setChat({ error: `Video-Call nicht verfügbar: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
  }
  setChat({ ...IDLE, status: 'joining', room: opts.room });
  const media = await openMedia(opts.video, opts.audio);
  const transport = opts.signaling ?? supabaseSignaling(opts.room);
  signaling = transport;
  self = opts.self;
  const videoOn = Boolean(media.stream?.getVideoTracks().length);
  const audioOn = Boolean(media.stream?.getAudioTracks().length);
  setChat({ local: media.stream, camOn: videoOn, micOn: audioOn, error: media.note ?? null });

  let checkedSize = false;
  try {
    await transport.join(opts.self, {
      onPeers: (peers) => {
        if (!checkedSize) {
          checkedSize = true;
          if (isRoomFull(peers.filter((p) => p.id !== opts.self.id).length)) {
            void leaveChat('Der Raum ist voll (max. 4 Personen)');
            return;
          }
        }
        handlePeers(peers);
      },
      onSignal: (s) => void handleSignal(s),
    });
    if (getChat().status === 'joining') setChat({ status: 'live' });
  } catch (e) {
    await leaveChat(e instanceof Error ? e.message : String(e));
  }
}

export async function leaveChat(error: string | null = null): Promise<void> {
  for (const id of [...connections.keys()]) closeConnection(id);
  remoteStreams.clear();
  state.local?.getTracks().forEach((t) => t.stop());
  const transport = signaling;
  signaling = null;
  self = null;
  setChat({ ...IDLE, error });
  await transport?.leave();
}

export function toggleTrack(kind: 'video' | 'audio') {
  const tracks = state.local?.getTracks().filter((t) => t.kind === kind) ?? [];
  if (!tracks.length) return;
  const enabled = !tracks[0].enabled;
  tracks.forEach((t) => (t.enabled = enabled));
  setChat(kind === 'video' ? { camOn: enabled } : { micOn: enabled });
}
