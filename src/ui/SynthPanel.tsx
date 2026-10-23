import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { presetById } from '../audio/presets';
import { mapTrack } from '../lib/project';
import { updateProject } from '../lib/store';
import { Txt } from './kit';
import { cond } from '../constants/theme';
import { ChangeInstrument, FxRack, Header, KeyboardPanel, PresetBrowser, stepPreset } from './synth/skin';
import { SynthPage, type SynthPageId, type Tab } from './synth/SynthPage';
import { synthLayout } from '../lib/synthView';
import { SERUM } from './synth/tint';
import { useInstrument } from './synth/useInstrument';
import { applyPreset } from '../audio/presets';

/** The pages of the synth's top bar, like Serum's: the oscillators and modulators, the mod matrix, and the track's effects. */
const PAGES: { id: SynthPageId; label: string }[] = [
  { id: 'osc', label: 'OSC' },
  { id: 'matrix', label: 'MATRIX' },
  { id: 'fx', label: 'FX' },
];
/** A phone gets one tab row: the sections of the OSC page next to the other pages. */
const PHONE_PAGES: { id: Tab | Exclude<SynthPageId, 'osc'>; label: string }[] = [
  { id: 'osc', label: 'OSC' },
  { id: 'filter', label: 'FILTER' },
  { id: 'mod', label: 'MOD' },
  { id: 'matrix', label: 'MATRIX' },
  { id: 'fx', label: 'FX' },
];
/** The dark frame around the plugin's panels. */
const PAD = 6;

/**
 * The synth, laid out like Serum 2: the top bar (preset switcher, the OSC / MATRIX / FX pages, level), the page, and the keyboard
 * underneath. It only ever shows the synth: the sampler and the drum instruments have their own panels.
 */
export function SynthPanel({ width }: { width: number }) {
  const { track, synth, fx, trackId, set, setB, setMods, setMod, setFx, hear } = useInstrument();
  const [browse, setBrowse] = useState(false);
  const [keysLow, setKeysLow] = useState(48);
  const [page, setPage] = useState<string>('osc');
  if (!track || !synth || !fx) return null;
  const current = presetById(synth.preset);
  const pick = (id: string) => {
    const preset = presetById(id);
    if (!preset) return;
    updateProject((p) => mapTrack(p, trackId, (t) => applyPreset(t, preset)));
    hear(preset.synth, preset.note);
    setKeysLow(Math.max(24, Math.floor((preset.note - 12) / 12) * 12));
  };
  const inner = width - 2 * PAD;
  const phone = synthLayout(inner) === 'tabs';
  // on a phone FILTER and MOD are sections of the OSC page; on a wider screen the page shows them all at once
  const section = phone && (page === 'osc' || page === 'filter' || page === 'mod') ? (page as Tab) : undefined;
  const shown: SynthPageId = page === 'matrix' || page === 'fx' ? page : 'osc';
  return (
    <View style={{ gap: PAD, padding: PAD, borderRadius: 7, backgroundColor: SERUM.bg }}>
      <Header
        track={track}
        synth={synth}
        name={current ? current.name : track.synth ? 'Eigener Sound' : 'Standard-Synth'}
        sub={current?.category ?? 'Synth'}
        onStep={(d) => stepPreset(track, synth, d, hear)}
        onTitle={() => setBrowse((v) => !v)}
        onPlay={() => hear(synth, current?.note ?? 48)}
        onLevel={(v) => set({ gainDb: v })}
        browsable={browse ? <PresetBrowser track={track} synth={synth} onPick={pick} /> : undefined}
        tabs={phone ? PHONE_PAGES : PAGES}
        tab={phone || shown !== 'osc' ? page : 'osc'}
        onTab={setPage}
      />
      {shown === 'fx' ? <FxRack fx={fx} setFx={setFx} /> : <SynthPage synth={synth} width={inner} page={shown} section={section} set={set} setB={setB} setMods={setMods} setMod={setMod} />}
      <KeyboardPanel low={keysLow} onLow={setKeysLow} onKey={(p) => hear(synth, p)} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
        <Pressable accessibilityLabel="Sound zurücksetzen" onPress={() => updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, synth: undefined })))} style={{ paddingVertical: 6 }}>
          <Txt style={{ ...cond(600), fontSize: 12, letterSpacing: 1.6, color: SERUM.label, textDecorationLine: 'underline' }}>Zurücksetzen</Txt>
        </Pressable>
        <ChangeInstrument />
      </View>
    </View>
  );
}
