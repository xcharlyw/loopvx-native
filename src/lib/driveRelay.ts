import { isHtml } from './driveError';

// Pure helpers for the Drive relay (api/drive-proxy.ts): when a company network blocks googleapis.com, the app sends its Drive requests through
// the app's own server instead. Vercel limits a request and an answer to 4.5 MB, so big files move in chunks.

/** Bytes per downloaded chunk (the answer must stay under 4.5 MB). */
export const DOWNLOAD_CHUNK = 3 * 1024 * 1024;
/** Bytes per uploaded chunk: a multiple of 256 KiB as Drive demands, and under the request limit. */
export const UPLOAD_CHUNK = 2 * 1024 * 1024;
/** A file up to this size goes in one request (multipart); bigger ones use the chunked resumable upload. */
export const RELAY_SINGLE_LIMIT = 3 * 1024 * 1024;

/** True when an answer is not Google's: a web page (a filter's block page) where the API speaks JSON or bytes. */
export function looksBlocked(contentType: string | null, body: string): boolean {
  if (/text\/html/i.test(contentType ?? '')) return true;
  return isHtml(body);
}

/** The pieces of a file for a resumable upload: Content-Range value for each. */
export function uploadChunks(total: number, size = UPLOAD_CHUNK): { start: number; end: number; range: string }[] {
  if (total === 0) return [{ start: 0, end: 0, range: 'bytes */0' }];
  const out: { start: number; end: number; range: string }[] = [];
  for (let start = 0; start < total; start += size) {
    const end = Math.min(start + size, total);
    out.push({ start, end, range: `bytes ${start}-${end - 1}/${total}` });
  }
  return out;
}

/** Where a resumable upload continues after a 308: one past the end of Drive's `Range: bytes=0-N`, or 0 when Drive has nothing yet. */
export function nextOffset(range: string | null): number {
  const m = /bytes=\d+-(\d+)/.exec(range ?? '');
  return m ? Number(m[1]) + 1 : 0;
}

/** The total size from a Content-Range header ("bytes 0-99/1234"), else null. */
export function totalOf(contentRange: string | null): number | null {
  const m = /\/(\d+)\s*$/.exec(contentRange ?? '');
  return m ? Number(m[1]) : null;
}

/** The Range header for download chunk `index`. */
export const downloadRange = (index: number, size = DOWNLOAD_CHUNK) => `bytes=${index * size}-${(index + 1) * size - 1}`;
