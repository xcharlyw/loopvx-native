import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { Txt } from './kit';

/** The native video view of react-native-webrtc, required only once a stream exists (the module is loaded with the call). */
type RtcViewProps = {
  streamURL: string;
  objectFit: 'cover' | 'contain';
  mirror?: boolean;
  zOrder?: number;
  style?: object;
  onDimensionsChange?: (e: { nativeEvent: { width: number; height: number } }) => void;
};
let rtcView: React.ComponentType<RtcViewProps> | null | undefined;
function RTCViewOrNull(): React.ComponentType<RtcViewProps> | null {
  if (rtcView === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      rtcView = (require('react-native-webrtc') as { RTCView: React.ComponentType<RtcViewProps> }).RTCView;
    } catch {
      rtcView = null;
    }
  }
  return rtcView;
}

type NativeStream = { toURL?: () => string; getVideoTracks?: () => { enabled?: boolean; readyState?: string; muted?: boolean }[] };

/**
 * A call participant in the iPhone app: the camera picture (own preview mirrored), else the initial. A line under the tile says what
 * the video view gets (track, size of the first frames), so a black picture can be told apart from a missing track.
 */
export function VideoTile({ stream, name, muted = false, off = false, width }: { stream: unknown; name: string; muted?: boolean; off?: boolean; width?: number }) {
  const media = stream as NativeStream | null;
  const tracks = media?.getVideoTracks?.() ?? [];
  const hasVideo = !!media?.toURL && tracks.length > 0 && !off;
  const RTCView = hasVideo ? RTCViewOrNull() : null;
  const [size, setSize] = useState<string | null>(null);
  const status = !media
    ? 'kein Stream'
    : !tracks.length
      ? 'kein Video-Track'
      : off
        ? 'Kamera aus'
        : !RTCView
          ? 'Video-Ansicht fehlt'
          : size
            ? `Bild ${size}`
            : `wartet auf Bild (${tracks[0].readyState ?? '?'})`;
  return (
    <View style={[s.wrap, width ? { width } : { flexBasis: '48%', flexGrow: 1 }]}>
      <View style={s.tile}>
        {RTCView && media?.toURL ? (
          <RTCView
            streamURL={media.toURL()}
            objectFit="cover"
            mirror={muted}
            zOrder={0}
            style={s.video}
            onDimensionsChange={(e) => setSize(`${Math.round(e.nativeEvent.width)}×${Math.round(e.nativeEvent.height)}`)}
          />
        ) : (
          <View style={s.off}>
            <Txt style={s.letter}>{name.slice(0, 1).toUpperCase()}</Txt>
          </View>
        )}
      </View>
      {!width && (
        <Txt numberOfLines={1} style={s.caption}>
          {`${name} · ${status}`}
        </Txt>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 4 },
  tile: { width: '100%', aspectRatio: 4 / 3, borderRadius: 10, overflow: 'hidden', backgroundColor: C.panel, borderWidth: 1, borderColor: C.line },
  video: { flex: 1, width: '100%', height: '100%', backgroundColor: '#000' },
  off: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  letter: { ...font(700), fontSize: 28, color: C.muted },
  caption: { fontSize: 11, color: C.muted },
});
