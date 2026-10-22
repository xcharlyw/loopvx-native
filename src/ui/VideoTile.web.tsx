import { createElement, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { Txt } from './kit';

/** A call participant: the browser's <video> (react-native-web renders into the DOM). The own preview is muted. */
export function VideoTile({ stream, name, muted = false, off = false, width }: { stream: MediaStream | null; name: string; muted?: boolean; off?: boolean; width?: number }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  const hasVideo = Boolean(stream?.getVideoTracks().length) && !off;
  return (
    <View style={[s.tile, width ? { width } : { flexBasis: '48%', flexGrow: 1 }]}>
      {createElement('video', {
        ref,
        autoPlay: true,
        playsInline: true,
        muted,
        style: { width: '100%', height: '100%', objectFit: 'cover', display: hasVideo ? 'block' : 'none' },
      })}
      {!hasVideo && (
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
  off: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  letter: { ...font(700), fontSize: 28, color: C.muted },
  name: { position: 'absolute', left: 6, bottom: 4, maxWidth: '90%', fontSize: 11, paddingHorizontal: 6, borderRadius: 6, backgroundColor: 'rgba(0,0,0,0.55)', overflow: 'hidden' },
});
