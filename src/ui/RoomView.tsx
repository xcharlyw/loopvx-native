import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';
import { C, font } from '../constants/theme';
import { callsSupported, getChat, joinChat, leaveChat, toggleTrack, useChat } from '../lib/call';
import { MAX_PARTICIPANTS } from '../lib/callMath';
import { getSharedSamples, importSharedSample, shareSample } from '../lib/community';
import { uid } from '../lib/project';
import { MAX_ROOM_MEMBERS, communitySampleId, isShareable, roomTitle } from '../lib/sharing';
import { addCollabMember, announceCall, getSocial, useFriends, leaveCollab, nameOf, openRoom, sendMessage, useSocial } from '../lib/social';
import { errorText, toast, useStore } from '../lib/store';
import type { CommunitySample } from '../types';
import { s } from './communityStyles';
import { confirmDestructive } from './confirm';
import { Check, Download, Mic, MicOff, Upload, Video, VideoOff } from './icons';
import { Btn, Chip, IconBtn, Section, Txt, iconColor } from './kit';
import { SamplePicker } from './SamplePicker';
import { Avatar } from './Avatar';
import { VideoTile } from './VideoTile';
import { getCollab, joinCollab, startCollab, stopCollab, useCollab } from '../lib/collab';

/**
 * Join the room's call; whoever is alone in it after the presence sync started it, so the room gets a
 * "Video-Call gestartet" message (a banner in the app and a push for the others).
 */
export async function startOrJoinCall(roomId: string) {
  await joinChat({ room: roomId, self: { id: uid(), name: getSocial().profile?.displayName ?? 'Producer' }, video: true, audio: true });
  setTimeout(() => {
    const c = getChat();
    if (c.status === 'live' && c.room === roomId && c.peers.length === 0) void announceCall(roomId).catch(() => undefined);
  }, 1500);
}

/** One chat room: members, the video call, the messages (with sample attachments) and the composer. */
export function RoomView({ roomId }: { roomId: string }) {
  const me = useSocial((st) => st.me)!;
  const room = useSocial((st) => st.rooms.find((r) => r.id === roomId));
  const profiles = useSocial((st) => st.profiles);
  const messages = useSocial((st) => st.messages[roomId]);
  const friendList = useFriends();
  const librarySamples = useStore((st) => st.samples);
  const libraryIds = useMemo(() => new Set(librarySamples.map((x) => x.id)), [librarySamples]);
  const shareable = useMemo(() => librarySamples.filter(isShareable), [librarySamples]);
  const [text, setText] = useState('');
  const [attach, setAttach] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // null = not visible anymore (deleted or unshared)
  const [shared, setShared] = useState<Map<string, CommunitySample | null>>(new Map());
  const scroll = useRef<ScrollView>(null);
  const callStatus = useChat((st) => st.status);
  const callRoom = useChat((st) => st.room);

  // Metadata for sample attachments.
  const sampleIds = useMemo(() => [...new Set((messages ?? []).flatMap((m) => (m.sampleId ? [m.sampleId] : [])))], [messages]);
  useEffect(() => {
    const missing = sampleIds.filter((id) => !shared.has(id));
    if (!missing.length) return;
    void getSharedSamples(missing)
      .then((list) => {
        const found = new Map(list.map((c) => [c.id, c] as const));
        setShared((prev) => new Map([...prev, ...missing.map((id) => [id, found.get(id) ?? null] as const)]));
      })
      .catch((e) => console.warn(e));
  }, [sampleIds, shared]);

  if (!room) return null;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const send = () =>
    run('send', async () => {
      await sendMessage(roomId, text);
      setText('');
    });

  const sendSample = (sampleId: string) =>
    run('attach', async () => {
      const sample = shareable.find((x) => x.id === sampleId);
      if (!sample) return;
      // Private: only the members of the rooms it is posted in can open it.
      const c = await shareSample(sample, 'private');
      setShared((prev) => new Map(prev).set(c.id, c));
      await sendMessage(roomId, '', c.id);
      setAttach(false);
    });

  const addable = friendList.filter((id) => !room.memberIds.includes(id));

  return (
    <>
      <View style={[s.row, { marginBottom: 10, flexWrap: 'nowrap' }]}>
        <Btn small onPress={() => void openRoom(null)}>
          ←
        </Btn>
        <Txt numberOfLines={1} style={[font(700), { flex: 1 }]}>
          {roomTitle(room, me, profiles)}
        </Txt>
        {room.kind === 'collab' && (
          <Btn
            small
            kind="danger"
            onPress={() => void confirmDestructive('Collab verlassen?', undefined, 'Verlassen').then((ok) => { if (ok) void run('leave', () => leaveCollab(roomId)); })}
          >
            Verlassen
          </Btn>
        )}
      </View>

      {room.kind === 'collab' && (
        <View style={[s.row, { marginBottom: 10 }]}>
          {room.memberIds.map((id) => (
            <Chip key={id}>{nameOf(id)}</Chip>
          ))}
          {addable.length > 0 && room.memberIds.length < MAX_ROOM_MEMBERS && (
            <Chip variant={adding ? 'on' : 'ghost'} onPress={() => setAdding(!adding)}>
              ＋ Freund
            </Chip>
          )}
        </View>
      )}
      {adding && (
        <View style={[s.row, { marginBottom: 10 }]}>
          {addable.map((id) => (
            <Chip key={id} variant="solid" onPress={() => void run('add', () => addCollabMember(roomId, id).then(() => setAdding(false)))}>
              {nameOf(id)}
            </Chip>
          ))}
        </View>
      )}

      <CallSection roomId={roomId} />
      <CollabSection roomId={roomId} />

      <ScrollView
        ref={scroll}
        style={{ height: 280, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 10, marginBottom: 8 }}
        contentContainerStyle={{ padding: 10, gap: 6 }}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
        nestedScrollEnabled
      >
        {messages === undefined && <Txt style={s.note}>Lädt …</Txt>}
        {messages?.length === 0 && <Txt style={[s.note, { fontSize: 12 }]}>Noch keine Nachrichten. Schreib was oder schick ein Sample.</Txt>}
        {messages?.map((m) => {
          const c = m.sampleId ? shared.get(m.sampleId) : undefined;
          if (m.kind === 'call') {
            return (
              <View key={m.id} style={[s.row, { flexWrap: 'nowrap', padding: 8, borderRadius: 8, backgroundColor: C.panel2 }]}>
                <Avatar profile={profiles.get(m.userId)} name={nameOf(m.userId)} size={24} />
                <Txt numberOfLines={2} style={{ flex: 1, fontSize: 13 }}>
                  📹 <Txt style={[font(700), { fontSize: 13 }]}>{nameOf(m.userId)}</Txt> {m.userId === me ? 'hast' : 'hat'} einen Video-Call gestartet ·{' '}
                  {new Date(m.createdAt).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })}
                </Txt>
                {m.userId !== me && callsSupported() && !(callStatus !== 'idle' && callRoom === roomId) && (
                  <Btn small kind="primary" disabled={callStatus !== 'idle'} onPress={() => void startOrJoinCall(roomId)}>
                    Beitreten
                  </Btn>
                )}
              </View>
            );
          }
          return (
            <View key={m.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
              <Avatar profile={profiles.get(m.userId)} name={nameOf(m.userId)} size={24} />
              <View style={{ flex: 1, minWidth: 0 }}>
              <Txt style={{ fontSize: 13 }}>
                <Txt style={[font(700), { fontSize: 13, color: m.userId === me ? C.muted : C.accent }]}>{nameOf(m.userId)} </Txt>
                {m.body || (m.sampleId ? '' : <Txt style={[s.note, { fontSize: 13 }]}>Sample entfernt</Txt>)}
              </Txt>
              {m.sampleId && (
                <View style={[s.row, { flexWrap: 'nowrap', marginTop: 4, padding: 6, borderRadius: 8, backgroundColor: C.panel2 }]}>
                  <Txt numberOfLines={1} style={{ flex: 1, fontSize: 13 }}>
                    {c ? `🎵 ${c.name}${c.bpm ? ` · ${c.bpm} BPM` : ''}` : c === null ? '🎵 Sample nicht mehr verfügbar' : '🎵 …'}
                  </Txt>
                  {c &&
                    (libraryIds.has(communitySampleId(c.id)) || m.userId === me ? (
                      <Check size={14} color={C.accent} />
                    ) : (
                      <IconBtn
                        disabled={busy === c.id}
                        accessibilityLabel="In Library laden"
                        onPress={() => void run(c.id, () => importSharedSample(c).then(() => toast(`„${c.name}“ liegt jetzt in deiner Library`)))}
                      >
                        <Download size={16} />
                      </IconBtn>
                    ))}
                </View>
              )}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {attach && (
        <Section title={busy === 'attach' ? 'Wird hochgeladen …' : 'Sample aus deiner Library schicken'}>
          <SamplePicker samples={shareable} value={null} onChange={(id) => void sendSample(id)} />
        </Section>
      )}
      <View style={[s.row, { flexWrap: 'nowrap' }]}>
        <IconBtn onPress={() => setAttach(!attach)} accessibilityLabel="Sample schicken">
          <Upload size={16} color={iconColor(attach)} />
        </IconBtn>
        <TextInput
          style={[s.input, { flex: 1, marginBottom: 0 }]}
          value={text}
          onChangeText={setText}
          placeholder="Nachricht …"
          placeholderTextColor={C.dim}
          maxLength={2000}
          onSubmitEditing={() => void send()}
          submitBehavior="submit"
          returnKeyType="send"
        />
        <Btn small kind="primary" disabled={!text.trim() || busy === 'send'} onPress={() => void send()}>
          Senden
        </Btn>
      </View>
    </>
  );
}

/** Live collaboration: share the open project in this room, or join the one someone shares; everyone edits it at the same time. */
function CollabSection({ roomId }: { roomId: string }) {
  const status = useCollab((st) => st.status);
  const room = useCollab((st) => st.room);
  const host = useCollab((st) => st.host);
  const members = useCollab((st) => st.members);
  const name = useCollab((st) => st.projectName);
  const note = useCollab((st) => st.note);
  const projectName = useStore((st) => st.project.name);
  const here = status !== 'idle' && room === roomId;

  if (!here) {
    const elsewhere = status !== 'idle';
    const share = async () => {
      await startCollab(roomId);
      if (getCollab().status === 'live') void sendMessage(roomId, `🎛 teilt das Projekt „${projectName}“ live: tippe auf „Mitmachen“`).catch(() => undefined);
    };
    return (
      <View style={[s.row, { marginBottom: 10, flexWrap: 'wrap' }]}>
        <Btn small disabled={elsewhere} onPress={() => void share()}>
          {`„${projectName}“ teilen`}
        </Btn>
        <Btn small disabled={elsewhere} onPress={() => void joinCollab(roomId)}>
          Mitmachen
        </Btn>
        <Txt style={[s.note, { fontSize: 12, flex: 1, minWidth: 160 }]}>
          {elsewhere ? 'Du bist gerade in einem anderen gemeinsamen Projekt' : 'Gemeinsam an einem Projekt arbeiten: jeder sieht die Zeiger und Änderungen der anderen in ihrer Farbe.'}
        </Txt>
      </View>
    );
  }

  return (
    <Section title={status === 'starting' ? (host ? 'Teile das Projekt …' : 'Warte auf das Projekt …') : `Gemeinsames Projekt · ${name}`}>
      <View style={[s.row, { flexWrap: 'wrap', marginBottom: 8 }]}>
        {members.map((m) => (
          <View key={m.id} style={[s.row, { gap: 6, marginRight: 10 }]}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: m.color }} />
            <Txt style={{ fontSize: 13 }}>{`${m.name}${m.host ? ' (teilt)' : ''}`}</Txt>
          </View>
        ))}
        <View style={{ flex: 1 }} />
        <Btn small kind="danger" onPress={() => void stopCollab()}>
          Verlassen
        </Btn>
      </View>
      <Txt style={[s.note, { fontSize: 12 }]}>
        {note ?? (status === 'starting' ? 'Der Gastgeber muss das Projekt im Raum teilen.' : 'Öffne Arrange: dort siehst du die Zeiger der anderen, und Clips, die jemand ändert, leuchten kurz in seiner Farbe.')}
      </Txt>
    </Section>
  );
}

function CallSection({ roomId }: { roomId: string }) {
  const status = useChat((st) => st.status);
  const callRoom = useChat((st) => st.room);
  const error = useChat((st) => st.error);
  const local = useChat((st) => st.local);
  const camOn = useChat((st) => st.camOn);
  const micOn = useChat((st) => st.micOn);
  const peers = useChat((st) => st.peers);
  const profile = useSocial((st) => st.profile);

  if (status === 'idle' || callRoom !== roomId) {
    const elsewhere = status !== 'idle';
    const supported = callsSupported();
    return (
      <View style={[s.row, { marginBottom: 10 }]}>
        <Btn
          small
          disabled={elsewhere || !supported}
          onPress={() => void startOrJoinCall(roomId)}
        >
          <Video size={14} />
          Video-Call
        </Btn>
        <Txt style={[s.note, { fontSize: 12, flex: 1 }]}>
          {!supported ? 'Video-Calls gehen bisher nur in der Web-App (Browser)' : elsewhere ? 'Du bist gerade in einem anderen Call' : error ?? `Peer-to-Peer, max. ${MAX_PARTICIPANTS} Leute`}
        </Txt>
      </View>
    );
  }

  return (
    <Section title={status === 'joining' ? 'Verbinde …' : `Video-Call · ${peers.length + 1} dabei`}>
      <View style={[s.row, { marginBottom: 8 }]}>
        <IconBtn onPress={() => toggleTrack('video')} disabled={!local?.getVideoTracks().length} accessibilityLabel="Kamera an/aus">
          {camOn ? <Video size={16} /> : <VideoOff size={16} />}
        </IconBtn>
        <IconBtn onPress={() => toggleTrack('audio')} disabled={!local?.getAudioTracks().length} accessibilityLabel="Mikrofon an/aus">
          {micOn ? <Mic size={16} /> : <MicOff size={16} />}
        </IconBtn>
        <View style={{ flex: 1 }} />
        <Btn small kind="danger" onPress={() => void leaveChat()}>
          Auflegen
        </Btn>
      </View>
      {error && <Txt style={[s.note, { fontSize: 12, marginBottom: 8 }]}>{error}</Txt>}
      <View style={[s.row, { alignItems: 'stretch' }]}>
        <VideoTile stream={local} name={`${profile?.displayName ?? 'Du'} (du)`} muted off={!camOn} />
        {peers.map((p) => (
          <VideoTile key={p.id} stream={p.stream} name={p.name} />
        ))}
      </View>
    </Section>
  );
}
