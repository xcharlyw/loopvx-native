import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { applyPreset, PRESET_CATEGORIES, PRESETS, presetById, INSTRUMENT_KINDS, instrumentKind, type PresetCategory } from '../../audio/presets';
import { C, cond, mono } from '../../constants/theme';
import { mapTrack } from '../../lib/project';
import { setState, updateProject } from '../../lib/store';
import type { SynthSettings, Track, TrackFx } from '../../types';
import { Chip, Txt } from '../kit';

import { Keys } from './Keys';
import { LiveScope } from './LiveScope';
import { SECTION, SERUM } from './tint';
import { Knob as BaseKnob, KnobRow } from './Knob';
import { Panel } from './SynthPage';

// The pieces every instrument panel shares so synth, sampler and drums look like one plugin family: the header with the
// preset bar, the FX rack, the keyboard and the plugin knob.

/** A knob in the plugin skin. */
export const Knob = (p: React.ComponentProps<typeof BaseKnob>) => <BaseKnob skin="synth" size={52} width={64} {...p} />;
export { KnobRow, Panel };

const PCT = (v: number) => `${Math.round(v * 100)} %`;
export const DB = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')} dB`;

/** A tab of the plugin's top bar (Serum's OSC / MIX / FX / MATRIX row): an LED over the name. */
export interface HeaderTab {
  id: string;
  label: string;
}

/**
 * The plugin's top bar, after Serum 2: the SAMPLEVX mark with the instrument's name, the page tabs (an LED lights over the open one), the
 * preset display (‹ › step, the name opens the browser, the live oscilloscope behind it), a play button to hear the sound, and the main level.
 */
export function Header({ track, synth, name, sub, onStep, browsable, onLevel, onTitle, onPlay, tabs, tab, onTab }: { track: Track; synth: SynthSettings; name: string; sub: string; onStep?: (dir: 1 | -1) => void; browsable?: ReactNode; onLevel: (db: number) => void; onTitle?: () => void; onPlay?: () => void; tabs?: HeaderTab[]; tab?: string; onTab?: (id: string) => void }) {
  // Narrow (a phone): no SAMPLEVX mark, the preset display, play and level share one line, the tabs go under it.
  const [width, setWidth] = useState(600);
  const [lcd, setLcd] = useState({ w: 0, h: 46 });
  const narrow = width < 620;
  const lcdBox = (
    <View style={[h.lcd, narrow && h.lcdNarrow]} onLayout={(e) => setLcd({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <LiveScope trackId={track.id} color={SERUM.green} width={lcd.w} height={lcd.h} />
      {onStep && (
        <Pressable accessibilityLabel="Vorheriges Preset" hitSlop={8} onPress={() => onStep(-1)} style={[h.step, narrow && h.stepNarrow]}>
          <Txt style={h.stepText}>◀</Txt>
        </Pressable>
      )}
      <Pressable accessibilityLabel="Preset-Browser" disabled={!onTitle} onPress={onTitle} style={h.name}>
        <Txt numberOfLines={1} style={h.nameText}>
          {name}
        </Txt>
        <Txt numberOfLines={1} style={h.nameSub}>{`${sub} · ${track.name}`.toUpperCase()}</Txt>
      </Pressable>
      {onTitle && (
        <Pressable accessibilityLabel="Presets durchsuchen" hitSlop={6} onPress={onTitle} style={[h.step, narrow && h.stepNarrow]}>
          <Txt style={h.stepText}>☰</Txt>
        </Pressable>
      )}
      {onStep && (
        <Pressable accessibilityLabel="Nächstes Preset" hitSlop={8} onPress={() => onStep(1)} style={[h.step, narrow && h.stepNarrow]}>
          <Txt style={h.stepText}>▶</Txt>
        </Pressable>
      )}
    </View>
  );
  const tabRow = tabs && tabs.length > 0 && (
    <View style={[h.tabs, narrow && h.tabsNarrow]}>
      {tabs.map((t) => {
        const on = t.id === tab;
        return (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={`Seite ${t.label}`} accessibilityState={{ selected: on }} onPress={() => onTab?.(t.id)} style={[h.tab, narrow && { flex: 1 }, on && h.tabOn]}>
            <View style={[h.tabLed, on && h.tabLedOn]} />
            <Txt style={[h.tabText, on && { color: SERUM.text }]}>{t.label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
  return (
    <View style={h.wrap}>
      <View style={h.frame}>
        <View style={[h.top, narrow && h.topNarrow]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          {!narrow && (
            <View style={h.brand}>
              <Svg width={26} height={26} viewBox="0 0 36 36">
                <Path d="M6,18 C10,6 14,6 18,18 S26,30 30,18" fill="none" stroke={C.accent} strokeWidth={2.8} strokeLinecap="round" />
              </Svg>
              <View>
                <Txt style={h.logo}>SAMPLEVX</Txt>
                <Txt style={h.kind}>{INSTRUMENT_KINDS.find((k) => k.kind === instrumentKind(synth.wave))?.title.toUpperCase()}</Txt>
              </View>
            </View>
          )}
          {!narrow && tabRow}
          {lcdBox}
          {onPlay && (
            <Pressable accessibilityLabel="Anhören" onPress={onPlay} style={h.play}>
              <Svg width={12} height={12} viewBox="0 0 12 12">
                <Path d="M2,1 L11,6 L2,11 Z" fill={C.accentInk} />
              </Svg>
            </Pressable>
          )}
          <Knob label="Main" size={narrow ? 38 : 42} width={narrow ? 50 : 54} value={synth.gainDb ?? 0} min={-24} max={6} step={0.5} reset={0} format={DB} onChange={onLevel} />
        </View>
        {narrow && tabRow}
      </View>
      {browsable}
    </View>
  );
}

/** The synth preset browser: categories as chips, the presets of one category as a list. */
export function PresetBrowser({ track, synth, onPick }: { track: Track; synth: SynthSettings; onPick: (id: string) => void }) {
  const current = presetById(synth.preset);
  const [category, setCategory] = useState<PresetCategory | null>(null);
  const shown = category ?? current?.category ?? 'Bass';
  return (
    <Panel title="PRESETS">
      <View style={h.chips}>
        {PRESET_CATEGORIES.map((c) => (
          <Chip key={c} variant={shown === c ? 'on' : 'ghost'} onPress={() => setCategory(c)}>
            {c}
          </Chip>
        ))}
      </View>
      <View style={h.list}>
        {PRESETS.filter((p) => p.category === shown).map((p) => (
          <Pressable key={p.id} accessibilityLabel={`Preset ${p.name}`} accessibilityState={{ selected: synth.preset === p.id }} onPress={() => onPick(p.id)} style={[h.row, synth.preset === p.id && h.rowOn]}>
            <Txt style={[h.rowName, synth.preset === p.id && { color: SERUM.blue }]}>{p.name}</Txt>
            <Txt numberOfLines={1} style={h.rowHint}>{p.hint}</Txt>
          </Pressable>
        ))}
      </View>
    </Panel>
  );
}

/** Previous or next preset of the whole library, loaded into the track and played once. */
export function stepPreset(track: Track, synth: SynthSettings, dir: 1 | -1, hear: (s: SynthSettings, pitch: number) => void) {
  const i = PRESETS.findIndex((p) => p.id === synth.preset);
  const next = PRESETS[i < 0 ? (dir > 0 ? 0 : PRESETS.length - 1) : (i + dir + PRESETS.length) % PRESETS.length];
  updateProject((p) => mapTrack(p, track.id, (t) => applyPreset(t, next)));
  hear(next.synth, next.note);
}

/** The track's sound effects as a small rack: they belong to the track, not to the instrument. */
export function FxRack({ fx, setFx }: { fx: { drive: number; reverb: number; delay: number; pump: number }; setFx: (patch: TrackFx) => void }) {
  return (
    <Panel title="FX RACK" color={SECTION.fx}>
      <KnobRow>
        <Knob label="Drive" value={fx.drive} min={0} max={1} reset={0} format={PCT} onChange={(v) => setFx({ drive: Math.round(v * 100) / 100 })} />
        <Knob label="Reverb" value={fx.reverb} min={0} max={1} reset={0} format={PCT} onChange={(v) => setFx({ reverb: Math.round(v * 100) / 100 })} />
        <Knob label="Delay" value={fx.delay} min={0} max={1} reset={0} format={PCT} onChange={(v) => setFx({ delay: Math.round(v * 100) / 100 })} />
        <Knob label="Pump" value={fx.pump} min={0} max={1} reset={0} format={PCT} onChange={(v) => setFx({ pump: Math.round(v * 100) / 100 })} />
      </KnobRow>
      <Txt style={h.hint}>Pump duckt die Spur auf jedem Beat wie ein Sidechain zur Kick. Doppeltippen setzt einen Regler zurück.</Txt>
      <Pressable accessibilityLabel="Gerätekette öffnen" onPress={() => setState({ panel: 'devices' })} style={h.change}>
        <Txt style={h.changeText}>Weitere Effekte des Sounds (Zerre, EQ, Hall): Gerätekette öffnen …</Txt>
      </Pressable>
    </Panel>
  );
}

/** The keyboard to try the sound. */
export function KeyboardPanel({ low, onLow, onKey }: { low: number; onLow: (v: number) => void; onKey: (pitch: number) => void }) {
  return (
    <Panel title="KEYBOARD">
      <Keys low={low} onLow={onLow} color={SERUM.blue} onKey={onKey} />
    </Panel>
  );
}

/** A link to the place where the instrument is chosen (the track sheet), so the synth page itself carries no sampler or drum tiles. */
export function ChangeInstrument() {
  return (
    <Pressable accessibilityLabel="Instrument wechseln" onPress={() => setState({ panel: 'track' })} style={h.change}>
      <Txt style={h.changeText}>Instrument wechseln …</Txt>
    </Pressable>
  );
}

const h = StyleSheet.create({
  wrap: { gap: 8 },
  frame: { paddingHorizontal: 10, paddingVertical: 7, gap: 7, backgroundColor: SERUM.head, borderRadius: 5, borderWidth: 1, borderColor: SERUM.edge },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  topNarrow: { gap: 8, flexWrap: 'nowrap' },
  lcdNarrow: { minWidth: 0, height: 52 },
  lcd: { flex: 1, minWidth: 190, flexDirection: 'row', alignItems: 'center', height: 46, backgroundColor: SERUM.inset, borderWidth: 1, borderColor: SERUM.insetEdge, borderRadius: 4, overflow: 'hidden' },
  tabs: { flexDirection: 'row', gap: 2, backgroundColor: SERUM.inset, borderRadius: 4, padding: 2, borderWidth: 1, borderColor: SERUM.insetEdge },
  tabsNarrow: { alignSelf: 'stretch' },
  tab: { minWidth: 62, height: 40, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 3 },
  tabOn: { backgroundColor: SERUM.panel },
  tabLed: { width: 14, height: 3, borderRadius: 2, backgroundColor: '#2a3239' },
  tabLedOn: { backgroundColor: SERUM.green, shadowColor: SERUM.green, shadowOpacity: 0.9, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } },
  tabText: { ...cond(700), fontSize: 12, letterSpacing: 1.6, color: SERUM.label },
  play: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', paddingLeft: 2 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logo: { ...cond(700), fontSize: 18, letterSpacing: 2.4, color: SERUM.text, lineHeight: 20, fontStyle: 'italic' },
  kind: { ...cond(600), fontSize: 10, letterSpacing: 4, color: SERUM.label, lineHeight: 12 },
  step: { paddingHorizontal: 11, height: 44, justifyContent: 'center' },
  stepNarrow: { paddingHorizontal: 7 },
  stepText: { color: SERUM.label, fontSize: 11 },
  name: { flex: 1, alignItems: 'center', justifyContent: 'center', minWidth: 0 },
  nameText: { ...mono(500), fontSize: 14, letterSpacing: 0.8, color: SERUM.text, textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4 },
  nameSub: { ...mono(), fontSize: 9, letterSpacing: 1.2, color: SERUM.label, marginTop: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  list: { marginTop: 10, borderWidth: 1, borderColor: SERUM.insetEdge, borderRadius: 4, overflow: 'hidden', backgroundColor: SERUM.inset },
  row: { paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#1c2227' },
  rowOn: { backgroundColor: 'rgba(92,184,240,0.12)' },
  rowName: { ...cond(700), fontSize: 15, letterSpacing: 1, color: SERUM.text },
  rowHint: { color: SERUM.label, fontSize: 11.5, marginTop: 2, ...mono() },
  hint: { color: SERUM.label, fontSize: 11.5, lineHeight: 16, marginTop: 6 },
  change: { alignSelf: 'flex-start', paddingVertical: 6 },
  changeText: { ...cond(600), fontSize: 12, letterSpacing: 1.6, color: SERUM.label, textDecorationLine: 'underline' },
});
