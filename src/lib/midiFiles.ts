import { createFile, download, driveLinked, folder, listFiles, updateFile, type DriveFile } from './drive';

// MIDI files uploaded from the device are kept in Google Drive (LOOPVX/MIDI), so they show up in Drive on every device and the Library can list
// and load them again (a MIDI file is no audio sample: it has no place in the sample list).

export const MIDI_ROLE = 'midi';
export const MIDI_FOLDER = 'MIDI';

/** A safe Drive file name: forbidden characters out, always ends in ".mid". */
export function midiFileName(name: string): string {
  const base = name.replace(/\.midi?$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${base || 'MIDI'}.mid`;
}

/** The .mid files of a folder listing, newest first. */
export function midiDriveFiles(files: DriveFile[]): DriveFile[] {
  return files
    .filter((f) => /\.midi?$/i.test(f.name))
    .sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? '') || a.name.localeCompare(b.name, 'de'));
}

async function midiFolder(): Promise<string> {
  const root = await folder('root', 'LOOPVX');
  return folder(MIDI_ROLE, MIDI_FOLDER, root);
}

/** Writes a .mid into LOOPVX/MIDI (a file of the same name is overwritten). Returns the file name. */
export async function saveMidiToDrive(name: string, data: ArrayBuffer): Promise<string> {
  if (!(await driveLinked())) throw new Error('Google Drive ist nicht verbunden: melde dich mit Google an.');
  const dir = await midiFolder();
  const fileName = midiFileName(name);
  const existing = (await listFiles(`'${dir}' in parents`)).find((f) => f.name.toLowerCase() === fileName.toLowerCase());
  if (existing) await updateFile(existing.id, { name: fileName }, new Uint8Array(data), 'audio/midi');
  else await createFile({ name: fileName, parents: [dir] }, new Uint8Array(data), 'audio/midi');
  return fileName;
}

/** The .mid files in LOOPVX/MIDI. */
export async function listMidiFiles(): Promise<DriveFile[]> {
  if (!(await driveLinked())) return [];
  return midiDriveFiles(await listFiles(`'${await midiFolder()}' in parents`));
}

export const readMidiFromDrive = (id: string) => download(id);
