import { GOOGLE_PICKER_KEY } from '../config';

/** A file the user opened in the Google Picker. Same shape as the native stub. */
export interface PickedDriveFile {
  id: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
}

const PICKER_SCRIPT = 'https://apis.google.com/js/api.js';
const AUDIO_TYPES = 'audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/aiff,audio/x-aiff,audio/flac,audio/ogg,audio/midi,audio/x-midi';

interface PickerDoc {
  id: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
}
interface PickerData {
  action: string;
  docs?: PickerDoc[];
}
interface DocsView {
  setMimeTypes(types: string): DocsView;
  setIncludeFolders(on: boolean): DocsView;
}
interface PickerBuilder {
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(appId: string): PickerBuilder;
  addView(view: DocsView): PickerBuilder;
  enableFeature(feature: string): PickerBuilder;
  setCallback(cb: (data: PickerData) => void): PickerBuilder;
  setTitle(title: string): PickerBuilder;
  build(): { setVisible(visible: boolean): void };
}
interface PickerNamespace {
  Action: { CANCEL: string; PICKED: string };
  Feature: { MULTISELECT_ENABLED: string };
  ViewId: { DOCS: string };
  DocsView: new (viewId: string) => DocsView;
  PickerBuilder: new () => PickerBuilder;
}

function pickerNamespace(): PickerNamespace | null {
  const google = (window as unknown as { google?: { picker?: PickerNamespace } }).google;
  return google?.picker ?? null;
}

function gapiReady(): boolean {
  return Boolean((window as unknown as { gapi?: unknown }).gapi);
}

function loadScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Google Picker konnte nicht geladen werden'));
    const existing = document.querySelector(`script[src="${PICKER_SCRIPT}"]`);
    if (existing) {
      if (gapiReady()) resolve();
      else {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', fail);
      }
      return;
    }
    const script = document.createElement('script');
    script.src = PICKER_SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Google Picker konnte nicht geladen werden'));
    document.head.appendChild(script);
  });
}

function loadPickerApi(): Promise<void> {
  const gapi = (window as unknown as { gapi?: { load: (name: string, cb: () => void) => void } }).gapi;
  if (!gapi) return Promise.reject(new Error('Google Picker konnte nicht geladen werden'));
  return new Promise((resolve) => gapi.load('picker', () => resolve()));
}

/**
 * Opens the Google Picker with the user's Drive token. `appId` is the Cloud project number: without
 * `setAppId`, `drive.file` does not grant the app the files the user picks.
 * Returns null when the picker is not configured or did not load (the caller uses the file picker),
 * and an empty list when the user cancels.
 */
export async function pickWithGooglePicker(accessToken: string, appId: string): Promise<PickedDriveFile[] | null> {
  if (!GOOGLE_PICKER_KEY || !appId || typeof document === 'undefined') return null;
  await loadScript();
  await loadPickerApi();
  const picker = pickerNamespace();
  if (!picker) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (files: PickedDriveFile[]) => {
      if (settled) return;
      settled = true;
      resolve(files);
    };
    const view = new picker.DocsView(picker.ViewId.DOCS).setIncludeFolders(false).setMimeTypes(AUDIO_TYPES);
    const built = new picker.PickerBuilder()
      .setOAuthToken(accessToken)
      .setDeveloperKey(GOOGLE_PICKER_KEY)
      .setAppId(appId)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .addView(view)
      .setTitle('SAMPLEVX')
      .setCallback((data) => {
        if (data.action === picker.Action.CANCEL) finish([]);
        if (data.action === picker.Action.PICKED) {
          finish((data.docs ?? []).map((doc) => ({ id: doc.id, name: doc.name, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes })));
        }
      })
      .build();
    built.setVisible(true);
  });
}
