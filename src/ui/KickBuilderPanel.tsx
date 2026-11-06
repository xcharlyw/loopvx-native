import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { TYPE_LABEL } from '../audio/category';
import { engine } from '../audio/engine';
import { autoAlignKick, type LayerAudio } from '../audio/kickAlign';
import { KICK_PARTS, KICK_PART_LABEL, KICK_PART_TYPE, MAX_DELAY_MS, MAX_LAYER_DB, MIN_LAYER_DB, kickLayerOf, withKickLayer } from '../audio/kickbuilder';
import { C, font } from '../constants/theme';
import { sampleTypeOf } from '../lib/sampleType';
import { errorText, toast } from '../lib/store';
import { toMono } from '../audio/tempo';
import type { KickPart, Sample } from '../types';
import { Txt } from './kit';
import { ChangeInstrument, DB, FxRack, Header, Knob, KnobRow, Panel } from './synth/skin';
import { useInstrument } from './synth/useInstrument';

const MS = (v: number) => `${Math.round(v)} ms`;
const clean = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '');

/**
 * The Kick Builder (Karl: "all that is part of a kick builder, make a plugin for that"): the parts of a kick (Attack, Body, Rumble, GateFx, Drive)
 * are library samples that play together on every note, each with its own level, mute and a small delay to line up the phase. The sample list of
 * a part shows the library's samples of the fitting type (Attack, Body, Rumble, GateFx, Schranz) and can be widened to every sample.
 */
export function KickBuilderPanel({ width: _width }: { width: number }) {
  const { track, synth, fx, samples, set, setFx, hear } = useInstrument();
  const [open, setOpen] = useState<KickPart | null>(null);
  const [all, setAll] = useState(false);
  const [aligning, setAligning] = useState(false);
  if (!track || !synth || !fx) return null;
  const used = KICK_PARTS.filter((p) => kickLayerOf(synth, p).sampleId);
  // Lines the layers up and balances them (kickAlign.ts); one undo step, the knobs stay free to change afterwards.
  const align = async () => {
    setAligning(true);
    try {
      const audio: LayerAudio[] = [];
      for (const part of used) {
        const buffer = await engine.loadBuffer(kickLayerOf(synth, part).sampleId!);
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
        audio.push({ part, data: toMono(channels), sampleRate: buffer.sampleRate });
      }
      const fits = autoAlignKick(audio);
      let layers = synth;
      for (const [part, fit] of fits) layers = withKickLayer(layers, part, fit);
      set({ kickLayers: layers.kickLayers });
      toast(`${fits.size} Layer ausgerichtet: gemeinsamer Start, Pegel gegen den Body. Hör es dir an und stell nach Gehör nach.`);
      hear(layers, 60);
    } catch (e) {
      toast(`Ausrichten ging nicht: ${errorText(e)}`, 'error');
    } finally {
      setAligning(false);
    }
  };
  const setLayer = (part: KickPart, patch: Parameters<typeof withKickLayer>[2]) => set({ kickLayers: withKickLayer(synth, part, patch).kickLayers });
  const nameOf = (id?: string) => (id ? clean(samples.find((x) => x.id === id)?.name ?? 'Sample fehlt') : 'Kein Sample');
  const choices = (part: KickPart): Sample[] =>
    samples
      .filter((x) => all || sampleTypeOf(x) === KICK_PART_TYPE[part])
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 200);

  return (
    <View style={{ gap: 10 }}>
      <Header track={track} synth={synth} name="Kick Builder" sub="Attack · Body · Rumble · GateFx · Drive" onLevel={(v) => set({ gainDb: v })} onPlay={() => hear(synth, 60)} />
      <Panel title="LAYER">
        {KICK_PARTS.map((part) => {
          const layer = kickLayerOf(synth, part);
          const isOpen = open === part;
          const list = isOpen ? choices(part) : [];
          return (
            <View key={part} style={s.part}>
              <View style={s.head}>
                <Pressable accessibilityLabel={`${KICK_PART_LABEL[part]} ${layer.muted ? 'einschalten' : 'stumm'}`} onPress={() => setLayer(part, { muted: !layer.muted })} style={[s.led, !layer.muted && layer.sampleId ? s.ledOn : undefined]} />
                <Txt style={s.partName}>{KICK_PART_LABEL[part].toUpperCase()}</Txt>
                <Pressable accessibilityLabel={`${KICK_PART_LABEL[part]}: Sample wählen`} onPress={() => setOpen(isOpen ? null : part)} style={s.pick}>
                  <Txt numberOfLines={1} style={[s.pickText, !layer.sampleId && { color: C.muted }]}>
                    {nameOf(layer.sampleId)}
                  </Txt>
                </Pressable>
                {layer.sampleId ? (
                  <Pressable accessibilityLabel={`${KICK_PART_LABEL[part]} entfernen`} onPress={() => setLayer(part, { sampleId: undefined })} style={s.clear}>
                    <Txt style={s.clearText}>✕</Txt>
                  </Pressable>
                ) : null}
              </View>
              <KnobRow>
                <Knob label="Pegel" size={44} width={60} value={layer.gainDb} min={MIN_LAYER_DB} max={MAX_LAYER_DB} step={0.5} reset={0} format={DB} onChange={(v) => setLayer(part, { gainDb: Math.round(v * 2) / 2 })} />
                <Knob label="Versatz" size={44} width={60} value={layer.delayMs ?? 0} min={0} max={MAX_DELAY_MS} step={1} reset={0} format={MS} onChange={(v) => setLayer(part, { delayMs: Math.round(v) })} />
              </KnobRow>
              {isOpen && (
                <View style={s.list}>
                  <Pressable accessibilityLabel="Alle Samples zeigen" onPress={() => setAll(!all)} style={s.scope}>
                    <Txt style={s.scopeText}>{all ? 'Alle Samples' : `Nur ${TYPE_LABEL[KICK_PART_TYPE[part]]}`} · tippen zum Wechseln</Txt>
                  </Pressable>
                  <ScrollView style={{ maxHeight: 200 }} nestedScrollEnabled>
                    {list.length === 0 && <Txt style={s.empty}>Keine passenden Samples in der Library.</Txt>}
                    {list.map((x) => (
                      <Pressable
                        key={x.id}
                        accessibilityLabel={x.name}
                        onPress={() => {
                          setLayer(part, { sampleId: x.id });
                          setOpen(null);
                        }}
                        style={[s.item, x.id === layer.sampleId && s.itemOn]}
                      >
                        <Txt numberOfLines={1} style={s.itemText}>
                          {clean(x.name)}
                        </Txt>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              )}
            </View>
          );
        })}
        {used.length >= 1 && (
          <Pressable accessibilityLabel="Layer automatisch ausrichten" disabled={aligning} onPress={() => void align()} style={[s.align, aligning && { opacity: 0.5 }]}>
            <Txt style={s.alignText}>{aligning ? 'Richte aus …' : 'Auto-Ausrichten (Start + Pegel)'}</Txt>
          </Pressable>
        )}
        <Txt style={s.note}>Alle Layer spielen zusammen bei jeder Note, die Tonhöhe der Note spielt keine Rolle. Mit „Versatz“ startest du einen Layer etwas später, um Body und Rumble phasenrichtig zu legen. Zeichne einen Kick-Rhythmus als MIDI-Clip, zum Beispiel vier Noten pro Takt.</Txt>
      </Panel>
      <FxRack fx={fx} setFx={setFx} />
      <ChangeInstrument />
    </View>
  );
}

const s = StyleSheet.create({
  part: { gap: 6, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  led: { width: 14, height: 14, borderRadius: 7, backgroundColor: C.dim },
  ledOn: { backgroundColor: C.accent },
  partName: { ...font(700), fontSize: 12, letterSpacing: 1.4, width: 62, color: C.text },
  pick: { flex: 1, minHeight: 36, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  pickText: { fontSize: 12, color: C.text },
  clear: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
  clearText: { color: C.muted, fontSize: 14 },
  list: { gap: 4 },
  scope: { paddingVertical: 6 },
  scopeText: { color: C.accent, fontSize: 11 },
  item: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: C.lineSoft },
  itemOn: { backgroundColor: 'rgba(198,255,61,0.12)' },
  itemText: { fontSize: 12, color: C.text },
  empty: { color: C.muted, fontSize: 12, paddingVertical: 8 },
  align: { marginTop: 10, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: C.accent },
  alignText: { color: C.accent, fontSize: 13, ...font(700) },
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 8 },
});
