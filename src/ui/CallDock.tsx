import { Pressable, StyleSheet, View } from 'react-native';
import { C } from '../constants/theme';
import { leaveChat, useChat } from '../lib/call';
import { openChatWith, useSocial } from '../lib/social';
import { useStore } from '../lib/store';
import { Close } from './icons';
import { Chip, IconBtn } from './kit';
import { VideoTile } from './VideoTile';

/** Small floating strip so a call keeps running while you produce. Tap it to go back to the room. */
export function CallDock() {
  const status = useChat((st) => st.status);
  const room = useChat((st) => st.room);
  const peers = useChat((st) => st.peers);
  const panel = useStore((st) => st.panel);
  const tab = useStore((st) => st.communityTab);
  const active = useSocial((st) => st.activeRoomId);
  if (status === 'idle' || (panel === 'community' && tab === 'chats' && active === room)) return null;
  return (
    <View style={s.dock} pointerEvents="box-none">
      <Pressable style={s.tiles} onPress={() => openChatWith(room)} accessibilityLabel="Call öffnen">
        {peers.length === 0 && <Chip>Warte auf die anderen …</Chip>}
        {peers.slice(0, 3).map((p) => (
          <VideoTile key={p.id} stream={p.stream} name={p.name} width={84} />
        ))}
      </Pressable>
      <IconBtn style={s.close} onPress={() => void leaveChat()} accessibilityLabel="Auflegen">
        <Close size={14} />
      </IconBtn>
    </View>
  );
}

const s = StyleSheet.create({
  dock: { position: 'absolute', right: 10, top: 64, zIndex: 30, flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  tiles: { flexDirection: 'row', gap: 4 },
  close: { backgroundColor: C.panel, borderRadius: 16 },
});
