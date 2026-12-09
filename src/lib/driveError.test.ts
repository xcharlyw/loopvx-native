import { driveErrorText, driveFileMissing, htmlSummary, serverErrorText } from './driveError';

describe('driveErrorText', () => {
  it('a proxy or web filter page (Karl at the office PC) gets a readable hint instead of raw HTML', () => {
    const page = `<!--# Id: streamingmedia.html 114963 2016-03-18 03:20:55Z szhang -->
<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">
<html><head><title>Zugriff verweigert</title><style>body{color:red}</style></head>
<body><h1>Zugriff verweigert</h1><p>Die Kategorie Streaming Media ist gesperrt.</p></body></html>`;
    const text = driveErrorText(403, page);
    expect(text).toMatch(/^Google Drive 403: Statt Google hat das Netzwerk eine Webseite geschickt \(„Zugriff verweigert“\)/);
    expect(text).toMatch(/Firmen-Proxy oder Webfilter/);
    expect(text).not.toMatch(/<|DOCTYPE|szhang/);
  });

  it('a page without a title shows the start of its text', () => {
    expect(driveErrorText(403, '<!DOCTYPE html><html><body><p>Blocked by policy</p></body></html>')).toMatch(/„Blocked by policy“/);
  });

  it("Google's own unusual-traffic page says so", () => {
    const sorry = '<html><head><title>Sorry...</title></head><body>Our systems have detected unusual traffic from your computer network.</body></html>';
    expect(driveErrorText(403, sorry)).toMatch(/ungewöhnlicher Datenverkehr/);
  });

  it("Google's JSON error keeps its message", () => {
    const json = JSON.stringify({ error: { code: 403, message: 'The user does not have sufficient permissions for this file.' } });
    expect(driveErrorText(403, json)).toBe('Google Drive 403: The user does not have sufficient permissions for this file.');
  });

  it('anything else is shown as it is, shortened', () => {
    expect(driveErrorText(500, 'backend error')).toBe('Google Drive 500: backend error');
    expect(driveErrorText(502, '')).toBe('Google Drive 502');
  });
});

describe('driveFileMissing', () => {
  const notFound = JSON.stringify({ error: { code: 404, message: 'File not found: x.', errors: [{ reason: 'notFound' }] } });
  const noAccess = JSON.stringify({
    error: { code: 403, message: 'The user does not have sufficient permissions for this file.', errors: [{ reason: 'insufficientFilePermissions' }] },
  });

  it('is a missing original when the file is gone or drive.file cannot see it', () => {
    expect(driveFileMissing(404, notFound)).toBe(true);
    expect(driveFileMissing(404, '')).toBe(true);
    expect(driveFileMissing(403, noAccess)).toBe(true);
  });

  it('is not a missing file when a proxy page or another error comes back', () => {
    expect(driveFileMissing(403, '<html><title>Zugriff verweigert</title></html>')).toBe(false);
    expect(driveFileMissing(403, JSON.stringify({ error: { message: 'Rate Limit Exceeded' } }))).toBe(false);
    expect(driveFileMissing(500, 'backend error')).toBe(false);
  });
});

describe('htmlSummary', () => {
  it('drops comments, scripts and styles', () => {
    expect(htmlSummary('<!-- x --><html><head><title> A  B </title><script>var a</script></head><body>Hi &amp; bye</body></html>')).toEqual({ title: 'A B', text: 'Hi & bye' });
  });
});

describe('serverErrorText', () => {
  it('keeps the plain text our functions answer', () => {
    expect(serverErrorText(403, 'Nicht freigeschaltet', 'Drive-Anmeldung fehlgeschlagen')).toBe('Nicht freigeschaltet');
  });
  it('reads a JSON error instead of showing the JSON', () => {
    expect(serverErrorText(503, '{"error":"offline"}', 'x')).toBe('offline');
    expect(serverErrorText(500, '{"error":{"code":"500","message":"A server error has occurred"}}', 'x')).toBe('A server error has occurred');
  });
  it('a proxy page names the page instead of dumping HTML', () => {
    const text = serverErrorText(403, '<!DOCTYPE html><html><head><title>Zugriff verweigert</title></head><body>Blocked</body></html>', 'Drive-Anmeldung fehlgeschlagen');
    expect(text).toContain('Zugriff verweigert');
    expect(text).toContain('Handy-Hotspot');
    expect(text).not.toContain('<');
  });
  it('an empty body gives the fallback with the status', () => {
    expect(serverErrorText(502, '  ', 'Drive-Anmeldung fehlgeschlagen')).toBe('Drive-Anmeldung fehlgeschlagen (502)');
  });
});
