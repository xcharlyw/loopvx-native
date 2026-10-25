import { driveErrorText } from './driveError';
import { DRIVE_TOKEN_ENDPOINT } from '../config';
import { COMPUTERS_ID, SHARED_ID, computerFolders } from './driveImport';
import { getGoogleRefreshToken, getSession } from './supabase';

// Google Drive REST v3, limited to files this app created (drive.file scope).

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveFile {
  id: string;
  name: string;
  mimeType?: string;
  parents?: string[];
  /** Bytes, as a string (Drive's way). */
  size?: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

export interface DriveMeta {
  name?: string;
  mimeType?: string;
  parents?: string[];
  /** Private key/value pairs only this app sees; each key + value must stay under 124 bytes. */
  appProperties?: Record<string, string>;
  trashed?: boolean;
}

/** Drive access is missing or was revoked: the fix is signing in with Google again. */
export class DriveAuthError extends Error {}

let cached: { token: string; expires: number; scope: string } | null = null;

export async function driveLinked(): Promise<boolean> {
  return Boolean((await getGoogleRefreshToken()) && (await getSession()));
}

export function forgetDriveToken() {
  cached = null;
}

/** A short-lived Drive access token (a server function that works in the user's Drive gets it). */
export const driveAccessToken = () => accessToken();

async function accessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const [refreshToken, session] = await Promise.all([getGoogleRefreshToken(), getSession()]);
  if (!refreshToken || !session) throw new DriveAuthError('Google Drive ist nicht verbunden');
  const res = await fetch(DRIVE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ refreshToken }),
  });
  if (res.status === 401) throw new DriveAuthError((await res.text()) || 'Bitte neu mit Google anmelden');
  if (!res.ok) throw new Error((await res.text()) || `Drive-Anmeldung fehlgeschlagen (${res.status})`);
  const json = (await res.json()) as { accessToken: string; expiresIn: number; scope?: string };
  cached = { token: json.accessToken, expires: Date.now() + json.expiresIn * 1000, scope: json.scope ?? '' };
  return cached.token;
}

/** True when the user granted read access to their whole Drive (needed to import loops from existing folders). */
export async function driveCanRead(): Promise<boolean> {
  await accessToken();
  return /drive\.readonly/.test(cached?.scope ?? '');
}

async function call(url: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const token = await accessToken();
  const res = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
  if (res.status === 401 && !retried) {
    cached = null;
    return call(url, init, true);
  }
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  if (res.status === 401) throw new DriveAuthError('Google-Drive-Zugriff abgelaufen, bitte neu mit Google anmelden');
  if (/accessNotConfigured|has not been used|is disabled/i.test(body)) {
    throw new Error('Die Google-Drive-API ist im Google-Cloud-Projekt noch nicht aktiviert.');
  }
  throw new Error(driveErrorText(res.status, body));
}

const escapeQ = (v: string) => v.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/** Files matching a Drive query (all pages), with their app properties. */
export async function listFiles(q: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({ q: `${q} and trashed = false`, fields: 'nextPageToken, files(id, name, mimeType, parents, size, modifiedTime, appProperties)', pageSize: '1000', spaces: 'drive' });
    if (pageToken) params.set('pageToken', pageToken);
    const json = (await (await call(`${API}/files?${params}`)).json()) as { files: DriveFile[]; nextPageToken?: string };
    out.push(...json.files);
    pageToken = json.nextPageToken ?? '';
  } while (pageToken);
  return out;
}

export function childrenOf(folderId: string): Promise<DriveFile[]> {
  return listFiles(`'${escapeQ(folderId)}' in parents`);
}

/** What the import browser shows inside a folder or one of the virtual places (computers, shared with me). */
export async function browseChildren(id: string): Promise<DriveFile[]> {
  if (id === COMPUTERS_ID) return computerFolders(await listFiles(`mimeType = '${FOLDER_MIME}' and 'me' in owners`));
  if (id === SHARED_ID) return listFiles('sharedWithMe = true');
  return childrenOf(id);
}

/** Name and (first) parent of one Drive file or folder; null when it cannot be read (no access, deleted). */
export async function folderInfo(id: string): Promise<{ name: string; parent?: string } | null> {
  try {
    const json = (await (await call(`${API}/files/${encodeURIComponent(id)}?fields=name,parents`)).json()) as { name: string; parents?: string[] };
    return { name: json.name, parent: json.parents?.[0] };
  } catch (e) {
    if (e instanceof DriveAuthError) throw e;
    return null;
  }
}

/** Audio and folders anywhere in Drive whose name contains `text` (needs the read scope). */
export function searchByName(text: string): Promise<DriveFile[]> {
  return listFiles(`name contains '${escapeQ(text)}' and mimeType != 'application/vnd.google-apps.shortcut'`);
}

/** The app's folder for `role`, created on first use. Found by app property, so renaming it in Drive is fine. */
export async function folder(role: string, name: string, parent?: string): Promise<string> {
  const found = await listFiles(`mimeType = '${FOLDER_MIME}' and appProperties has { key='loopvx' and value='${escapeQ(role)}' }`);
  if (found[0]) return found[0].id;
  const created = await createFile({ name, mimeType: FOLDER_MIME, parents: parent ? [parent] : undefined, appProperties: { loopvx: role } });
  return created.id;
}

/** One request with metadata and content, so Drive never holds a file without its data. */
export function multipartBody(meta: DriveMeta, data: Uint8Array, mimeType: string, boundary = `loopvx${Math.random().toString(36).slice(2)}`) {
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
  );
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + data.length + tail.length);
  body.set(head, 0);
  body.set(data, head.length);
  body.set(tail, head.length + data.length);
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

export async function createFile(meta: DriveMeta, data?: Uint8Array, mimeType = 'application/octet-stream'): Promise<DriveFile> {
  if (!data) {
    const res = await call(`${API}/files?fields=id,name,appProperties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta),
    });
    return (await res.json()) as DriveFile;
  }
  const { body, contentType } = multipartBody(meta, data, mimeType);
  const res = await call(`${UPLOAD}/files?uploadType=multipart&fields=id,name,appProperties`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: body as unknown as BodyInit,
  });
  return (await res.json()) as DriveFile;
}

/** A copy made inside Drive: no bytes pass through this device. Needs read access to the original (drive.readonly). */
export async function copyFile(fileId: string, meta: DriveMeta): Promise<DriveFile> {
  const res = await call(`${API}/files/${encodeURIComponent(fileId)}/copy?fields=id,name,appProperties`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  });
  return (await res.json()) as DriveFile;
}

/** A file of any size (multipart stops at 5 MB): a resumable session, then the bytes in one go. */
export async function uploadLarge(meta: DriveMeta, data: Uint8Array, mimeType: string): Promise<DriveFile> {
  const start = await call(`${UPLOAD}/files?uploadType=resumable&fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType },
    body: JSON.stringify(meta),
  });
  const session = start.headers.get('location');
  if (!session) throw new Error('Google Drive hat keine Upload-Adresse geliefert');
  const put = await fetch(session, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: data as unknown as BodyInit });
  if (!put.ok) throw new Error(driveErrorText(put.status, await put.text().catch(() => '')));
  return (await put.json()) as DriveFile;
}

/** Change metadata, and the content too when `data` is given. */
export async function updateFile(fileId: string, meta: DriveMeta, data?: Uint8Array, mimeType = 'application/octet-stream'): Promise<void> {
  const id = encodeURIComponent(fileId);
  if (!data) {
    await call(`${API}/files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) });
    return;
  }
  const { body, contentType } = multipartBody(meta, data, mimeType);
  await call(`${UPLOAD}/files/${id}?uploadType=multipart`, { method: 'PATCH', headers: { 'Content-Type': contentType }, body: body as unknown as BodyInit });
}

export async function download(fileId: string): Promise<ArrayBuffer> {
  return (await call(`${API}/files/${encodeURIComponent(fileId)}?alt=media`)).arrayBuffer();
}

/** Move to the Drive trash (recoverable for 30 days), never a hard delete. */
export async function trash(fileId: string): Promise<void> {
  await updateFile(fileId, { trashed: true });
}
