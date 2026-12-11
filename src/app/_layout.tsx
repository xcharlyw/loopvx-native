import { Stack } from 'expo-router';
import Head from 'expo-router/head';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { C } from '../constants/theme';
import { NATIVE_TABS } from '../lib/nativeTabs';
import { totalUnread, useSocial } from '../lib/social';
import { App } from '../ui/App';

const TABS = [
  { name: 'index', label: 'Studio', sf: 'slider.vertical.3' },
  { name: 'library', label: 'Library', sf: 'folder' },
  { name: 'create', label: 'Erstellen', sf: 'plus.circle.fill' },
  { name: 'packs', label: 'Packs', sf: 'shippingbox' },
  { name: 'community', label: 'Community', sf: 'bubble.left.and.bubble.right' },
] as const;

export default function RootLayout() {
  const unread = useSocial((st) => totalUnread(st));
  // The window behind the screens is dark too: no white flash while a tab or the app opens.
  useEffect(() => {
    if (Platform.OS !== 'web') void SystemUI.setBackgroundColorAsync(C.bg).catch(() => undefined);
  }, []);
  // iPhone: the system tab bar (iOS' own, liquid glass on iOS 26). The app (sign-in, boot, sync) wraps it, so the bar only exists once signed in.
  if (NATIVE_TABS) {
    return (
      <App
        signedIn={
          <NativeTabs tintColor={C.accent} minimizeBehavior="never">
            {TABS.map((t) => (
              <NativeTabs.Trigger key={t.name} name={t.name}>
                <NativeTabs.Trigger.Icon sf={t.sf} />
                <NativeTabs.Trigger.Label>{t.label}</NativeTabs.Trigger.Label>
                {t.name === 'community' && unread > 0 ? <NativeTabs.Trigger.Badge>{unread > 9 ? '9+' : String(unread)}</NativeTabs.Trigger.Badge> : null}
              </NativeTabs.Trigger>
            ))}
            <NativeTabs.Trigger name="session" hidden />
            <NativeTabs.Trigger name="mixer" hidden />
            <NativeTabs.Trigger name="splice-callback" hidden />
          </NativeTabs>
        }
      />
    );
  }
  return (
    <>
      {/* The page title: expo-router puts its own empty <title> into the page, so a static one in +html.tsx loses to it. */}
      {/* Web only: on a phone Head shows a "handoff origin" alert. */}
      {Platform.OS === 'web' ? (
        <Head>
          <title>SAMPLEVX</title>
        </Head>
      ) : null}
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}
