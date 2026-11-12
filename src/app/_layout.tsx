import { Stack } from 'expo-router';
import Head from 'expo-router/head';
import { Platform } from 'react-native';

export default function RootLayout() {
  return (
    <>
      {/* The page title: expo-router puts its own empty <title> into the page, so a static one in +html.tsx loses to it. */}
      {/* Web only: on a phone Head shows a "handoff origin" alert. */}
      {Platform.OS === 'web' ? (
        <Head>
          <title>LOOPVX</title>
        </Head>
      ) : null}
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}
