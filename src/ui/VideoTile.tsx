import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { Txt } from './kit';

/** Native: calls are web only for now (no react-native-webrtc in this build), so this only shows the initial. */
export function VideoTile({ name, width }: { stream: unknown; name: string; muted?: boolean; off?: boolean; width?: number }) {
  return (
    <View style={[s.tile, width ? { width } : { flexBasis: '48%', flexGrow: 1 }]}>
      <Txt style={s.letter}>{name.slice(0, 1).toUpperCase()}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  tile: { aspectRatio: 4 / 3, borderRadius: 10, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  letter: { ...font(700), fontSize: 28, color: C.muted },
});
