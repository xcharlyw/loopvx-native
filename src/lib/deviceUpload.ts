import { dropMidiData, autoDetectTempos } from './actions';
import { listMidiFiles, readMidiFromDrive, saveMidiToDrive } from './midiFiles';
import { importSamplesFromDevice } from './samples';
import { errorText, getState, setSamples, toast } from './store';
import type { DriveFile } from './drive';

/**
 * "Vom Gerät hochladen": audio joins the library (folder Uploads, tempo detection); a .mid becomes a MIDI clip in the project (each on its own new
 * MIDI track, named after the file) and is kept in Google Drive (LOOPVX/MIDI) so it is there on every device and listed in the Library.
 */
export async function uploadFromDevice(): Promise<void> {
  const { samples, midi, skipped } = await importSamplesFromDevice();
  if (samples.length) {
    setSamples([...getState().samples, ...samples]);
    toast(`${samples.length} Audio-Datei(en) hinzugefügt`);
    const tempos = await autoDetectTempos(samples);
    if (tempos) toast(`Tempo bei ${tempos} Loop(s) automatisch erkannt`);
  }
  for (const file of midi) {
    // No track is passed and none selected on purpose after the first: every file gets its own track.
    dropMidiData(file.name, file.data, undefined, undefined, true);
    try {
      await saveMidiToDrive(file.name, file.data);
    } catch (e) {
      toast(`„${file.name}“ ist im Projekt, aber nicht in Drive: ${errorText(e)}`, 'error');
    }
  }
  if (skipped.length) toast(`Nicht unterstützt: ${skipped.join(', ')} (nur Audio und .mid)`, 'error');
}

export { listMidiFiles };

/** Loads a MIDI file from Drive (LOOPVX/MIDI) into the project. */
export async function loadDriveMidi(file: DriveFile): Promise<void> {
  try {
    dropMidiData(file.name, await readMidiFromDrive(file.id), undefined, undefined, true);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}
