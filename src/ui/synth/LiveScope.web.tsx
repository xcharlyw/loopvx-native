import { createElement, useEffect, useRef } from 'react';
import { engine } from '../../audio/engine';

// The oscilloscope behind the preset name in the synth's display (web): the waveform the instrument plays right now, the song's
// track output or an auditioned note, triggered on a rising zero crossing so a held note stands still like on a real scope.
// A <canvas> at 30 frames a second; nothing is drawn while the page is hidden.

const FRAME_MS = 1000 / 30;
const N = 1024;

export function LiveScope({ trackId, color, width, height }: { trackId: string; color: string; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const data = new Float32Array(N);
    let raf = 0;
    let last = 0;
    let level = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < FRAME_MS || document.hidden) return;
      last = now;
      const canvas = ref.current;
      if (!canvas || width <= 0) return;
      const peak = engine.instrumentWave(trackId, data);
      // the trace fades out over a few frames when the sound stops, instead of snapping to a flat line
      level = peak > 0.002 ? 1 : level * 0.8;
      draw(canvas, data, peak, level, width, height, color);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [trackId, color, width, height]);
  return createElement('canvas', { ref, style: { position: 'absolute', left: 0, top: 0, width, height, pointerEvents: 'none' } });
}

function draw(canvas: HTMLCanvasElement, data: Float32Array, peak: number, level: number, w: number, h: number, color: string) {
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const mid = h / 2;
  if (level < 0.02) return;
  // trigger: the first rising zero crossing in the first half, then a window of about 400 samples (two cycles of a C3)
  let start = 0;
  for (let i = 1; i < N / 2; i++) {
    if (data[i - 1] <= 0 && data[i] > 0) {
      start = i;
      break;
    }
  }
  const span = Math.min(N - start, 420);
  // scaled to the peak, so quiet and loud sounds both fill the display (a scope's auto-gain)
  const gain = ((h / 2) * 0.72) / Math.max(0.05, peak);
  g.globalAlpha = 0.38 * level;
  g.strokeStyle = color;
  g.lineWidth = 1.6;
  g.shadowColor = color;
  g.shadowBlur = 6;
  g.beginPath();
  for (let i = 0; i < span; i++) {
    const x = (i / (span - 1)) * w;
    const y = mid - data[start + i] * gain;
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.stroke();
  g.globalAlpha = 1;
}
