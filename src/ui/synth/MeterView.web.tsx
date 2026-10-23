import { createElement, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { C, mono } from '../../constants/theme';
import { LUFS_TARGETS } from '../../audio/meterMath';
import { Txt } from '../kit';
import { SKIN } from '../skin';
import { MeterReader, fmtDb, type MeterFrame } from './meterReader';

// The Meter device on the web: MiniMeters' look on a <canvas> (30 frames a second through SVG would be too heavy on a phone).
// From top: the loudness read-out (short-term big, momentary, integrated, peak, max, PLR), a bar against the target, the scrolling
// waveform coloured by its bass / mids / highs, and the spectrum with a falling peak line.

const LOW = [255, 77, 61];
const MID = [198, 255, 61];
const HIGH = [61, 200, 255];
const FONT = mono(500).fontFamily as string;
const FRAME_MS = 1000 / 30;

type Column = MeterFrame['column'];

export function MeterView({ deviceId, target, width, compact }: { deviceId: string; target: number; width: number; compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const reader = useRef<MeterReader | null>(null);
  const targetRef = useRef(target);
  targetRef.current = target;
  const height = compact ? 166 : 246;

  useEffect(() => {
    reader.current = new MeterReader(deviceId);
    const columns: Column[] = [];
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < FRAME_MS) return;
      const seconds = (now - last) / 1000;
      last = now;
      const canvas = ref.current;
      const r = reader.current;
      if (!canvas || !r || document.hidden) return;
      const frame = r.read(seconds);
      if (frame.live) columns.push(frame.column);
      while (columns.length > width) columns.shift();
      draw(canvas, frame, columns, width, height, LUFS_TARGETS[Math.round(targetRef.current)] ?? -9);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [deviceId, width, height]);

  return (
    <View style={{ marginBottom: 8 }}>
      {createElement('canvas', { ref, style: { width, height, display: 'block', borderRadius: 6, background: SKIN.slot } })}
      <View style={s.row}>
        <Pressable accessibilityLabel="Messung zurücksetzen" onPress={() => reader.current?.reset()} style={s.reset}>
          <Txt style={s.resetText}>Integriert / Max zurücksetzen</Txt>
        </Pressable>
      </View>
    </View>
  );
}

function draw(canvas: HTMLCanvasElement, f: MeterFrame, columns: Column[], w: number, h: number, target: number) {
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = SKIN.slot;
  g.fillRect(0, 0, w, h);

  // ---- read-out: short-term big on the left, the other values in a grid (label above value)
  const top = 46;
  const color = levelColor(f.shortTerm, target);
  const narrow = w < 300;
  g.textBaseline = 'alphabetic';
  g.fillStyle = color;
  g.font = `600 ${narrow ? 19 : 22}px ${FONT}`;
  g.shadowColor = color;
  g.shadowBlur = 8;
  g.fillText(fmtDb(f.shortTerm), 8, 25);
  g.shadowBlur = 0;
  g.fillStyle = C.dim;
  g.font = `8px ${FONT}`;
  g.fillText('LUFS SHORT', 8, 38);
  const plr = Number.isFinite(f.maxDb) && Number.isFinite(f.integrated) ? f.maxDb - f.integrated : NaN;
  const cells: [string, string][] = [
    ['MOM', fmtDb(f.momentary)],
    ['INT', fmtDb(f.integrated)],
    ['PEAK', fmtDb(f.peakDb)],
    ['MAX', fmtDb(f.maxDb)],
    ['PLR', Number.isFinite(plr) ? plr.toFixed(1) : '–'],
    ['ZIEL', String(target)],
  ];
  const left = narrow ? 76 : 96;
  const perRow = w > 380 ? 6 : 3;
  const cellW = (w - left - 4) / perRow;
  cells.forEach(([label, value], i) => {
    const x = left + (i % perRow) * cellW;
    const y = Math.floor(i / perRow) * 21 + 10;
    g.fillStyle = C.dim;
    g.font = `8px ${FONT}`;
    g.fillText(label, x, y);
    g.fillStyle = label === 'MAX' && f.maxDb > -0.3 ? SKIN.red : label === 'ZIEL' ? SKIN.yellow : C.text;
    g.font = `${narrow ? 10 : 11}px ${FONT}`;
    g.fillText(value, x, y + 11);
  });

  // ---- loudness bar: -30 .. 0 LUFS, short-term fill, momentary tick, target line
  const barY = top + 2;
  const lx = (v: number) => 8 + ((Math.max(-30, Math.min(0, v)) + 30) / 30) * (w - 16);
  g.fillStyle = '#121216';
  g.fillRect(8, barY, w - 16, 6);
  if (Number.isFinite(f.shortTerm)) {
    g.fillStyle = color;
    g.fillRect(8, barY, lx(f.shortTerm) - 8, 6);
  }
  if (Number.isFinite(f.momentary)) {
    g.fillStyle = '#fff';
    g.fillRect(lx(f.momentary) - 1, barY - 1, 2, 8);
  }
  g.fillStyle = SKIN.yellow;
  g.fillRect(lx(target) - 1, barY - 3, 2, 12);

  // ---- waveform
  const waveTop = barY + 12;
  const rest = h - waveTop - 4;
  const waveH = Math.round(rest * 0.42);
  const mid = waveTop + waveH / 2;
  g.fillStyle = '#0d0d11';
  g.fillRect(0, waveTop, w, waveH);
  const start = w - columns.length;
  columns.forEach((c, i) => {
    const [a, b, d] = c.shares;
    g.fillStyle = `rgb(${mix(0, a, b, d)},${mix(1, a, b, d)},${mix(2, a, b, d)})`;
    const amp = Math.min(1, c.peak) * (waveH / 2 - 1);
    g.fillRect(start + i, mid - amp, 1, amp * 2);
  });

  // ---- spectrum
  const specTop = waveTop + waveH + 4;
  const specH = h - specTop - 2;
  const range = { lo: -90, hi: -6 };
  const sy = (db: number) => specTop + specH - ((Math.max(range.lo, Math.min(range.hi, db)) - range.lo) / (range.hi - range.lo)) * specH;
  g.strokeStyle = '#17171c';
  g.lineWidth = 1;
  g.fillStyle = C.dim;
  g.font = `8px ${FONT}`;
  for (const [label, hz] of [['100', 100], ['1k', 1000], ['10k', 10000]] as const) {
    const x = (Math.log(hz / 20) / Math.log(1000)) * w;
    g.beginPath();
    g.moveTo(x, specTop);
    g.lineTo(x, specTop + specH);
    g.stroke();
    g.fillText(label, x + 2, specTop + specH - 2);
  }
  if (f.bands.length) {
    const n = f.bands.length;
    const px = (i: number) => (i / (n - 1)) * w;
    const grad = g.createLinearGradient(0, specTop, 0, specTop + specH);
    grad.addColorStop(0, 'rgba(198,255,61,0.55)');
    grad.addColorStop(1, 'rgba(198,255,61,0.04)');
    g.beginPath();
    g.moveTo(0, specTop + specH);
    f.bands.forEach((v, i) => g.lineTo(px(i), sy(v)));
    g.lineTo(w, specTop + specH);
    g.closePath();
    g.fillStyle = grad;
    g.fill();
    g.beginPath();
    f.bands.forEach((v, i) => (i ? g.lineTo(px(i), sy(v)) : g.moveTo(0, sy(v))));
    g.strokeStyle = C.accent;
    g.lineWidth = 1.4;
    g.stroke();
    g.beginPath();
    f.hold.forEach((v, i) => (i ? g.lineTo(px(i), sy(v)) : g.moveTo(0, sy(v))));
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.lineWidth = 1;
    g.stroke();
  }
  if (!f.live) {
    g.fillStyle = C.muted;
    g.font = `10px ${FONT}`;
    const text = 'Abspielen zum Messen';
    g.fillText(text, (w - g.measureText(text).width) / 2, waveTop + waveH / 2 + 4);
  }
}

const mix = (ch: number, low: number, mid: number, high: number) => {
  const sum = low + mid + high || 1;
  return Math.round((LOW[ch] * low + MID[ch] * mid + HIGH[ch] * high) / sum);
};

/** Lime near the target, yellow above it, red when it is pushed far past; grey-green under it. */
function levelColor(lufs: number, target: number): string {
  if (!Number.isFinite(lufs)) return C.dim;
  if (lufs > target + 3) return SKIN.red;
  if (lufs > target + 1) return SKIN.yellow;
  if (lufs >= target - 2) return C.accent;
  return '#8fb34a';
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4 },
  reset: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5, borderWidth: 1, borderColor: SKIN.edge },
  resetText: { ...mono(), fontSize: 10, color: C.muted },
});
