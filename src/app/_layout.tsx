import { Stack } from 'expo-router';
import Head from 'expo-router/head';

export default function RootLayout() {
  return (
    <>
      {/* The page title: expo-router puts its own empty <title> into the page, so a static one in +html.tsx loses to it. */}
      <Head>
        <title>LOOPVX</title>
      </Head>
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}
