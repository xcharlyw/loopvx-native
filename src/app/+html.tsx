import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

// The web build's <head>. Same tags as Expo's default plus the web manifest and the iOS home-screen tags:
// Web Push on an iPhone only works for a site added to the Home Screen (iOS 16.4+), which needs them.
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="de">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="theme-color" content="#0d0d0f" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black" />
        <meta name="apple-mobile-web-app-title" content="SAMPLEVX" />
        <link rel="apple-touch-icon" href="/icons/icon-180.png" />
        <ScrollViewStyleReset />
        {/* Visible keyboard focus (react-native-web removes the outline). */}
        <style dangerouslySetInnerHTML={{ __html: '[tabindex]:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #c6ff3d !important;outline-offset:2px}' }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
