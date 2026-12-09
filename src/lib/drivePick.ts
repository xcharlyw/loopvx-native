import { Platform } from 'react-native';
import { GOOGLE_PICKER_KEY } from '../config';
import { autoDetectTempos, dropMidiData } from './actions';
import { uploadFromDevice } from './deviceUpload';
import { download, driveAccessToken, driveLinked, drivePickerAppId } from './drive';
import { isAudio, isMidiFile, type DriveEntry } from './driveImport';
import { importDriveItems } from './driveImportRun';
import { pickWithGooglePicker, type PickedDriveFile } from './googlePicker';
import { saveMidiToDrive } from './midiFiles';
import { errorText, toast } from './store';

/** True when the web build has a Picker API key and can open Google Drive itself. */
export const googlePickerConfigured = () => Platform.OS === 'web' && Boolean(GOOGLE_PICKER_KEY);

function asEntry(file: PickedDriveFile): DriveEntry {
  return { id: file.id, name: file.name, mimeType: file.mimeType, size: file.sizeBytes ? String(file.sizeBytes) : undefined };
}

/** Files the user opened in the Picker: audio joins the library, a .mid becomes a MIDI clip and a copy in LOOPVX/MIDI. */
export async function importOpenedDriveFiles(files: PickedDriveFile[]): Promise<void> {
  const entries = files.map(asEntry);
  const audio = entries.filter(isAudio);
  const midi = entries.filter(isMidiFile);
  const skipped = entries.filter((e) => !isAudio(e) && !isMidiFile(e));
  if (audio.length) {
    const result = await importDriveItems(
      audio.map((file) => ({ file, folder: '' })),
      () => {},
    );
    if (result.added.length) {
      toast(`${result.added.length} Audio-Datei(en) hinzugefügt`);
      const tempos = await autoDetectTempos(result.added);
      if (tempos) toast(`Tempo bei ${tempos} Loop(s) automatisch erkannt`);
    }
    if (result.skipped) toast(`${result.skipped} schon vorhanden`);
    if (result.duplicates) toast(`${result.duplicates} Duplikat(e) übersprungen`);
    if (result.failed.length) toast(`${result.failed.length} fehlgeschlagen: ${result.failed.slice(0, 3).join(', ')}`, 'error');
  }
  for (const file of midi) {
    try {
      const data = await download(file.id);
      dropMidiData(file.name, data, undefined, undefined, true);
      try {
        await saveMidiToDrive(file.name, data);
      } catch (e) {
        toast(`„${file.name}“ ist im Projekt, aber nicht in Drive: ${errorText(e)}`, 'error');
      }
    } catch (e) {
      toast(`„${file.name}“: ${errorText(e)}`, 'error');
    }
  }
  if (skipped.length) toast(`Nicht unterstützt: ${skipped.map((f) => f.name).join(', ')} (nur Audio und .mid)`, 'error');
  if (!audio.length && !midi.length && !skipped.length) toast('Keine Dateien gewählt.');
}

/**
 * Web, when the Picker key is set and Drive is connected: the Google Picker (picked files become readable under drive.file).
 * Otherwise, and on iPhone: the document picker. On iOS that is the Files app, which includes Google Drive.
 */
export async function importFromDriveOrDevice(): Promise<void> {
  if (googlePickerConfigured() && (await driveLinked().catch(() => false))) {
    try {
      const token = await driveAccessToken();
      const appId = await drivePickerAppId();
      // No project number: the Picker would return ids this app cannot download under drive.file.
      if (!appId) {
        await uploadFromDevice();
        return;
      }
      const picked = await pickWithGooglePicker(token, appId);
      if (picked === null) {
        await uploadFromDevice();
        return;
      }
      if (picked.length) await importOpenedDriveFiles(picked);
      return;
    } catch (e) {
      console.warn('google picker failed', e);
    }
  }
  await uploadFromDevice();
}
