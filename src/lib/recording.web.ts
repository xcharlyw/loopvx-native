import { encodeWav } from '../audio/wav';
import type { Recorder, Take } from './recordingTypes';

// Web recording: the microphone through MediaRecorder, decoded and stored as a WAV so every browser (and the Drive
// sync to another device) can play it; the browser's own format (webm/opus or mp4/aac) is not portable.

export const recordingSupported = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

export async function startRecording(): Promise<Recorder> {
  if (!recordingSupported()) throw new Error('Dieser Browser kann nicht aufnehmen.');
  let stream: MediaStream;
  try {
    // Raw signal: no echo cancelling or gain riding, which would ruin a sample.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    throw new Error('Kein Zugriff auf das Mikrofon. Erlaube ihn in den Browser-Einstellungen.');
  }
  const AC = (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext) as typeof AudioContext;
  let media: MediaRecorder;
  let meterCtx: AudioContext;
  let analyser: AnalyserNode;
  try {
    media = new MediaRecorder(stream);
    // A level meter on its own context (never resumed outside this tap-started recording).
    meterCtx = new AC();
    analyser = meterCtx.createAnalyser();
    analyser.fftSize = 1024;
    meterCtx.createMediaStreamSource(stream).connect(analyser);
  } catch (e) {
    // A browser that cannot record this stream (or no audio context left): close the microphone again.
    stream.getTracks().forEach((t) => t.stop());
    throw e;
  }
  const parts: Blob[] = [];
  media.ondataavailable = (e) => e.data.size && parts.push(e.data);
  // Known from the start: the recorder can also stop by itself (headset unplugged, a call, permission revoked), and a
  // handler attached only in stop() would then wait forever.
  const stopped = new Promise<void>((resolve) => (media.onstop = () => resolve()));
  const block = new Float32Array(analyser.fftSize);
  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    void meterCtx.close().catch(() => undefined);
  };
  try {
    media.start(250);
  } catch (e) {
    // The track ended between the prompt and here, or the browser refuses this stream: close the microphone again.
    release();
    throw e;
  }

  return {
    ended: stopped,
    level: () => {
      analyser.getFloatTimeDomainData(block);
      return block.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    },
    async stop(): Promise<Take> {
      if (media.state !== 'inactive') media.stop();
      await stopped;
      release();
      const blob = new Blob(parts, { type: media.mimeType });
      if (!blob.size) throw new Error('Die Aufnahme ist leer.');
      const ctx = new AC();
      try {
        const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
        const channels = [audio.getChannelData(0).slice()];
        return { data: encodeWav({ sampleRate: audio.sampleRate, channels }), seconds: audio.duration, pcm: { sampleRate: audio.sampleRate, samples: channels[0] } };
      } finally {
        void ctx.close().catch(() => undefined);
      }
    },
    cancel() {
      media.ondataavailable = null;
      if (media.state !== 'inactive') media.stop();
      release();
    },
  };
}
