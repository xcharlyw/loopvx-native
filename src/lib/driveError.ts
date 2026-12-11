// What to tell the user when Google Drive refuses a request (pure, tested). Google's API answers with JSON; an HTML page instead means
// something between the device and Google answered (Karl at the office PC: "Google Drive 403: <!--# Id: streamingmedia.html …
// <!DOCTYPE HTML PUBLIC …"): a company proxy or web filter, or Google's "unusual traffic" page for a network many people share.
// Showing the raw HTML helped nobody, so the message names the likely cause, the page's title and what to try.

export const isHtml = (body: string) => /^\s*(<!--|<!doctype|<html|<head|<body)/i.test(body) || /<html[\s>]/i.test(body);

/** The readable text of an HTML page: its title and the start of its text, without tags, scripts, styles and comments. */
export function htmlSummary(body: string): { title: string; text: string } {
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const text = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return { title, text: text.slice(0, 160) };
}

/**
 * The file is gone, or this token cannot see it (`drive.file` only covers files the app created or the user opened).
 * An HTML body is a proxy page, not a missing file.
 */
export function driveFileMissing(status: number, body: string): boolean {
  if (isHtml(body)) return false;
  if (status === 404) return true;
  if (status !== 403) return false;
  return /insufficientFilePermissions|insufficientPermissions|"reason"\s*:\s*"notFound"/.test(body);
}

/** The German error message for a failed Drive request. */
export function driveErrorText(status: number, body: string): string {
  if (isHtml(body)) {
    const { title, text } = htmlSummary(body);
    if (/unusual traffic|automated queries|ungewöhnliche[nr]? (daten)?verkehr/i.test(`${title} ${text}`)) {
      return `Google Drive ${status}: Google blockiert gerade Anfragen aus diesem Netzwerk („ungewöhnlicher Datenverkehr“, häufig in Firmennetzen). Später nochmal versuchen oder über ein anderes Netz, z. B. den Handy-Hotspot.`;
    }
    const page = title || text.slice(0, 80);
    return `Google Drive ${status}: Statt Google hat das Netzwerk eine Webseite geschickt${page ? ` („${page}“)` : ''}. Wahrscheinlich blockiert ein Firmen-Proxy oder Webfilter Google Drive. Versuch es über ein anderes Netz (z. B. Handy-Hotspot) oder bitte die IT, googleapis.com und www.googleapis.com freizugeben.`;
  }
  try {
    const message = (JSON.parse(body) as { error?: { message?: string } }).error?.message;
    if (message) return `Google Drive ${status}: ${message}`;
  } catch {
    // not JSON: the plain body below
  }
  return `Google Drive ${status}${body.trim() ? `: ${body.trim().slice(0, 200)}` : ''}`;
}

/**
 * The message for a failed call of the app's own server functions (e.g. api/drive-token). They answer plain text, but on a blocked network
 * the answer may be a proxy's web page, and a platform error may be JSON: neither should be pasted raw into a toast.
 */
export function serverErrorText(status: number, body: string, fallback: string): string {
  if (isHtml(body)) {
    const { title, text } = htmlSummary(body);
    const page = title || text.slice(0, 80);
    return `${fallback}: Statt des SAMPLEVX-Servers hat das Netzwerk eine Webseite geschickt${page ? ` („${page}“)` : ''}. Wahrscheinlich blockiert ein Firmen-Proxy oder Webfilter die Verbindung; versuch es über ein anderes Netz (z. B. Handy-Hotspot).`;
  }
  try {
    const error = (JSON.parse(body) as { error?: string | { message?: string }; message?: string }) ?? {};
    const message = typeof error.error === 'string' ? error.error : error.error?.message ?? error.message;
    if (message) return message;
  } catch {
    // not JSON: the plain text below
  }
  const plain = body.trim().slice(0, 200);
  return plain || `${fallback} (${status})`;
}
