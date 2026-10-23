import { Pressable, StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { joinChat, useChat } from '../lib/call';
import { uid } from '../lib/project';
import { dismissIncomingCall, getSocial, nameOf, openChatWith, useSocial } from '../lib/social';
import { Avatar } from './Avatar';
import { Close, Video } from './icons';
import { Btn, IconBtn, Txt } from './kit';

/** "X ruft an" banner while the app is open; Beitreten opens the room and joins the call. */
export function IncomingCall({ top }: { top: number }) {
  const call = useSocial((st) => st.incomingCall);
  const profiles = useSocial((st) => st.profiles);
  const inCall = useChat((st) => st.status !== 'idle');
  if (!call || inCall) return null;
  const join = () => {
    dismissIncomingCall();
    openChatWith(call.roomId);
    const me = getSocial().profile;
    void joinChat({ room: call.roomId, self: { id: uid(), name: me?.displayName ?? 'Producer' }, video: true, audio: true });
  };
  return (
    <View style={[s.wrap, { top }]} pointerEvents="box-none">
      <View style={s.card}>
        <Avatar profile={profiles.get(call.userId)} name={nameOf(call.userId)} size={36} />
        <Pressable style={{ flex: 1, minWidth: 0 }} onPress={() => openChatWith(call.roomId)}>
          <Txt numberOfLines={1} style={font(700)}>
            {nameOf(call.userId)}
          </Txt>
          <Txt style={{ color: C.muted, fontSize: 12 }}>ruft an · Video-Call</Txt>
        </Pressable>
        <Btn small kind="primary" onPress={join}>
          <Video size={14} color={C.accentInk} />
          Beitreten
        </Btn>
        <IconBtn onPress={dismissIncomingCall} accessibilityLabel="Ablehnen">
          <Close size={14} />
        </IconBtn>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 40 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '94%',
    maxWidth: 440,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.accent,
    backgroundColor: C.panel,
  },
});
