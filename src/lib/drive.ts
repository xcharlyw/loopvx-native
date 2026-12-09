import { driveErrorText, driveFileMissing, serverErrorText } from './driveError';
import { DOWNLOAD_CHUNK, RELAY_SINGLE_LIMIT, UPLOAD_CHUNK, downloadRange, looksBlocked, nextOffset, totalOf } from './driveRelay';
import { DRIVE_PROXY_ENDPOINT, DRIVE_TOKEN_ENDPOINT, GOOGLE_APP_ID } from '../config';
import { pickerAppId } from './googleAppId';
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

/** Drive access is missing or was revoked: the fix is connecting Google Drive again. */
export class DriveAuthError extends Error {
  constructor(message = '') {
    super(message);
    // `Error` does not set `name` from the subclass, so `error.name === 'DriveAuthError'` would otherwise stay `'Error'`.
    this.name = 'DriveAuthError';
  }
}

/** A Drive request failed. `missing` means the file is gone or this token cannot see it. */
export class DriveRequestError extends Error {
  readonly status: number;
  readonly missing: boolean;
  constructor(message: string, status: number, missing: boolean) {
    super(message);
    this.name = 'DriveRequestError';
    this.status = status;
    this.missing = missing;
  }
}

let cached: { token: string; expires: number; scope: string; appId: string | null } | null = null;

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
  if (res.status === 401) throw new DriveAuthError(serverErrorText(401, await res.text(), 'Bitte Google Drive neu verbinden'));
  if (!res.ok) throw new Error(serverErrorText(res.status, await res.text(), 'Drive-Anmeldung fehlgeschlagen'));
  const json = (await res.json()) as { accessToken: string; expiresIn: number; scope?: string; appId?: string };
  cached = { token: json.accessToken, expires: Date.now() + json.expiresIn * 1000, scope: json.scope ?? '', appId: json.appId ?? null };
  return cached.token;
}

/**
 * The Cloud project number for the Google Picker. `EXPO_PUBLIC_GOOGLE_APP_ID` wins; otherwise the number
 * `api/drive-token` derived from the OAuth client id.
 */
export async function drivePickerAppId(): Promise<string | null> {
  const override = pickerAppId(GOOGLE_APP_ID, null);
  if (override) return override;
  try {
    await accessToken();
    return pickerAppId(null, cached?.appId);
  } catch {
    return null;
  }
}

/** The scope string `api/drive-token` returned for the stored refresh token, or null when Drive is not connected. */
export async function driveGrantedScope(): Promise<string | null> {
  try {
    await accessToken();
    return cached?.scope ?? '';
  } catch {
    return null;
  }
}

// The relay (Karl at the office PC: a company web filter answers instead of Google): when a direct request to googleapis.com gets a web page
// or no answer at all, this device sends its Drive requests through api/drive-proxy for the rest of the session.
let viaRelay = false;
/** A Drive request has been answered on this network, so the route (direct or relay) is known. */
let reached = false;

/** True while Drive requests go through the app's server because the network blocks Google. */
export const driveViaRelay = () => viaRelay;

/**
 * A request found the network blocked but is too big to repeat through the relay in one piece (Vercel's 4.5 MB): the caller redoes it in
 * chunks. Karl's office filter let small metadata requests through and blocked media, so the first big transfer is often the one that finds out.
 */
class RelaySwitched extends Error {}

async function relayFetch(url: string, init: RequestInit): Promise<Response> {
  const session = await getSession();
  if (!session) throw new DriveAuthError('Google Drive ist nicht verbunden');
  const { Authorization, ...rest } = (init.headers ?? {}) as Record<string, string>;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.access_token}`,
    'X-Drive-Url': url,
    'X-Drive-Method': init.method ?? 'GET',
    'X-Drive-Headers': JSON.stringify(rest),
  };
  if (Authorization) headers['X-Drive-Token'] = Authorization.replace(/^Bearer\s+/i, '');
  let res: Response;
  try {
    res = await fetch(DRIVE_PROXY_ENDPOINT, { method: 'POST', headers, body: init.body });
  } catch (e) {
    if (e instanceof TypeError) {
      // Offline, not blocked: try directly again next time, and probe the route again before a big download.
      viaRelay = false;
      reached = false;
    }
    throw e;
  }
  const status = Number(res.headers.get('x-drive-status'));
  // No Google status: the relay itself refused (not signed in, not allowed) or something in between answered.
  if (!status) {
    const text = serverErrorText(res.status, await res.text().catch(() => ''), 'Drive-Umleitung fehlgeschlagen');
    throw res.status === 401 ? new DriveAuthError(text) : new Error(text);
  }
  const out = new Headers();
  for (const [from, to] of [['content-type', 'Content-Type'], ['x-drive-location', 'Location'], ['x-drive-content-range', 'Content-Range'], ['x-drive-range', 'Range']] as const) {
    const v = res.headers.get(from);
    if (v) out.set(to, v);
  }
  return new Response([204, 205, 304].includes(status) ? null : await res.arrayBuffer(), { status, headers: out });
}

/**
 * fetch for Google Drive: direct first, through the relay once the network proves to block Google. `large`: the request or its answer may
 * be over the relay's limit, so a switch throws `RelaySwitched` for the caller to redo it in chunks instead of relaying it whole.
 */
async function driveFetch(url: string, init: RequestInit, large = false): Promise<Response> {
  if (viaRelay) return relayFetch(url, init);
  const switchToRelay = () => {
    viaRelay = true;
    if (large) throw new RelaySwitched();
    return relayFetch(url, init);
  };
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return switchToRelay(); // a filter that drops the connection or leaves out the CORS headers shows up as a TypeError
  }
  const type = res.headers.get('content-type');
  if (!res.ok || /text\/html/i.test(type ?? '')) {
    const body = await res.clone().text().catch(() => '');
    if (looksBlocked(type, body)) return switchToRelay();
  }
  return res;
}

async function call(url: string, init: RequestInit = {}, retried = false, large = false): Promise<Response> {
  const token = await accessToken();
  const res = await driveFetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } }, large);
  if (res.status === 401 && !retried) {
    cached = null;
    return call(url, init, true, large);
  }
  if (res.ok) {
    reached = true;
    return res;
  }
  const body = await res.text().catch(() => '');
  if (res.status === 401) throw new DriveAuthError('Google-Drive-Zugriff abgelaufen, bitte Google Drive neu verbinden');
  if (/accessNotConfigured|has not been used|is disabled/i.test(body)) {
    throw new Error('Die Google-Drive-API ist im Google-Cloud-Projekt noch nicht aktiviert.');
  }
  throw new DriveRequestError(driveErrorText(res.status, body), res.status, driveFileMissing(res.status, body));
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
  const big = data.length > RELAY_SINGLE_LIMIT;
  if (viaRelay && big) return uploadLarge(meta, data, mimeType);
  const { body, contentType } = multipartBody(meta, data, mimeType);
  try {
    const res = await call(
      `${UPLOAD}/files?uploadType=multipart&fields=id,name,appProperties`,
      { method: 'POST', headers: { 'Content-Type': contentType }, body: body as unknown as BodyInit },
      false,
      big,
    );
    return (await res.json()) as DriveFile;
  } catch (e) {
    if (e instanceof RelaySwitched) return uploadLarge(meta, data, mimeType);
    throw e;
  }
}

/**
 * A copy made inside Drive: no bytes pass through this device.
 * With `drive.file` this only works for a file the app created or the user opened (Google Picker).
 * Callers upload the local bytes when it fails, and treat a missing original as missing rather than a hard error.
 */
export async function copyFile(fileId: string, meta: DriveMeta): Promise<DriveFile> {
  const res = await call(`${API}/files/${encodeURIComponent(fileId)}/copy?fields=id,name,appProperties`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  });
  return (await res.json()) as DriveFile;
}

/** A file of any size (multipart stops at 5 MB): a resumable session, then the bytes in one go (through the relay: in chunks under its 4.5 MB limit). */
export async function uploadLarge(meta: DriveMeta, data: Uint8Array, mimeType: string): Promise<DriveFile> {
  const start = await call(`${UPLOAD}/files?uploadType=resumable&fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType },
    body: JSON.stringify(meta),
  });
  const session = start.headers.get('location');
  if (!session) throw new Error('Google Drive hat keine Upload-Adresse geliefert');
  // Direct: the bytes in one go. Through the relay (known now, or found out by this very PUT): pieces, each continuing where Drive's
  // 308 `Range` says it has the bytes up to (it may keep less than was sent).
  let offset = 0;
  let stalls = 0;
  for (;;) {
    const relay = viaRelay;
    const end = relay ? Math.min(offset + UPLOAD_CHUNK, data.length) : data.length;
    const range = data.length === 0 ? 'bytes */0' : `bytes ${offset}-${end - 1}/${data.length}`;
    let put: Response;
    try {
      put = await driveFetch(
        session,
        { method: 'PUT', headers: { 'Content-Type': mimeType, ...(relay || offset ? { 'Content-Range': range } : {}) }, body: data.subarray(offset, end) as unknown as BodyInit },
        !relay,
      );
    } catch (e) {
      if (e instanceof RelaySwitched) continue; // blocked: the same session, now in pieces through the relay
      throw e;
    }
    if (put.status === 308) {
      const next = nextOffset(put.headers.get('range'));
      stalls = next > offset ? 0 : stalls + 1;
      if (stalls > 3) throw new Error('Google Drive nimmt den Upload nicht weiter an');
      offset = next;
      continue;
    }
    if (!put.ok) throw new Error(driveErrorText(put.status, await put.text().catch(() => '')));
    return (await put.json()) as DriveFile;
  }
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
  const url = `${API}/files/${encodeURIComponent(fileId)}?alt=media`;
  // Until one request got through, a small one finds out whether this network blocks Google.
  if (!reached) await call(`${API}/files/${encodeURIComponent(fileId)}?fields=id`);
  if (!viaRelay) {
    try {
      return (await call(url, {}, false, true)).arrayBuffer();
    } catch (e) {
      // The filter let the small request through but blocked the media: redo it in pieces below.
      if (!(e instanceof RelaySwitched)) throw e;
    }
  }
  // Through the relay an answer may be 4.5 MB at most: Range pieces, stitched together. The size first: an empty file answers a Range with 416.
  const sized = (await (await call(`${API}/files/${encodeURIComponent(fileId)}?fields=size`)).json()) as { size?: string };
  if (sized.size === '0') return new ArrayBuffer(0);
  const parts: Uint8Array[] = [];
  let total = sized.size ? Number(sized.size) : Infinity;
  for (let i = 0; i * DOWNLOAD_CHUNK < total; i++) {
    const res = await call(url, { headers: { Range: downloadRange(i) } });
    const part = new Uint8Array(await res.arrayBuffer());
    parts.push(part);
    if (res.status === 200) break; // Drive ignored the range and sent everything
    total = totalOf(res.headers.get('content-range')) ?? (part.length < DOWNLOAD_CHUNK ? 0 : total);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out.buffer;
}

/** Move to the Drive trash (recoverable for 30 days), never a hard delete. */
export async function trash(fileId: string): Promise<void> {
  await updateFile(fileId, { trashed: true });
}
