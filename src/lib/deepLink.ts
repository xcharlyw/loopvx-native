// Links that open a tool of the app directly ("?open=songtext"), e.g. from the Ableton Bridge: "Stil trainieren in der SAMPLEVX-App".

export type LinkTarget = 'songtext' | 'vocals' | 'arranger' | 'notes' | 'packs';
const TARGETS: LinkTarget[] = ['songtext', 'vocals', 'arranger', 'notes', 'packs'];

/** The tool a link asks for (`?open=songtext`), or null. */
export function targetFromSearch(search: string): LinkTarget | null {
  const v = new URLSearchParams(search).get('open')?.toLowerCase() ?? '';
  return (TARGETS as string[]).includes(v) ? (v as LinkTarget) : null;
}

/** The query without `open`, to put back into the address bar ("" when nothing is left). */
export function withoutOpen(search: string): string {
  const p = new URLSearchParams(search);
  p.delete('open');
  const s = p.toString();
  return s ? `?${s}` : '';
}
