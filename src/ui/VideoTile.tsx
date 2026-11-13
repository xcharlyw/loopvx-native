import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { Txt } from './kit';

/** The native video view of react-native-webrtc, loaded with the call (the module is only required once a stream exists). */
type RtcViewProps = { streamURL: string; objectFit: 'cover' | 'contain'; mirror?: boolean; style?: object; zOrder?: number };
const rtcView = (): React.ComponentType<RtcViewProps> | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('react-native-webrtc') as { RTCView: React.ComponentType<RtcViewProps> }).RTCView;
  } catch {
    return null;
  }
};

/** A call participant in the iPhone app: the camera picture (own preview mirrored and muted), else the initial. */
export function VideoTile({ stream, name, muted = false, off = false, width }: { stream: unknown; name: string; muted?: boolean; off?: boolean; width?: number }) {
  const media = stream as { toURL?: () => string; getVideoTracks?: () => unknown[] } | null;
  const hasVideo = !!media?.toURL && Boolean(media.getVideoTracks?.().length) && !off;
  const RTCView = hasVideo ? rtcView() : null;
  return (
    <View style={[s.tile, width ? { width } : { flexBasis: '48%', flexGrow: 1 }]}>
      {RTCView && media?.toURL ? (
        <RTCView streamURL={media.toURL()} objectFit="cover" mirror={muted} style={StyleSheet.absoluteFill} />
      ) : (
        <View style={s.off}>
          <Txt style={s.letter}>{name.slice(0, 1).toUpperCase()}</Txt>
        </View>
      )}
      <Txt numberOfLines={1} style={s.name}>
        {name}
      </Txt>
    </View>
  );
}

const s = StyleSheet.create({
  tile: { aspectRatio: 4 / 3, borderRadius: 10, overflow: 'hidden', backgroundColor: C.panel, borderWidth: 1, borderColor: C.line },
  off: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  letter: { ...font(700), fontSize: 28, color: C.muted },
  name: { position: 'absolute', left: 6, bottom: 4, maxWidth: '90%', fontSize: 11, paddingHorizontal: 6, borderRadius: 6, backgroundColor: 'rgba(0,0,0,0.55)', overflow: 'hidden' },
});
