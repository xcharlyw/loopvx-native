import { childrenOf, createFile, folder, trash, uploadLarge } from './drive';
import { recordAbletonExport } from './songTextSync';

// The Ableton export (actions.ts exportForAbleton) written into Google Drive as a Live project folder, LOOPVX/Ableton/<name> Project/…,
// instead of a ZIP: with Google Drive for desktop it appears on the Mac, and the LOOPVX Bridge (page "Projekte") opens the .als in Live.

export interface ExportFile {
  path: string;
  data: Uint8Array;
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';
/** Above this a file goes up in resumable pieces (one request is limited in size, a WAV of a whole track is far bigger). */
const LARGE = 4 * 1024 * 1024;

export function mimeOf(name: string): string {
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(name)?.[1] ?? '').toLowerCase();
  return ({ wav: 'audio/wav', mid: 'audio/midi', txt: 'text/plain', als: 'application/octet-stream' } as Record<string, string>)[ext] ?? 'application/octet-stream';
}

/**
 * The folders to create (parents first, relative to the Ableton folder) and where each file goes. Paths use "/"; the first part is the
 * project folder ("Tune Project").
 */
export function drivePlan(files: ExportFile[]): { folders: string[]; files: { parent: string; name: string; file: ExportFile }[] } {
  const folders: string[] = [];
  const seen = new Set<string>();
  const out: { parent: string; name: string; file: ExportFile }[] = [];
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    const name = parts.pop()!;
    for (let i = 1; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (!seen.has(dir)) {
        seen.add(dir);
        folders.push(dir);
      }
    }
    out.push({ parent: parts.join('/'), name, file: f });
  }
  return { folders, files: out };
}

/** Writes the files into LOOPVX/Ableton (an older export of the same project goes to the Drive trash first). Returns the Drive path. */
export async function saveExportToDrive(files: ExportFile[], onFile: (done: number, total: number, name: string) => Promise<void> | void): Promise<string> {
  const plan = drivePlan(files);
  const projectDir = plan.folders[0];
  if (!projectDir) throw new Error('Nichts zu speichern.');
  const root = await folder('root', 'LOOPVX');
  const ableton = await folder('ableton', 'Ableton', root);
  for (const old of (await childrenOf(ableton)).filter((f) => f.mimeType === FOLDER_MIME && f.name === projectDir)) await trash(old.id);
  const ids = new Map<string, string>();
  for (const dir of plan.folders) {
    const parentPath = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
    const parent = parentPath ? ids.get(parentPath)! : ableton;
    const made = await createFile({ name: dir.slice(dir.lastIndexOf('/') + 1), mimeType: FOLDER_MIME, parents: [parent] });
    ids.set(dir, made.id);
  }
  for (const [i, f] of plan.files.entries()) {
    await onFile(i, plan.files.length, f.name);
    const meta = { name: f.name, parents: [ids.get(f.parent)!] };
    const mime = mimeOf(f.name);
    if (f.file.data.byteLength > LARGE) await uploadLarge(meta, f.file.data, mime);
    else await createFile(meta, f.file.data, mime);
  }
  await recordAbletonExport(projectDir, `LOOPVX/Ableton/${projectDir}`);
  return `LOOPVX/Ableton/${projectDir}`;
}
