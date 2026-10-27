// What a file picked on the device is (pure, tested). The picker offers every file ("*/*"): on iOS an "audio/*" filter greys out .aif, .flac and
// .mid files, and Safari often reports no type at all, so the extension decides first and the MIME type only when the name says nothing.

export type DeviceFileKind = 'audio' | 'midi' | 'other';

const AUDIO_EXT = /\.(wav|wave|mp3|m4a|aac|aif|aiff|aifc|caf|flac|ogg|oga|opus|mp4)$/i;
const MIDI_EXT = /\.midi?$/i;

export function deviceFileKind(name: string, mime = ''): DeviceFileKind {
  if (MIDI_EXT.test(name)) return 'midi';
  if (AUDIO_EXT.test(name)) return 'audio';
  // Browsers call a .mid "audio/midi": only a name without a known extension falls back to the type.
  if (/^audio\/(midi|x-midi|mid)$/i.test(mime)) return 'midi';
  if (/^audio\//i.test(mime)) return 'audio';
  return 'other';
}

/** What an upload from the device brought: audio stored as samples, MIDI as bytes (they become clips and go to Drive), names it cannot use. */
export interface DeviceImport {
  samples: import('../types').Sample[];
  midi: { name: string; data: ArrayBuffer }[];
  skipped: string[];
}
