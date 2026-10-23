import { Fragment } from 'react';
import { View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { C, mono } from '../../constants/theme';
import { envelopeCurve, filterEnvelopeCurve, filterResponse, freqToX, lfoShape, lfoWindow, logFreqs, waveShape, type FilterKind } from '../../audio/scopes';
import { tableFrame } from '../../audio/wavetables';
import type { OscWave } from '../../types';
import { useTint } from './tint';

// The pictures of the synth: what an oscillator, the filter, the envelope and the LFO do, drawn live from the
// current settings (the maths lives in audio/scopes.ts and is tested against the real filter).

export const GRID = '#1a2128';
const BG = '#0f1317';

/** Frame and background shared by all scopes: a recessed display with a faint grid, like a plugin's screen. */
export function Frame({ width, height, children, id, color = C.accent }: { width: number; height: number; children: React.ReactNode; id: string; color?: string }) {
  const cols = Math.max(2, Math.round(width / 40));
  return (
    <View style={{ width, height, borderRadius: 4, overflow: 'hidden', borderWidth: 1, borderColor: '#0a0d10', backgroundColor: BG }}>
      <Svg width={width} height={height}>
        {Array.from({ length: cols - 1 }, (_, i) => (
          <Line key={`gx${i}`} x1={((i + 1) / cols) * width} y1={0} x2={((i + 1) / cols) * width} y2={height} stroke="#151b21" strokeWidth={1} />
        ))}
        {[0.25, 0.5, 0.75].map((f) => (
          <Line key={`gy${f}`} x1={0} y1={f * height} x2={width} y2={f * height} stroke="#151b21" strokeWidth={1} />
        ))}
        <Defs>
          <LinearGradient id={fillId(id, color)} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity="0.2" />
            <Stop offset="1" stopColor={color} stopOpacity="0.02" />
          </LinearGradient>
        </Defs>
        {children}
      </Svg>
    </View>
  );
}

/** The id of a scope's fill gradient: SVG ids are global on the web, so two scopes in different colours need different ids. */
export const fillId = (id: string, color: string) => `g-${id}-${color.replace(/[^0-9a-z]/gi, '')}`;

export const line = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');

/** One oscillator: its wave, with faint copies for the unison voices (spread of phase, not of pitch: just a picture). */
export function WaveScope({ wave, unison = 1, spread = 0, width, height = 64, color: colorProp }: { wave: OscWave; unison?: number; spread?: number; width: number; height?: number; color?: string }) {
  const tint = useTint();
  const color = colorProp ?? tint;
  const n = 96;
  const pad = 8;
  // two cycles side by side, like a wavetable view
  const draw = (phase: number) => {
    const one = waveShape(wave, n, phase);
    return line([...one, ...one, one[0]].map((v, i, all) => [(i / (all.length - 1)) * width, height / 2 - v * (height / 2 - pad)] as [number, number]));
  };
  const copies = Math.min(6, Math.max(0, unison - 1));
  return (
    <Frame color={color} width={width} height={height} id="wave">
      <Line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke={GRID} strokeWidth={1} />
      {Array.from({ length: copies }, (_, i) => {
        const off = ((i % 2 ? 1 : -1) * (Math.floor(i / 2) + 1) * Math.min(100, spread)) / 700;
        return <Path key={i} d={draw(off)} stroke={color} strokeOpacity={0.22} strokeWidth={1.4} fill="none" />;
      })}
      <Path d={draw(0)} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
    </Frame>
  );
}

/** The filter's response curve, the way it really sounds, with the cutoff marked and the envelope's start as a dashed ghost. */
export function FilterScope({ type, cutoff, resonance, envOctaves = 0, width, height = 112, color: colorProp }: { type: FilterKind; cutoff: number; resonance: number; envOctaves?: number; width: number; height?: number; color?: string }) {
  const tint = useTint();
  const color = colorProp ?? tint;
  const freqs = logFreqs(120);
  const dbRange = 24;
  const y = (db: number) => height / 2 - (Math.max(-dbRange, Math.min(dbRange, db)) / dbRange) * (height / 2 - 6);
  const curve = (c: number) => filterResponse(type, c, resonance, freqs).map((db, i) => [(i / (freqs.length - 1)) * width, y(db)] as [number, number]);
  const main = curve(cutoff);
  const area = `${line(main)} L ${width} ${height} L 0 ${height} Z`;
  const ghostCut = Math.min(20000, cutoff * Math.pow(2, envOctaves));
  const cx = freqToX(cutoff) * width;
  return (
    <Frame color={color} width={width} height={height} id="filter">
      {[100, 1000, 10000].map((f) => (
        <Line key={f} x1={freqToX(f) * width} y1={0} x2={freqToX(f) * width} y2={height} stroke={GRID} strokeWidth={1} />
      ))}
      <Line x1={0} y1={y(0)} x2={width} y2={y(0)} stroke={GRID} strokeWidth={1} />
      {[['100', 100], ['1k', 1000], ['10k', 10000]].map(([t, f]) => (
        <SvgText key={t} x={freqToX(f as number) * width + 3} y={height - 4} fill={C.dim} fontSize={8} fontFamily={mono().fontFamily}>
          {t}
        </SvgText>
      ))}
      {envOctaves > 0.05 && <Path d={line(curve(ghostCut))} stroke={color} strokeOpacity={0.35} strokeWidth={1.4} strokeDasharray="4 3" fill="none" />}
      <Path d={area} fill={`url(#${fillId('filter', color)})`} />
      <Path d={line(main)} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
      <Line x1={cx} y1={0} x2={cx} y2={height} stroke={color} strokeOpacity={0.5} strokeWidth={1} />
    </Frame>
  );
}

/** The amplitude envelope: attack, decay, the sustain plateau until the key is released, and the release. */
export function EnvScope({ attack, decay, sustain, release, width, height = 96, color: colorProp }: { attack: number; decay: number; sustain: number; release: number; width: number; height?: number; color?: string }) {
  const tint = useTint();
  const color = colorProp ?? tint;
  const hold = Math.max(0.4, attack + decay + 0.35);
  const { points, total, holdAt } = envelopeCurve({ attack, decay, sustain, release }, hold);
  const pad = 8;
  const x = (t: number) => (t / total) * (width - 2 * pad) + pad;
  const y = (v: number) => height - pad - v * (height - 2 * pad);
  const path = line(points.map((p) => [x(p.t), y(p.v)] as [number, number]));
  return (
    <Frame color={color} width={width} height={height} id="env">
      <Line x1={x(holdAt)} y1={4} x2={x(holdAt)} y2={height - 4} stroke={C.dim} strokeDasharray="3 3" strokeWidth={1} />
      <Path d={`${path} L ${x(total)} ${y(0)} L ${x(0)} ${y(0)} Z`} fill={`url(#${fillId('env', color)})`} />
      <Path d={path} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
      <SvgText x={x(holdAt) + 4} y={12} fill={C.dim} fontSize={8} fontFamily={mono().fontFamily}>
        Taste los
      </SvgText>
    </Frame>
  );
}

/** The filter envelope: the cutoff falling from its raised start back to the resting value. */
export function FilterEnvMini({ cutoff, octaves, decay, width, height = 44, color: colorProp }: { cutoff: number; octaves: number; decay: number; width: number; height?: number; color?: string }) {
  const tint = useTint();
  const color = colorProp ?? tint;
  const pts = filterEnvelopeCurve(cutoff, octaves, decay, 40);
  const pad = 6;
  const path = line(pts.map((p, i) => [(i / (pts.length - 1)) * (width - 2 * pad) + pad, height - pad - p.x * (height - 2 * pad)] as [number, number]));
  return (
    <Frame color={color} width={width} height={height} id="fenv">
      <Path d={path} stroke={color} strokeWidth={2} fill="none" />
    </Frame>
  );
}

/** The LFO over whole bars in its shape (default sine), as tall as its depth. */
export function LfoScope({ rate, depth, width, height = 64, color: colorProp, wave }: { rate: number; depth: number; width: number; height?: number; color?: string; wave?: OscWave }) {
  const tint = useTint();
  const color = colorProp ?? tint;
  const { bars, cycles } = lfoWindow(rate);
  const n = 320;
  const shape = wave && wave !== 'sine' ? Array.from({ length: n }, (_, i) => waveShape(wave, 1, ((i / (n - 1)) * cycles) % 1)[0]) : lfoShape(n, cycles);
  const amp = (height / 2 - 8) * Math.max(0.05, depth);
  const path = line(shape.map((v, i) => [(i / (n - 1)) * width, height / 2 - v * amp] as [number, number]));
  return (
    <Frame color={color} width={width} height={height} id="lfo">
      <Line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke={GRID} strokeWidth={1} />
      {Array.from({ length: bars - 1 }, (_, i) => (
        <Line key={i} x1={((i + 1) / bars) * width} y1={0} x2={((i + 1) / bars) * width} y2={height} stroke={GRID} strokeWidth={1} strokeDasharray="3 3" />
      ))}
      {rate > 0 && <Path d={path} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />}
      <SvgText x={6} y={height - 5} fill={C.dim} fontSize={8} fontFamily={mono().fontFamily}>
        {bars === 1 ? '1 Takt' : `${bars} Takte`}
      </SvgText>
    </Frame>
  );
}

/** A tiny wave glyph for the wave selector buttons. */
export function WaveGlyph({ wave, color, size = 28 }: { wave: OscWave; color: string; size?: number }) {
  const n = 40;
  const d = line(waveShape(wave, n).map((v, i) => [(i / (n - 1)) * (size - 6) + 3, size / 2 - v * (size / 2 - 7)] as [number, number]));
  return (
    <Svg width={size} height={size}>
      <Path d={d} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
    </Svg>
  );
}

/**
 * A wavetable as a stack of frames, drawn back to front with hidden lines (every frame fills the area below its line, so
 * the ones behind show only above it, like the ridge view of a wavetable synth). The position axis goes up the picture;
 * the frame at `pos` is the bold one in the accent colour.
 */
export function TableScope({ table, pos, width, height = 110, color: colorProp }: { table: string; pos: number; width: number; height?: number; color?: string }) {
  const tint = useTint();
  const color = colorProp ?? tint;
  const n = 96;
  const steps = 20;
  const pad = 6;
  const rise = height - 44;
  const base = (p: number) => height - pad - 14 - p * rise;
  const draw = (p: number, amp: number) => line(tableFrame(table, p, n).map((v, i) => [(i / (n - 1)) * width, base(p) - v * amp] as [number, number]));
  const closed = (d: string) => `${d} L ${width} ${height} L 0 ${height} Z`;
  const ps = Array.from({ length: steps }, (_, i) => i / (steps - 1));
  const behind = ps.filter((p) => p > pos).reverse();
  const front = ps.filter((p) => p <= pos).reverse();
  const stack = (p: number) => {
    const d = draw(p, 12);
    return (
      <Fragment key={p}>
        <Path d={closed(d)} fill={BG} />
        <Path d={d} stroke="#a9a9b6" strokeOpacity={0.22 + 0.5 * (1 - p)} strokeWidth={1} fill="none" />
      </Fragment>
    );
  };
  const active = draw(pos, 16);
  return (
    <Frame color={color} width={width} height={height} id="table">
      {behind.map(stack)}
      <Path d={closed(active)} fill={BG} />
      <Path d={active} stroke={color} strokeWidth={2.2} fill="none" strokeLinejoin="round" />
      {front.filter((p) => p < pos).map(stack)}
      <Line x1={0} y1={base(pos)} x2={6} y2={base(pos)} stroke={color} strokeWidth={2} />
    </Frame>
  );
}

/**
 * The oscillator display of a wavetable synth (Serum's 3D view): the frames of the table drawn in perspective, back to front, each hiding
 * the ones behind it, the frame at `pos` bright with a glow fill. A basic wave is drawn the same way, its one frame extruded into depth.
 */
export function Wavetable3D({ table, wave, pos, width, height, color = C.accent, dim }: { table?: string; wave: OscWave; pos: number; width: number; height: number; color?: string; dim?: boolean }) {
  const n = 72;
  const steps = table ? 22 : 10;
  const depthX = width * 0.2;
  const depthY = height * 0.36;
  const left = 8;
  const span = width - depthX - 2 * left;
  const amp = (height - depthY) * 0.36;
  const frame = (p: number) => (table ? tableFrame(table, p, n) : waveShape(wave, n));
  const at = (p: number) => ({ x: left + p * depthX, y: height - 12 - amp - p * depthY, w: span * (1 - p * 0.12) });
  const path = (p: number) => {
    const { x, y, w } = at(p);
    return line(frame(p).map((v, i) => [x + (i / (n - 1)) * w, y - v * amp] as [number, number]));
  };
  const closed = (p: number, d: string) => {
    const { x, y, w } = at(p);
    return `${d} L ${x + w} ${y + amp + 6} L ${x} ${y + amp + 6} Z`;
  };
  const ps = Array.from({ length: steps }, (_, i) => i / (steps - 1));
  const p0 = table ? Math.max(0, Math.min(1, pos)) : 0;
  const active = path(p0);
  const fillId = `wt3d-${color.replace(/[^0-9a-z]/gi, '')}`;
  const { x: ax, y: ay, w: aw } = at(p0);
  return (
    <View style={{ width, height, borderRadius: 4, overflow: 'hidden', borderWidth: 1, borderColor: '#0a0d10', backgroundColor: BG, opacity: dim ? 0.45 : 1 }}>
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity="0.45" />
            <Stop offset="1" stopColor={color} stopOpacity="0.04" />
          </LinearGradient>
        </Defs>
        {/* the floor of the view: the depth axis */}
        <Line x1={left} y1={height - 12} x2={left + depthX} y2={height - 12 - depthY} stroke="#1d252c" strokeWidth={1} />
        <Line x1={left + span} y1={height - 12} x2={left + depthX + span * 0.88} y2={height - 12 - depthY} stroke="#1d252c" strokeWidth={1} />
        {[...ps].reverse().map((p) => {
          const d = path(p);
          const near = Math.abs(p - p0) < 0.5 / steps;
          if (near) return null;
          return (
            <Fragment key={p}>
              <Path d={closed(p, d)} fill={BG} fillOpacity={0.88} />
              <Path d={d} stroke={color} strokeOpacity={0.16 + 0.32 * (1 - p)} strokeWidth={1} fill="none" />
            </Fragment>
          );
        })}
        <Path d={`${active} L ${ax + aw} ${ay + amp} L ${ax} ${ay + amp} Z`} fill={`url(#${fillId})`} />
        <Path d={active} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
