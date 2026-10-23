// Natively the synth's display has no oscilloscope yet (the web build draws one on a <canvas>, LiveScope.web.tsx).
export function LiveScope(_: { trackId: string; color: string; width: number; height: number }) {
  return null;
}
