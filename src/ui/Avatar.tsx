import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { C, font } from '../constants/theme';
import { initials } from '../lib/avatarMath';
import type { Profile } from '../types';
import { Txt } from './kit';

/** Round profile picture, or the initials on the accent colour when there is none. */
export function Avatar({ profile, name, size = 32 }: { profile?: Profile; name?: string; size?: number }) {
  const label = profile?.displayName ?? name ?? '?';
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (profile?.avatarUrl) {
    return <Image source={{ uri: profile.avatarUrl }} style={[s.base, box]} contentFit="cover" accessibilityLabel={`Profilbild von ${label}`} />;
  }
  return (
    <View style={[s.base, s.empty, box]}>
      <Txt style={[s.letters, { fontSize: Math.max(10, size * 0.38), lineHeight: size * 0.5 }]}>{initials(label)}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  base: { backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line, overflow: 'hidden' },
  empty: { alignItems: 'center', justifyContent: 'center' },
  letters: { ...font(700), color: C.muted },
});
