// Native: WebRTC from react-native-webrtc. Loaded only when a call starts (it is a big native library); it then provides the browser
// names (RTCPeerConnection, MediaStream, navigator.mediaDevices), so call.ts runs unchanged on the iPhone.

let loaded = false;

export function loadWebrtc() {
  if (loaded) return;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const webrtc = require('react-native-webrtc') as { registerGlobals(): void };
  webrtc.registerGlobals();
  loaded = true;
}
