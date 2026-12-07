import { type ReactNode, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { MAX_MODS, MOD_SOURCES, MOD_TARGETS } from '../../audio/synth';
import { TABLES, tableById } from '../../audio/wavetables';
import { C, cond, mono } from '../../constants/theme';
import { LFO_RATES, lfoRateLabel, modRings, rateAt, rateIndex, synthLayout } from '../../lib/synthView';
import type { ModSlot, ModSource, ModTarget, OscWave, SynthSettings } from '../../types';
import { useDrag, web } from '../drag';
import { Txt } from '../kit';
import { Knob as BaseKnob } from './Knob';
import { EnvScope, FilterScope, LfoScope, WaveGlyph, Wavetable3D } from './Scopes';
import { SERUM, Tint, alpha, useTint } from './tint';

// The synth page, laid out like Serum 2 (Karl's favourite synth) with only the controls that matter. A wide window shows it as one plugin
// screen: SUB | OSC A | OSC B | NOISE | FILTER on top (each oscillator with Serum's 3D wavetable view, its source bar and number boxes),
// below them ENV | LFO | ENGINE (engine ALT / NEU, glide, drive); the mod matrix is its own page (the MATRIX tab of the header). Narrower windows stack the same panels,
// a phone switches between OSC / FILTER / MOD. Modulated knobs (cutoff, resonance, wavetable positions) carry a white ring showing the sweep.

/** Every knob of this page wears the plugin skin. */
const Knob = (p: React.ComponentProps<typeof BaseKnob>) => <BaseKnob skin="synth" size={46} width={58} {...p} />;
const WAVES: OscWave[] = ['sawtooth', 'square', 'triangle', 'sine'];
const WAVE_NAMES: Record<OscWave, string> = { sawtooth: 'Saw', square: 'Square', triangle: 'Triangle', sine: 'Sine' };
/** Everything an oscillator can play, in the order the arrows step through: the four basic waves, then the wavetables. */
export const SOURCES = [...WAVES.map((w) => ({ key: `w:${w}`, label: WAVE_NAMES[w] })), ...TABLES.map((t) => ({ key: `t:${t.id}`, label: t.label }))];
export const sourceKey = (table: string | undefined, wave: OscWave) => (table ? `t:${table}` : `w:${wave}`);

const PCT = (v: number) => `${Math.round(v * 100)} %`;
const CT = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)} ct`;
const SIGNED = (v: number) => (v > 0 ? `+${Math.round(v)}` : String(Math.round(v)));
const HZ = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace('.', ',')} k` : `${Math.round(v)} Hz`);
const SECOND = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2).replace('.', ',')} s`);
const FILTERS: { type: NonNullable<SynthSettings['filterType']>; label: string }[] = [
  { type: 'lowpass', label: 'LP' },
  { type: 'highpass', label: 'HP' },
  { type: 'bandpass', label: 'BP' },
];
const ENV2 = { attack: 0.01, decay: 0.4, sustain: 0, release: 0.2 };
const DRIVES: { mode: NonNullable<SynthSettings['driveMode']>; label: string }[] = [
  { mode: 'soft', label: 'SOFT' },
  { mode: 'hard', label: 'HART' },
  { mode: 'fold', label: 'FOLD' },
];
const SOURCE_NAMES: Record<ModSource, string> = { lfo1: 'LFO 1', lfo2: 'LFO 2', env2: 'ENV 2' };
/** Each mod source keeps one colour in the matrix, so a row reads at a glance. */
const SOURCE_COLORS: Record<ModSource, string> = { env2: SERUM.blue, lfo1: '#a98ff5', lfo2: '#f0a55c' };
const TARGET_NAMES: Record<ModTarget, string> = { cutoff: 'Cutoff', reso: 'Resonanz', pitch: 'Tonhöhe', posA: 'Wavetable A', posB: 'Wavetable B', level: 'Lautstärke', pan: 'Panorama' };
/** Panel padding + border on each side: what is left for a display. */
const INSET = 18;
const GAP = 6;

export type Tab = 'osc' | 'filter' | 'mod';
const TABS: { id: Tab; label: string }[] = [
  { id: 'osc', label: 'OSC' },
  { id: 'filter', label: 'FILTER' },
  { id: 'mod', label: 'MOD' },
];
/** Routings a tap away, shown while the matrix has room: the classic moves of a wavetable patch. */
const QUICK_ROUTES: { source: ModSource; target: ModTarget; amount: number }[] = [
  { source: 'env2', target: 'posA', amount: 0.6 },
  { source: 'env2', target: 'cutoff', amount: 0.5 },
  { source: 'lfo1', target: 'cutoff', amount: 0.4 },
  { source: 'lfo2', target: 'posA', amount: 0.5 },
  { source: 'lfo2', target: 'pan', amount: 0.5 },
  { source: 'env2', target: 'pitch', amount: 0.3 },
];

/** The pages of the synth (the tabs of its header, like Serum's OSC / MATRIX / FX). FX lives in `SynthPanel`. */
export type SynthPageId = 'osc' | 'matrix' | 'fx';

interface Props {
  synth: SynthSettings;
  width: number;
  page?: SynthPageId;
  /** On a phone the parent's tab row picks the section (OSC / FILTER / MOD) instead of the page's own tab bar. */
  section?: Tab;
  set: (patch: Partial<SynthSettings>) => void;
  setB: (patch: Partial<NonNullable<SynthSettings['oscB']>>) => void;
  setMods: (mods: ModSlot[]) => void;
  setMod: (i: number, patch: Partial<ModSlot>) => void;
}

/**
 * A section of a plugin, Serum-style: a blue-grey panel with a lighter header strip (LED square, title, a control on the right) and the
 * body. Its colour (`Tint`) reaches every knob, display and switch inside. Shared by the synth, sampler, drums and MIDI-effects panels.
 */
export function Panel({ title, on, onToggle, right, color = SERUM.blue, children, style, bodyStyle }: { title: string; on?: boolean; onToggle?: () => void; right?: ReactNode; color?: string; children: ReactNode; style?: object; bodyStyle?: object }) {
  return (
    <View style={[s.panel, style]}>
      <Tint.Provider value={color}>
        <View style={s.head}>
          <View pointerEvents="none" style={s.headHigh} />
          <Pressable onPress={onToggle} disabled={!onToggle} accessibilityLabel={onToggle ? `${title} ${on ? 'ausschalten' : 'einschalten'}` : undefined} style={s.titleRow} hitSlop={8}>
            <View style={[s.led, on !== false && { backgroundColor: color, borderColor: color, shadowColor: color, shadowOpacity: 0.8, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } }]} />
            <Txt numberOfLines={1} style={[s.title, on === false && { color: SERUM.dim }]}>
              {title}
            </Txt>
          </Pressable>
          {right}
        </View>
        <View style={[s.body, bodyStyle]}>{children}</View>
      </Tint.Provider>
    </View>
  );
}

/** Knobs and number boxes in a row that wraps, bottoms aligned (a number box is shorter than a knob). */
function Row({ children }: { children: ReactNode }) {
  return <View style={s.row}>{children}</View>;
}

/**
 * Serum's number box (OCT, FIN, UNISON): a small dark box with the value; drag up or down to change it, or tap the arrows. Double tap
 * resets it.
 */
function NumBox({ label, value, min, max, step = 1, reset, format = SIGNED, onChange }: { label: string; value: number; min: number; max: number; step?: number; reset?: number; format?: (v: number) => string; onChange: (v: number) => void }) {
  const tint = useTint();
  const [active, setActive] = useState(false);
  const start = useRef<number | null>(null);
  const lastTap = useRef(0);
  const latest = useRef({ value, onChange, reset });
  latest.current = { value, onChange, reset };
  const clampStep = (v: number) => Math.max(min, Math.min(max, Math.round(v / step) * step));
  const drag = useDrag('start', true, (_dx, dy, phase) => {
    const l = latest.current;
    if (phase === 'move') {
      start.current ??= l.value;
      setActive(true);
      const next = clampStep(start.current - Math.round(dy / 14) * step);
      if (next !== l.value) l.onChange(next);
      return;
    }
    const moved = start.current !== null;
    start.current = null;
    setActive(false);
    if (phase === 'end' && !moved && l.reset !== undefined) {
      const now = Date.now();
      if (now - lastTap.current < 350) l.onChange(l.reset);
      lastTap.current = now;
    }
  });
  return (
    <View style={s.numCell}>
      <Txt style={s.numLabel}>{label}</Txt>
      <View style={[s.numBox, active && { borderColor: tint }]}>
        <Pressable accessibilityLabel={`${label} kleiner`} onPress={() => onChange(clampStep(value - step))} hitSlop={6} style={s.numArrow}>
          <Txt style={s.numArrowText}>‹</Txt>
        </Pressable>
        <View {...drag} accessibilityRole="adjustable" accessibilityLabel={`${label} ${format(value)}`} style={[s.numValue, web({ touchAction: 'none', cursor: 'ns-resize', userSelect: 'none' })]}>
          <Txt numberOfLines={1} style={[s.numText, active && { color: tint }]}>
            {format(value)}
          </Txt>
        </View>
        <Pressable accessibilityLabel={`${label} größer`} onPress={() => onChange(clampStep(value + step))} hitSlop={6} style={s.numArrow}>
          <Txt style={s.numArrowText}>›</Txt>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * One oscillator, like Serum's: the header (LED, name, the kind of source), the source bar (‹ name › and the list), the 3D wavetable
 * view and a row of knobs and number boxes.
 */
function Osc({ title, table, pos, wave, width, height, on, onToggle, onPick, children, panelW }: { panelW?: number; title: string; table?: string; pos: number; wave: OscWave; width: number; height: number; on?: boolean; onToggle?: () => void; onPick: (key: string) => void; children: ReactNode }) {
  const [list, setList] = useState(false);
  const key = sourceKey(table, wave);
  const step = (d: number) => onPick(SOURCES[(SOURCES.findIndex((x) => x.key === key) + d + SOURCES.length) % SOURCES.length].key);
  const dim = on === false;
  return (
    <Panel
      title={title}
      on={on}
      onToggle={onToggle}
      style={panelW ? { width: panelW } : undefined}
      right={
        <View style={s.typeTag}>
          <Txt style={s.typeText}>{table ? 'WAVETABLE' : 'BASIC'}</Txt>
        </View>
      }
    >
      <View style={s.sourceBar}>
        <Pressable accessibilityLabel={`${title} vorherige Wellenform`} onPress={() => step(-1)} hitSlop={6} style={s.arrow}>
          <Txt style={s.arrowText}>◀</Txt>
        </Pressable>
        <Pressable accessibilityLabel={`${title} Wellenform wählen`} onPress={() => setList((v) => !v)} style={s.pickName}>
          <Txt numberOfLines={1} style={s.pickText}>
            {SOURCES.find((x) => x.key === key)?.label}
          </Txt>
          <Txt style={s.pickCaret}>▾</Txt>
        </Pressable>
        <Pressable accessibilityLabel={`${title} nächste Wellenform`} onPress={() => step(1)} hitSlop={6} style={s.arrow}>
          <Txt style={s.arrowText}>▶</Txt>
        </Pressable>
      </View>
      {list && (
        <View style={s.list}>
          {SOURCES.map((x) => (
            <Pressable key={x.key} accessibilityLabel={`Wellenform ${x.label}`} onPress={() => (onPick(x.key), setList(false))} style={[s.listItem, key === x.key && s.listOn]}>
              <Txt style={[s.listText, key === x.key && { color: C.accentInk }]}>{x.label}</Txt>
            </Pressable>
          ))}
        </View>
      )}
      <Wavetable3D table={table} wave={wave} pos={pos} width={width} height={height} dim={dim} />
      {table && (
        <Txt numberOfLines={1} style={s.hint}>
          {tableById(table)?.hint}
        </Txt>
      )}
      <Row>{children}</Row>
    </Panel>
  );
}

/** The whole synth page (the OSC page, or the MATRIX page). */
export function SynthPage({ synth, width, page = 'osc', section, set, setB, setMods, setMod }: Props) {
  const layout = synthLayout(width);
  const [ownTab, setTab] = useState<Tab>('osc');
  const tab = section ?? ownTab;
  const [envTab, setEnvTab] = useState<'env1' | 'env2'>('env1');
  const [lfoTab, setLfoTab] = useState<'lfo1' | 'lfo2'>('lfo1');
  const show = (id: Tab) => layout !== 'tabs' || tab === id;
  const rings = modRings(synth);
  const b = synth.oscB;
  const bOn = !!b && b.level > 0;
  const filterType = synth.filterType ?? 'lowpass';
  const mods = synth.mods ?? [];
  const uses = (src: ModSource) => mods.some((m) => m.source === src);

  // Widths. rack: SUB | OSC A | OSC B | NOISE | FILTER, then ENV | LFO | ENGINE. columns: OSC A | OSC B, SUB | NOISE | FILTER,
  // ENV | LFO | ENGINE. tabs: everything at the full width.
  const SUB_W = 84;
  const NOISE_W = 96;
  const VOICE_W = 150;
  const rack = layout === 'rack';
  const grow = layout !== 'tabs';
  const oscRest = width - SUB_W - NOISE_W - 4 * GAP;
  const oscW = rack ? Math.floor(oscRest * 0.34) : layout === 'columns' ? Math.floor((width - GAP) / 2) : width;
  const filterW = rack ? oscRest - 2 * oscW : layout === 'columns' ? width - SUB_W - NOISE_W - 2 * GAP : width;
  const modW = grow ? Math.floor((width - VOICE_W - 2 * GAP) / 2) : width;
  const tableH = layout === 'tabs' ? 96 : 116;
  const scopeH = layout === 'tabs' ? 62 : 74;
  const inner = (w: number) => Math.max(140, w - INSET);

  const nextTarget = (current: ModTarget): ModTarget => {
    const ok = (t: ModTarget) => (t === 'posA' ? !!synth.tableA : t === 'posB' ? !!(b && b.table) : true);
    let i = MOD_TARGETS.indexOf(current);
    for (let k = 0; k < MOD_TARGETS.length; k++) {
      i = (i + 1) % MOD_TARGETS.length;
      if (ok(MOD_TARGETS[i])) return MOD_TARGETS[i];
    }
    return current;
  };
  /** Pick for A. Moving from a plain wave to a wavetable also opens a dull filter: the table's colour lives in the upper harmonics. */
  const pickA = (key: string) => {
    if (key.startsWith('w:')) set({ wave: key.slice(2) as OscWave, tableA: undefined, posA: undefined });
    else set({ tableA: key.slice(2), posA: synth.posA ?? 0, ...(!synth.tableA && synth.cutoff < 6000 ? { cutoff: 9000 } : {}) });
  };
  const pickB = (key: string) => (key.startsWith('w:') ? setB({ wave: key.slice(2) as OscWave, table: undefined, pos: undefined }) : setB({ table: key.slice(2), pos: b?.pos ?? 0 }));
  /** "+ Ziel" of a source: a new routing from it, to the first target it does not drive yet (a wavetable first when there is one). */
  const addRoute = (source: ModSource) => {
    if (mods.length >= MAX_MODS) return;
    const order: ModTarget[] = [...(synth.tableA ? (['posA'] as ModTarget[]) : []), 'cutoff', 'reso', 'pitch', 'level', 'pan'];
    const target = order.find((t) => !mods.some((m) => m.source === source && m.target === t)) ?? 'cutoff';
    setMods([...mods, { source, target, amount: source === 'env2' ? 0.6 : 0.4 }]);
  };

  const oscA = (
    <Osc panelW={grow ? oscW : undefined} title="OSC A" table={synth.tableA} pos={synth.posA ?? 0} wave={synth.wave as OscWave} width={inner(oscW)} height={tableH} onPick={pickA}>
      {synth.tableA && <Knob label="WT Pos" mod={rings.posA} value={synth.posA ?? 0} min={0} max={1} reset={0} format={PCT} onChange={(v) => set({ posA: Math.round(v * 64) / 64 })} />}
      <NumBox label="Unison" value={synth.unison ?? 1} min={1} max={7} reset={1} format={(v) => String(Math.round(v))} onChange={(v) => set({ unison: v, spread: v > 1 && !synth.spread ? 20 : synth.spread })} />
      <Knob label="Detune" value={synth.spread ?? 0} min={0} max={100} step={1} reset={0} format={CT} onChange={(v) => set({ spread: v })} />
      <Knob label="Breite" value={synth.width ?? 0} min={0} max={1} reset={0} format={(v) => ((synth.unison ?? 1) > 1 ? PCT(v) : 'mono')} onChange={(v) => set({ width: Math.round(v * 100) / 100 })} />
    </Osc>
  );
  const oscB = (
    <Osc
      panelW={grow ? oscW : undefined}
      title="OSC B"
      on={bOn}
      onToggle={() => (bOn ? set({ oscB: undefined }) : setB({ level: 0.7 }))}
      table={b?.table}
      pos={b?.pos ?? 0}
      wave={b?.wave ?? 'sawtooth'}
      width={inner(oscW)}
      height={tableH}
      onPick={(k) => (b ? pickB(k) : setB({ level: 0.7 }))}
    >
      {b ? (
        <>
          {b.table && <Knob label="WT Pos" mod={rings.posB} value={b.pos ?? 0} min={0} max={1} reset={0} format={PCT} onChange={(v) => setB({ pos: Math.round(v * 64) / 64 })} />}
          <NumBox label="Oct" value={b.octave} min={-2} max={2} reset={0} onChange={(v) => setB({ octave: v })} />
          <NumBox label="Fin" value={b.detune ?? 0} min={-50} max={50} reset={0} onChange={(v) => setB({ detune: v })} />
          <Knob label="Level" value={b.level} min={0} max={1} reset={0.7} format={PCT} onChange={(v) => setB({ level: Math.round(v * 100) / 100 })} />
        </>
      ) : (
        <Txt style={s.hint}>Tippe auf die LED, um den zweiten Oszillator einzuschalten.</Txt>
      )}
    </Osc>
  );
  const sub = (
    <Panel title="SUB" on={(synth.sub ?? 0) > 0} style={grow ? { width: SUB_W } : { flex: 1 }}>
      <View style={s.column}>
        <View style={s.tagBox}>
          <Txt style={s.tagText}>OCT −1</Txt>
        </View>
        <Knob label="Level" value={synth.sub ?? 0} min={0} max={1} reset={0} format={PCT} onChange={(v) => set({ sub: Math.round(v * 100) / 100 })} />
      </View>
    </Panel>
  );
  const noise = (
    <Panel title="NOISE" on={(synth.noise ?? 0) > 0 || (synth.grit ?? 0) > 0} style={grow ? { width: NOISE_W } : { flex: 1 }}>
      <View style={s.column}>
        <Knob label="Level" value={synth.noise ?? 0} min={0} max={1} reset={0} format={PCT} onChange={(v) => set({ noise: Math.round(v * 100) / 100 })} />
        <Knob label="Grit" value={synth.grit ?? 0} min={0} max={1} reset={0} format={PCT} onChange={(v) => set({ grit: Math.round(v * 100) / 100 || undefined })} />
      </View>
    </Panel>
  );
  const filter = (
    <Panel
      title="FILTER"
      style={grow ? { width: filterW } : undefined}
      right={
        <View style={s.seg}>
          {FILTERS.map((f) => (
            <Seg key={f.type} label={f.label} on={filterType === f.type} onPress={() => set({ filterType: f.type })} a11y={`Filter ${f.label}`} />
          ))}
          <Seg label="24" on={!!synth.filter24} onPress={() => set({ filter24: synth.filter24 ? undefined : true })} a11y="24 dB pro Oktave" />
        </View>
      }
    >
      <FilterScope type={filterType} cutoff={synth.cutoff} resonance={synth.resonance} envOctaves={synth.filterEnv} width={inner(filterW)} height={rack ? tableH : scopeH} />
      <Row>
        <Knob label="Cutoff" mod={rings.cutoff} value={synth.cutoff} min={40} max={16000} curve="log" format={HZ} onChange={(v) => set({ cutoff: Math.round(v) })} />
        <Knob label="Res" mod={rings.reso} value={synth.resonance} min={0.5} max={20} step={0.1} reset={1} format={(v) => (filterType === 'bandpass' ? `Q ${v.toFixed(1)}` : `${v.toFixed(1)} dB`).replace('.', ',')} onChange={(v) => set({ resonance: v })} />
        <Knob label="Env" value={synth.filterEnv ?? 0} min={0} max={5} step={0.1} reset={0} format={(v) => (v ? `${v.toFixed(1).replace('.', ',')} Okt` : 'Aus')} onChange={(v) => set({ filterEnv: v })} />
        <Knob label="Env Zeit" value={synth.filterDecay ?? 0.25} min={0.01} max={2} curve="log" reset={0.25} format={SECOND} onChange={(v) => set({ filterDecay: v })} />
      </Row>
    </Panel>
  );

  const env2 = { ...ENV2, ...synth.env2 };
  const env = (
    <Panel
      title="ENV"
      style={grow ? { width: modW } : undefined}
      right={
        <View style={s.seg}>
          <Seg label="ENV 1" on={envTab === 'env1'} onPress={() => setEnvTab('env1')} a11y="Hüllkurve 1" />
          <Seg label="ENV 2" on={envTab === 'env2'} dot={uses('env2')} onPress={() => setEnvTab('env2')} a11y="Hüllkurve 2" />
        </View>
      }
    >
      {envTab === 'env1' ? (
        <>
          <EnvScope attack={synth.attack} decay={synth.decay} sustain={synth.sustain} release={synth.release} width={inner(modW)} height={scopeH} />
          <Row>
            <Knob label="Atk" value={synth.attack} min={0.001} max={2} curve="log" format={SECOND} onChange={(v) => set({ attack: v })} />
            <Knob label="Dec" value={synth.decay} min={0.01} max={1.5} curve="log" format={SECOND} onChange={(v) => set({ decay: v })} />
            <Knob label="Sus" value={synth.sustain} min={0} max={1} format={PCT} onChange={(v) => set({ sustain: v })} />
            <Knob label="Rel" value={synth.release} min={0.005} max={2.5} curve="log" format={SECOND} onChange={(v) => set({ release: v })} />
          </Row>
          <Txt style={s.hint}>ENV 1 formt die Lautstärke jeder Note.</Txt>
        </>
      ) : (
        <>
          <EnvScope attack={env2.attack} decay={env2.decay} sustain={env2.sustain} release={env2.release} width={inner(modW)} height={scopeH} />
          <Row>
            {(['attack', 'decay', 'sustain', 'release'] as const).map((k) => (
              <Knob
                key={k}
                label={k === 'attack' ? 'Atk' : k === 'decay' ? 'Dec' : k === 'sustain' ? 'Sus' : 'Rel'}
                value={env2[k]}
                min={k === 'sustain' ? 0 : 0.005}
                max={k === 'sustain' ? 1 : 2.5}
                curve={k === 'sustain' ? 'linear' : 'log'}
                format={k === 'sustain' ? PCT : SECOND}
                onChange={(v) => set({ env2: { ...env2, [k]: v } })}
              />
            ))}
          </Row>
          <SourceFoot source="env2" used={uses('env2')} onAdd={() => addRoute('env2')} />
        </>
      )}
    </Panel>
  );
  const lfo = (
    <Panel
      title="LFO"
      style={grow ? { width: modW } : undefined}
      right={
        <View style={s.seg}>
          <Seg label="LFO 1" on={lfoTab === 'lfo1'} dot={uses('lfo1')} onPress={() => setLfoTab('lfo1')} a11y="LFO 1" />
          <Seg label="LFO 2" on={lfoTab === 'lfo2'} dot={uses('lfo2')} onPress={() => setLfoTab('lfo2')} a11y="LFO 2" />
        </View>
      }
    >
      {lfoTab === 'lfo1' ? (
        <>
          <LfoScope rate={synth.lfoRate ?? 1} depth={synth.lfoRate ? Math.max(0.25, synth.lfoDepth ?? 0) : 0.6} wave={synth.lfoShape} width={inner(modW)} height={scopeH} />
          <View style={s.lfoRow}>
            <Row>
              <Knob label="Rate" value={rateIndex(synth.lfoRate, true)} min={0} max={LFO_RATES.length} step={1} reset={0} format={(v) => (rateAt(v, true) ? lfoRateLabel(rateAt(v, true)!) : 'Aus')} onChange={(v) => set({ lfoRate: rateAt(v, true), lfoDepth: rateAt(v, true) ? synth.lfoDepth || 0.4 : undefined })} />
              <Knob label="→ Cutoff" value={synth.lfoDepth ?? 0} min={0} max={1} reset={0.4} format={PCT} onChange={(v) => set({ lfoDepth: Math.round(v * 100) / 100, lfoRate: synth.lfoRate ?? 1 })} />
            </Row>
            <Shapes value={synth.lfoShape ?? 'sine'} onPick={(w) => set({ lfoShape: w })} />
          </View>
          <SourceFoot source="lfo1" used={uses('lfo1')} onAdd={() => addRoute('lfo1')} />
        </>
      ) : (
        <>
          <LfoScope rate={synth.lfo2Rate ?? 0.5} depth={0.6} wave={synth.lfo2Shape} width={inner(modW)} height={scopeH} />
          <View style={s.lfoRow}>
            <Row>
              <Knob label="Rate" value={rateIndex(synth.lfo2Rate ?? 0.5, false)} min={0} max={LFO_RATES.length - 1} step={1} reset={1} format={(v) => lfoRateLabel(rateAt(v, false)!)} onChange={(v) => set({ lfo2Rate: rateAt(v, false) })} />
            </Row>
            <Shapes value={synth.lfo2Shape ?? 'sine'} onPick={(w) => set({ lfo2Shape: w })} />
          </View>
          <SourceFoot source="lfo2" used={uses('lfo2')} onAdd={() => addRoute('lfo2')} />
        </>
      )}
    </Panel>
  );
  const glideOn = (synth.glide ?? 0) > 0;
  const dsp = synth.engine === 'dsp';
  const voicing = (
    <Panel
      title="ENGINE"
      on={dsp}
      style={grow ? { width: VOICE_W } : undefined}
      right={
        <View style={s.seg}>
          <Seg label="ALT" on={!dsp} onPress={() => set({ engine: undefined })} a11y="Klassische Engine" />
          <Seg label="NEU" on={dsp} onPress={() => set({ engine: 'dsp' })} a11y="Neue Engine (Web)" />
        </View>
      }
    >
      <View style={grow ? s.column : s.voiceLine}>
        <View style={[s.tagBox, glideOn && s.tagOn]}>
          <Txt style={[s.tagText, glideOn && { color: SERUM.inset }]}>LEGATO</Txt>
        </View>
        <Knob label="Porta" value={synth.glide ?? 0} min={0} max={0.5} step={0.005} reset={0} format={(v) => (v ? SECOND(v) : 'Aus')} onChange={(v) => set({ glide: v || undefined })} />
        {dsp ? (
          <>
            <Knob label="Drive" value={synth.drive ?? 0} min={0} max={1} reset={0} format={(v) => (v ? `${Math.round(v * 30)} dB` : 'Aus')} onChange={(v) => set({ drive: Math.round(v * 100) / 100 || undefined })} />
            <View style={s.seg}>
              {DRIVES.map((d) => (
                <Seg key={d.mode} label={d.label} on={(synth.driveMode ?? 'soft') === d.mode} onPress={() => set({ driveMode: d.mode === 'soft' ? undefined : d.mode })} a11y={`Drive ${d.label}`} />
              ))}
            </View>
          </>
        ) : (
          <Txt style={[s.hint, grow && { textAlign: 'center' }]}>NEU: sauberere Höhen und Drive (Web).</Txt>
        )}
      </View>
    </Panel>
  );

  // the quick routes that make sense here: not routed yet, and a wavetable target only with a wavetable
  const quick = QUICK_ROUTES.filter((r) => (r.target !== 'posA' || !!synth.tableA) && !mods.some((m) => m.source === r.source && m.target === r.target)).slice(0, 4);
  const matrix = (
    <Panel
      title="MOD MATRIX"
      right={
        <Pressable accessibilityLabel="Routing hinzufügen" disabled={mods.length >= MAX_MODS} onPress={() => setMods([...mods, { source: 'lfo1', target: 'cutoff', amount: 0.5 }])} style={[s.addBtn, { marginTop: 0 }, mods.length >= MAX_MODS && { opacity: 0.4 }]}>
          <Txt style={s.addText}>+ Routing</Txt>
        </Pressable>
      }
    >
      <View style={s.matrixHead}>
        <Txt style={[s.matrixCol, { width: 58 }]}>QUELLE</Txt>
        <Txt style={[s.matrixCol, { width: 112 }]}>ZIEL</Txt>
        <Txt style={[s.matrixCol, { flex: 1 }]}>BETRAG</Txt>
      </View>
      {mods.length === 0 && <Txt style={s.hint}>Noch keine Modulation. Tippe „+ Routing“, nimm unten eine Schnellwahl oder „+ Ziel“ bei ENV 2 / LFO. Modulierte Regler bekommen einen weißen Ring.</Txt>}
      {mods.map((m, i) => {
        const silent = (m.target === 'posA' && !synth.tableA) || (m.target === 'posB' && !(b && b.table));
        return (
          <View key={i} style={s.modRow}>
            <Pressable accessibilityLabel={`Quelle ${SOURCE_NAMES[m.source]}`} onPress={() => setMod(i, { source: MOD_SOURCES[(MOD_SOURCES.indexOf(m.source) + 1) % MOD_SOURCES.length] })} style={[s.srcChip, { backgroundColor: SOURCE_COLORS[m.source] }]}>
              <Txt style={s.srcText}>{SOURCE_NAMES[m.source]}</Txt>
            </Pressable>
            <Pressable accessibilityLabel={`Ziel ${TARGET_NAMES[m.target]}`} onPress={() => setMod(i, { target: nextTarget(m.target) })} style={[s.dstChip, silent && { borderColor: C.danger }]}>
              <Txt numberOfLines={1} style={[s.dstText, silent && { color: C.danger }]}>
                {TARGET_NAMES[m.target]}
              </Txt>
            </Pressable>
            <BiSlider value={m.amount} color={SOURCE_COLORS[m.source]} onChange={(v) => setMod(i, { amount: v })} label={`Betrag ${SOURCE_NAMES[m.source]} nach ${TARGET_NAMES[m.target]}`} />
            <Pressable accessibilityLabel="Routing entfernen" onPress={() => setMods(mods.filter((_, j) => j !== i))} hitSlop={6} style={s.del}>
              <Txt style={s.delText}>✕</Txt>
            </Pressable>
          </View>
        );
      })}
      {mods.some((m) => (m.target === 'posA' && !synth.tableA) || (m.target === 'posB' && !(b && b.table))) && <Txt style={[s.hint, { color: C.danger }]}>Rot: das Ziel braucht eine Wavetable.</Txt>}
      {quick.length > 0 && mods.length < MAX_MODS && (
        <View style={s.quick}>
          <Txt style={s.quickHead}>SCHNELLWAHL</Txt>
          <View style={s.quickRow}>
            {quick.map((r) => (
              <Pressable key={`${r.source}-${r.target}`} accessibilityLabel={`${SOURCE_NAMES[r.source]} nach ${TARGET_NAMES[r.target]} verbinden`} onPress={() => setMods([...mods, r])} style={s.quickChip}>
                <View style={[s.quickDot, { backgroundColor: SOURCE_COLORS[r.source] }]} />
                <Txt style={s.quickText}>{`${SOURCE_NAMES[r.source]} → ${TARGET_NAMES[r.target]}`}</Txt>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </Panel>
  );

  if (page === 'matrix') return matrix;

  if (layout === 'tabs') {
    return (
      <View style={{ gap: GAP }}>
        {!section && <View style={s.tabBar}>
          {TABS.map((t) => (
            <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={`Bereich ${t.label}`} accessibilityState={{ selected: tab === t.id }} onPress={() => setTab(t.id)} style={[s.tab, tab === t.id && s.tabOn]}>
              <Txt style={[s.tabText, tab === t.id && { color: SERUM.text }]}>{t.label}</Txt>
              {tab === t.id && <View style={s.tabLine} />}
            </Pressable>
          ))}
        </View>}
        {show('osc') && (
          <>
            {oscA}
            {oscB}
            <View style={s.flexRow}>
              {sub}
              {noise}
            </View>
          </>
        )}
        {show('filter') && (
          <>
            {filter}
            {voicing}
          </>
        )}
        {show('mod') && (
          <>
            {env}
            {lfo}
          </>
        )}
      </View>
    );
  }
  const modRow = (
    <View style={s.flexRow}>
      {env}
      {lfo}
      {voicing}
    </View>
  );
  if (layout === 'columns') {
    return (
      <View style={{ gap: GAP }}>
        <View style={s.flexRow}>
          {oscA}
          {oscB}
        </View>
        <View style={s.flexRow}>
          {sub}
          {noise}
          {filter}
        </View>
        {modRow}
      </View>
    );
  }
  return (
    <View style={{ gap: GAP }}>
      <View style={s.flexRow}>
        {sub}
        {oscA}
        {oscB}
        {noise}
        {filter}
      </View>
      {modRow}
    </View>
  );
}

/** One button of a segmented switch in a panel header (filter type, ENV / LFO tabs); `dot` marks a source that is routed. */
function Seg({ label, on, onPress, a11y, dot }: { label: string; on: boolean; onPress: () => void; a11y: string; dot?: boolean }) {
  const tint = useTint();
  return (
    <Pressable accessibilityLabel={a11y} accessibilityState={{ selected: on }} onPress={onPress} style={[s.segBtn, on && { backgroundColor: tint }]}>
      <Txt style={[s.segText, on && { color: SERUM.inset }]}>{label}</Txt>
      {dot && <View style={[s.segDot, { backgroundColor: on ? SERUM.inset : tint }]} />}
    </Pressable>
  );
}

/** The LFO shapes as four small pictures. */
function Shapes({ value, onPick }: { value: OscWave; onPick: (w: OscWave) => void }) {
  const tint = useTint();
  return (
    <View style={s.shapes}>
      {WAVES.map((w) => (
        <Pressable key={w} accessibilityLabel={`Form ${WAVE_NAMES[w]}`} accessibilityState={{ selected: value === w }} onPress={() => onPick(w)} style={[s.shape, value === w && { borderColor: tint, backgroundColor: alpha(tint, 0.1) }]}>
          <WaveGlyph wave={w} size={24} color={value === w ? tint : SERUM.dim} />
        </Pressable>
      ))}
    </View>
  );
}

/** Under a mod source: where it goes, and "+ Ziel" to route it somewhere. */
function SourceFoot({ source, used, onAdd }: { source: ModSource; used: boolean; onAdd: () => void }) {
  return (
    <View style={s.foot}>
      <Txt style={s.hint}>{used ? `${SOURCE_NAMES[source]} ist im Einsatz (siehe Matrix).` : `${SOURCE_NAMES[source]} ist noch mit nichts verbunden.`}</Txt>
      <Pressable accessibilityLabel={`${SOURCE_NAMES[source]} mit einem Ziel verbinden`} onPress={onAdd} style={s.addBtn}>
        <Txt style={s.addText}>+ Ziel</Txt>
      </Pressable>
    </View>
  );
}

/** A bipolar amount slider (-100 % … +100 %) filled from the middle: drag sideways, double tap for 0. */
function BiSlider({ value, onChange, label, color }: { value: number; onChange: (v: number) => void; label: string; color: string }) {
  const [w, setW] = useState(80);
  const start = useRef<number | null>(null);
  const lastTap = useRef(0);
  const latest = useRef({ value, onChange, w });
  latest.current = { value, onChange, w };
  const drag = useDrag('start', true, (dx, _dy, phase) => {
    const l = latest.current;
    if (phase === 'move') {
      start.current ??= l.value;
      l.onChange(Math.round(Math.max(-1, Math.min(1, start.current + (dx / l.w) * 2)) * 100) / 100);
      return;
    }
    const moved = start.current !== null;
    start.current = null;
    if (phase === 'end' && !moved) {
      const now = Date.now();
      if (now - lastTap.current < 350) l.onChange(0);
      lastTap.current = now;
    }
  });
  const x = (v: number) => ((v + 1) / 2) * w;
  return (
    <View style={s.bi}>
      <View {...drag} accessibilityRole="adjustable" accessibilityLabel={`${label} ${Math.round(value * 100)} %`} onLayout={(e) => setW(e.nativeEvent.layout.width)} style={[s.biTrack, web({ touchAction: 'none', cursor: 'ew-resize' })]}>
        <View style={[s.biFill, { backgroundColor: color, left: Math.min(x(0), x(value)), width: Math.abs(x(value) - x(0)) }]} />
        <View style={s.biMid} />
      </View>
      <Txt style={s.biText}>{`${value > 0 ? '+' : ''}${Math.round(value * 100)}`}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  flexRow: { flexDirection: 'row', gap: GAP, alignItems: 'stretch' },
  panel: { minWidth: 0, backgroundColor: SERUM.panel, borderWidth: 1, borderColor: SERUM.edge, borderRadius: 5, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, minHeight: 28, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: SERUM.head, borderBottomWidth: 1, borderBottomColor: SERUM.insetEdge },
  headHigh: { position: 'absolute', left: 0, right: 0, top: 0, height: 1, backgroundColor: SERUM.headHigh },
  body: { padding: 8, paddingTop: 7, flexGrow: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1, minWidth: 0 },
  led: { width: 9, height: 9, borderRadius: 2, backgroundColor: SERUM.inset, borderWidth: 1, borderColor: '#4a535c' },
  title: { ...cond(700), fontSize: 12.5, letterSpacing: 1.6, color: SERUM.text },
  typeTag: { height: 20, paddingHorizontal: 7, borderRadius: 3, backgroundColor: SERUM.inset, borderWidth: 1, borderColor: SERUM.insetEdge, justifyContent: 'center' },
  typeText: { ...cond(700), fontSize: 10, letterSpacing: 1.2, color: SERUM.label },
  sourceBar: { flexDirection: 'row', alignItems: 'center', height: 26, marginBottom: 6, backgroundColor: SERUM.inset, borderRadius: 3, borderWidth: 1, borderColor: SERUM.insetEdge },
  arrow: { paddingHorizontal: 8, height: 24, justifyContent: 'center' },
  arrowText: { color: SERUM.label, fontSize: 9 },
  pickName: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4 },
  pickText: { ...mono(500), fontSize: 11.5, color: SERUM.text },
  pickCaret: { color: SERUM.label, fontSize: 9 },
  list: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 6 },
  listItem: { paddingHorizontal: 8, height: 24, borderRadius: 3, borderWidth: 1, borderColor: SERUM.insetEdge, backgroundColor: SERUM.inset, justifyContent: 'center' },
  listOn: { backgroundColor: SERUM.green, borderColor: SERUM.green },
  listText: { ...cond(600), fontSize: 12, letterSpacing: 0.8, color: SERUM.text },
  hint: { color: SERUM.label, fontSize: 11, lineHeight: 15, marginTop: 5, flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around', alignItems: 'flex-end', marginTop: 6 },
  column: { alignItems: 'center', gap: 6, paddingTop: 2 },
  voiceLine: { flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  tagBox: { height: 20, paddingHorizontal: 7, borderRadius: 3, backgroundColor: SERUM.inset, borderWidth: 1, borderColor: SERUM.insetEdge, justifyContent: 'center', alignItems: 'center' },
  tagOn: { backgroundColor: SERUM.blue, borderColor: SERUM.blue },
  tagText: { ...cond(700), fontSize: 10.5, letterSpacing: 1.2, color: SERUM.label },
  numCell: { alignItems: 'center', width: 70, paddingVertical: 4 },
  numLabel: { ...cond(600), fontSize: 10.5, color: SERUM.label, letterSpacing: 1.4, textTransform: 'uppercase', marginBottom: 4 },
  numBox: { flexDirection: 'row', alignItems: 'center', height: 26, borderRadius: 3, backgroundColor: SERUM.inset, borderWidth: 1, borderColor: SERUM.insetEdge },
  numArrow: { width: 15, height: 24, alignItems: 'center', justifyContent: 'center' },
  numArrowText: { color: SERUM.label, fontSize: 13 },
  numValue: { minWidth: 30, height: 24, alignItems: 'center', justifyContent: 'center' },
  numText: { ...mono(500), fontSize: 12, color: SERUM.text },
  seg: { flexDirection: 'row', borderRadius: 3, overflow: 'hidden', borderWidth: 1, borderColor: SERUM.insetEdge, flexShrink: 1 },
  segBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, height: 20, backgroundColor: SERUM.inset, borderRightWidth: 1, borderRightColor: '#1c2227' },
  segText: { ...cond(700), fontSize: 11, letterSpacing: 1, color: SERUM.label },
  segDot: { width: 4, height: 4, borderRadius: 2 },
  lfoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  shapes: { flexDirection: 'row', gap: 4, marginTop: 6 },
  shape: { width: 32, height: 28, borderRadius: 3, borderWidth: 1, borderColor: SERUM.insetEdge, backgroundColor: SERUM.inset, alignItems: 'center', justifyContent: 'center' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'space-between', marginTop: 2 },
  addBtn: { height: 22, paddingHorizontal: 9, borderRadius: 3, borderWidth: 1, borderColor: SERUM.blue, justifyContent: 'center', marginTop: 4 },
  addText: { ...cond(700), fontSize: 11.5, letterSpacing: 1, color: SERUM.blue },
  matrixHead: { flexDirection: 'row', gap: 6, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: SERUM.insetEdge },
  matrixCol: { ...cond(700), fontSize: 10, letterSpacing: 1.6, color: SERUM.dim },
  modRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#20252a' },
  srcChip: { height: 24, width: 58, alignItems: 'center', borderRadius: 3, justifyContent: 'center' },
  srcText: { ...cond(700), fontSize: 11.5, letterSpacing: 0.8, color: SERUM.inset },
  dstChip: { height: 24, width: 112, paddingHorizontal: 8, borderRadius: 3, borderWidth: 1, borderColor: SERUM.insetEdge, backgroundColor: SERUM.inset, justifyContent: 'center' },
  dstText: { ...cond(600), fontSize: 11.5, letterSpacing: 0.6, color: SERUM.text },
  bi: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 70 },
  biTrack: { flex: 1, height: 14, borderRadius: 2, backgroundColor: SERUM.inset, borderWidth: 1, borderColor: SERUM.insetEdge, overflow: 'hidden' },
  biFill: { position: 'absolute', top: 2, bottom: 2, opacity: 0.85, borderRadius: 1 },
  biMid: { position: 'absolute', top: 0, bottom: 0, left: '50%', width: 1, backgroundColor: SERUM.dim },
  biText: { ...mono(), fontSize: 10, color: SERUM.text, width: 30, textAlign: 'right' },
  del: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  delText: { fontSize: 11, color: SERUM.label },
  quick: { marginTop: 12, gap: 6 },
  quickHead: { ...cond(700), fontSize: 10, letterSpacing: 2, color: SERUM.dim },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quickChip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 28, paddingHorizontal: 10, borderRadius: 3, borderWidth: 1, borderColor: SERUM.insetEdge, backgroundColor: SERUM.inset },
  quickDot: { width: 6, height: 6, borderRadius: 3 },
  quickText: { ...cond(600), fontSize: 12, letterSpacing: 0.6, color: SERUM.text },
  tabBar: { flexDirection: 'row', gap: 2, backgroundColor: SERUM.inset, borderRadius: 4, padding: 2 },
  tab: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 3 },
  tabOn: { backgroundColor: SERUM.head },
  tabLine: { position: 'absolute', bottom: 0, left: '30%', right: '30%', height: 2, borderRadius: 1, backgroundColor: SERUM.blue },
  tabText: { ...cond(700), fontSize: 13, letterSpacing: 1.7, color: SERUM.label },
});
