import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { instrumentKind } from '../audio/presets';
import { C, cond } from '../constants/theme';
import { loadSampleIntoSampler } from '../lib/actions';
import { trackKind, trackSynth } from '../lib/project';
import { useStore } from '../lib/store';
import { DrumPanel } from './DrumPanel';
import { KickBuilderPanel } from './KickBuilderPanel';
import { SamplerPanel } from './SamplerPanel';
import { Sheet } from './Sheet';
import { SynthPanel } from './SynthPanel';
import { Txt } from './kit';
import { useDropTarget } from './dnd';
import { loadSound } from '../lib/browserActions';

/**
 * The sound of the selected track. Each instrument has its own panel in the same plugin skin: the synth (`SynthPanel`), the sampler
 * (`SamplerPanel`) and the drum instruments (`DrumPanel`); which one a track has is chosen in the track sheet ("Instrument").
 * A sample dropped on the window makes the track a sampler, a sound from the browser replaces the instrument.
 */
export function InstrumentPanel() {
  const track = useStore((st) => st.project.tracks.find((t) => t.id === st.selectedTrackId));
  const [width, setWidth] = useState(330);
  const drop = useDropTarget('instrument', { sample: (p) => track && loadSampleIntoSampler(track.id, p.sampleId), sound: (p) => track && loadSound(p.presetId, track.id) });
  if (!track) {
    return (
      <Sheet title="Sound">
        <Txt style={s.note}>Wähle im Arrangement eine Spur aus.</Txt>
      </Sheet>
    );
  }
  // Only MIDI tracks play an instrument; an audio track's (unused) synth must not look editable.
  if (trackKind(track) !== 'midi') {
    return (
      <Sheet title="Sound">
        <Txt style={s.note}>„{track.name}“ ist keine MIDI-Spur. Ein Instrument (Synth, Sampler, Drums) spielt nur auf einer MIDI-Spur: wähle eine aus oder lege mit „+ MIDI“ eine neue an.</Txt>
      </Sheet>
    );
  }
  const kind = instrumentKind(trackSynth(track).wave);
  return (
    <Sheet title={kind === 'synth' ? 'Synth' : kind === 'sample' ? 'Sampler' : kind === 'kickbuilder' ? 'Kick Builder' : 'Drums'}>
      <View ref={drop.ref} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={drop.dragging ? [s.dropZone, drop.over && s.dropOver] : undefined}>
        {drop.dragging && <Txt style={[s.dropHint, drop.over && { color: C.accent }]}>{drop.over ? 'Loslassen: hier laden' : kind === 'kickbuilder' ? 'Hierher ziehen: Sample in die passende Kick-Schicht' : 'Hierher ziehen: Sample in den Sampler, Sound als Instrument'}</Txt>}
        {kind === 'synth' ? <SynthPanel width={width} /> : kind === 'sample' ? <SamplerPanel width={width} /> : kind === 'kickbuilder' ? <KickBuilderPanel width={width} /> : <DrumPanel width={width} />}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  dropZone: { borderWidth: 2, borderStyle: 'dashed', borderColor: C.line, borderRadius: 12, padding: 6 },
  dropOver: { borderColor: C.accent, backgroundColor: 'rgba(198,255,61,0.06)' },
  dropHint: { ...cond(700), fontSize: 13, letterSpacing: 1.6, color: C.muted, textAlign: 'center', paddingVertical: 8 },
  note: { color: C.muted, fontSize: 12, lineHeight: 17 },
});
