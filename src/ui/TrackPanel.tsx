import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { DEVICE_DEFS } from '../audio/devices';
import { paramDef } from '../lib/automation';
import { sidechainSources } from '../lib/sidechain';
import { clampChannel } from '../audio/midiOutMath';
import { enableMidi, setTrackMidiOut, testMidiOutput } from '../lib/midiControl';
import { djFilter, fxIsDefault, trackFx } from '../audio/fx';
import { FEATURES } from '../lib/features';
import { INSTRUMENT_KINDS, instrumentKind, presetById, withInstrumentKind } from '../audio/presets';
import { C, font } from '../constants/theme';
import { createMidiClipOnTrack, deleteSelectedTrack, duplicateSelectedTrack, freezeSelectedTrack, importMidiToTrack, unfreezeSelectedTrack } from '../lib/actions';
import { MAX_TRACK_NAME, TRACK_COLORS, groupMembers, groupOf, groupTracks, mapTrack, moveTrack, renameTrack, setTrackGroup, setTrackKind, trackKind, trackSynth, ungroup } from '../lib/project';
import { getState, setState, toast, updateProject, useStore } from '../lib/store';
import { VOCAL_CHAIN_FULL, hasVocalChain, vocalChainFits, withVocalChain } from '../lib/vocalFx';
import type { Track, TrackFx } from '../types';
import { confirmDestructive } from './confirm';
import { Trash } from './icons';
import { Btn, Chip, Section, Txt } from './kit';
import { hz, Param, pct } from './Param';
import { Sheet } from './Sheet';

/** Rename, recolour or delete the selected track. Saves as you type; leaving the field empty restores the old name. */
export function TrackPanel() {
  const track = useStore((st) => st.project.tracks.find((t) => t.id === st.selectedTrackId));
  const project = useStore((st) => st.project);
  const [draft, setDraft] = useState<string | null>(null);
  if (!track) {
    return (
      <Sheet title="Spur">
        <Txt style={s.note}>Tippe im Arrangement auf eine Spur, um sie umzubenennen.</Txt>
      </Sheet>
    );
  }
  const trackId = track.id;
  const trackIndex = project.tracks.findIndex((t) => t.id === trackId);
  const synth = trackSynth(track);
  const kind = trackKind(track);
  const devices = track.devices ?? [];
  const pickKind = (k: 'audio' | 'midi') => {
    if (k === kind) return;
    if (track.clips.length) {
      toast('Die Spur hat noch Clips. Lösche sie zuerst, dann kannst du den Typ ändern.');
      return;
    }
    updateProject((p) => setTrackKind(p, trackId, k), { reschedule: false });
  };
  const value = draft ?? track.name;
  const preset = presetById(synth.preset);
  const soundName = preset ? preset.name : synth.wave === 'sample' ? 'Sample-Instrument' : synth.wave === 'kick' ? 'Synth-Kick' : synth.wave === 'noise' ? 'Noise / Hat' : synth.wave === 'kickbuilder' ? 'Kick Builder' : synth.preset === undefined && !track.synth ? 'Standard-Saw' : 'Eigener Sound';
  const fx = trackFx(track.fx);
  /** Effect knobs act on the running mix (no rescheduling); a drag is one undo step. */
  const setFx = (patch: TrackFx) =>
    updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, fx: { ...t.fx, ...patch } })), { reschedule: false });
  const change = (text: string) => {
    setDraft(text);
    // The name updates live (it is what the headers and the mixer show); empty only while typing.
    updateProject((p) => renameTrack(p, trackId, text), { reschedule: false });
  };
  const finish = () => {
    if (!value.trim()) updateProject((p) => renameTrack(p, trackId, track.name || 'Spur'), { reschedule: false });
    else if (value !== value.trim()) updateProject((p) => renameTrack(p, trackId, value.trim()), { reschedule: false });
    setDraft(null);
    setState({ panel: 'none' });
  };

  const remove = async () => {
    await deleteSelectedTrack(confirmDestructive, trackId);
    if (!getState().project.tracks.some((t) => t.id === trackId)) setState({ panel: 'none' });
  };

  const lanes = track.automation?.length ?? 0;
  const noteFx = track.arp?.on ? 'Arpeggiator an' : track.seq?.on ? 'Sequencer an' : 'aus';

  return (
    <Sheet title="Spur bearbeiten">
      <Section title="Name & Farbe">
        <TextInput
          style={s.input}
          value={value}
          maxLength={MAX_TRACK_NAME}
          selectTextOnFocus
          returnKeyType="done"
          onChangeText={change}
          onBlur={() => {
            if (!value.trim()) updateProject((p) => renameTrack(p, trackId, 'Spur'), { reschedule: false });
          }}
          onSubmitEditing={finish}
          accessibilityLabel="Spurname"
        />
        <View style={s.swatches}>
          {TRACK_COLORS.map((color) => (
            <Pressable
              key={color}
              accessibilityLabel={`Farbe ${color}`}
              accessibilityState={{ selected: track.color === color }}
              hitSlop={4}
              onPress={() => updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, color })), { reschedule: false })}
              style={[s.swatch, { backgroundColor: color }, track.color === color && s.swatchOn]}
            />
          ))}
        </View>
      </Section>

      {/* What a producer reaches for most sits on top as big tiles; the rarer settings follow below. */}
      <View style={s.tiles}>
        {kind === 'midi' && (
          <>
            <Tile title="＋ MIDI-Clip" sub="am Playhead" primary label="MIDI-Clip am Playhead" onPress={() => createMidiClipOnTrack(trackId)} />
            <Tile title="Sound" sub={soundName} label="Sound bearbeiten" onPress={() => setState({ panel: 'instrument' })} />
          </>
        )}
        <Tile title="Geräte" sub={devices.length ? devices.map((d) => DEVICE_DEFS[d.type]?.label ?? d.type).join(' → ') : 'leer'} label="Geräte öffnen" onPress={() => setState({ devicesFor: 'track', panel: 'devices' })} />
        <Tile
          title="Automation"
          sub={lanes ? track.automation!.map((l) => paramDef(track, l.param).label).join(', ') : 'keine Kurven'}
          label="Automation öffnen"
          onPress={() => setState({ panel: 'automation' })}
        />
        {kind === 'midi' && (
          <>
            <Tile title="Arp · Seq" sub={noteFx} label="MIDI-Effekte öffnen" onPress={() => setState({ panel: 'notefx' })} />
            <Tile title=".mid laden" sub="Datei importieren" label=".mid importieren" onPress={() => void importMidiToTrack(trackId)} />
          </>
        )}
      </View>

      {kind === 'midi' && (
        <Section title="Instrument">
          <View style={s.buttons}>
            {INSTRUMENT_KINDS.filter((k) => k.kind !== 'synth' || FEATURES.synths || instrumentKind(synth.wave) === 'synth').map((k) => (
              <Chip
                key={k.kind}
                variant={instrumentKind(synth.wave) === k.kind ? 'on' : 'ghost'}
                accessibilityLabel={`Instrument ${k.title}`}
                onPress={() => {
                  if (instrumentKind(synth.wave) === k.kind) return;
                  updateProject((p) => mapTrack(p, trackId, (t) => withInstrumentKind(t, k.kind, getState().samples[0]?.id)));
                  if (k.kind === 'sample' && !getState().samples.length) toast('Lade zuerst ein Sample in die Bibliothek.');
                }}
              >
                {k.title}
              </Chip>
            ))}
          </View>
          <Txt style={s.note}>Ein anderes Instrument ersetzt den Klang der Spur (ihre Effekte werden zurückgesetzt).</Txt>
        </Section>
      )}

      {kind === 'midi' && <MidiOutSection track={track} />}

      <Section title="Effekte">
        {kind === 'audio' && <VocalFxChip track={track} />}
        <Param
          label="Filter"
          value={fx.filter}
          min={-1}
          max={1}
          text={filterText(fx.filter)}
          onChange={(v) => setFx({ filter: Math.abs(v) < 0.05 ? 0 : Math.round(v * 100) / 100 })}
        />
        <Param label="Drive" value={fx.drive} min={0} max={1} text={pct(fx.drive)} onChange={(v) => setFx({ drive: Math.round(v * 100) / 100 })} />
        <Param label="Reverb" value={fx.reverb} min={0} max={1} text={pct(fx.reverb)} onChange={(v) => setFx({ reverb: Math.round(v * 100) / 100 })} />
        <Param label="Delay" value={fx.delay} min={0} max={1} text={pct(fx.delay)} onChange={(v) => setFx({ delay: Math.round(v * 100) / 100 })} />
        <Param
          label="Pump"
          value={fx.pump}
          min={0}
          max={1}
          text={pct(fx.pump)}
          onChange={(v) => updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, fx: { ...t.fx, pump: Math.round(v * 100) / 100 } })), { merge: true })}
        />
        {fx.pump > 0 && (
          <View style={[s.buttons, { marginBottom: 6 }]}>
            <Txt style={s.note}>Pumpt auf:</Txt>
            <Chip variant={!track.fx?.pumpFrom ? 'on' : 'ghost'} textStyle={{ fontSize: 12 }} onPress={() => updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, fx: { ...t.fx, pumpFrom: undefined } })))}>
              Jeden Beat
            </Chip>
            {sidechainSources(project, trackId).map((src) => (
              <Chip key={src.id} variant={track.fx?.pumpFrom === src.id ? 'on' : 'ghost'} accessibilityLabel={`Sidechain von ${src.name}`} textStyle={{ fontSize: 12 }} onPress={() => updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, fx: { ...t.fx, pumpFrom: src.id } })))}>
                {`Kick von ${src.name}`}
              </Chip>
            ))}
          </View>
        )}
        <Param label="Pan" value={fx.pan} min={-1} max={1} text={panText(fx.pan)} onChange={(v) => setFx({ pan: Math.abs(v) < 0.05 ? 0 : Math.round(v * 100) / 100 })} />
        <Txt style={[s.note, { marginTop: 10 }]}>Filter: links Lowpass, rechts Highpass. Pump duckt die Spur wie ein Sidechain zur Kick. Delay im punktierten Achtel.</Txt>
        {!fxIsDefault(track.fx) && (
          <View style={[s.buttons, { marginTop: 10 }]}>
            <Btn small onPress={() => updateProject((p) => mapTrack(p, trackId, (t) => ({ ...t, fx: undefined })), { reschedule: false })}>
              Effekte aus
            </Btn>
          </View>
        )}
      </Section>

      <Section title="Position und Kopie">
        <View style={s.buttons}>
          <Btn small disabled={trackIndex <= 0} accessibilityLabel="Spur nach oben" onPress={() => updateProject((p) => moveTrack(p, trackId, -1), { reschedule: false })}>
            ▲ Nach oben
          </Btn>
          <Btn small disabled={trackIndex >= project.tracks.length - 1} accessibilityLabel="Spur nach unten" onPress={() => updateProject((p) => moveTrack(p, trackId, 1), { reschedule: false })}>
            ▼ Nach unten
          </Btn>
          <Btn small accessibilityLabel="Spur duplizieren" onPress={duplicateSelectedTrack}>
            ⧉ Duplizieren
          </Btn>
        </View>
        <Txt style={s.note}>{`Spur ${trackIndex + 1} von ${project.tracks.length}.`}</Txt>
      </Section>

      <GroupSection trackId={trackId} />

      {kind !== 'group' && (
        <Section title="Spurtyp">
          <View style={s.buttons}>
            <Chip variant={kind === 'audio' ? 'on' : 'ghost'} onPress={() => pickKind('audio')}>
              Audio
            </Chip>
            <Chip variant={kind === 'midi' ? 'on' : 'ghost'} onPress={() => pickKind('midi')}>
              MIDI
            </Chip>
          </View>
          <Txt style={s.note}>Nur bei leeren Spuren änderbar.</Txt>
        </Section>
      )}

      {kind !== 'group' && (
        <Section title="Einfrieren">
          <Txt style={s.note}>
            {track.frozen
              ? 'Eingefroren: spielt als fertiges Audio. Änderst du Clips, Instrument, Geräte oder Effekte, taut sie von selbst auf.'
              : 'Rechnet die Spur zu Audio und schont die CPU am iPhone. Lautstärke bleibt live.'}
          </Txt>
          <View style={s.buttons}>
            {track.frozen ? (
              <Btn accessibilityLabel="Spur auftauen" onPress={() => void unfreezeSelectedTrack()}>
                ❄ Auftauen
              </Btn>
            ) : (
              <Btn disabled={!track.clips.length} accessibilityLabel="Spur einfrieren" onPress={() => void freezeSelectedTrack()}>
                ❄ Einfrieren
              </Btn>
            )}
          </View>
        </Section>
      )}

      <View style={{ flexDirection: 'row', marginTop: 4, marginBottom: 8 }}>
        <Btn kind="danger" onPress={() => void remove()}>
          <Trash size={16} color={C.danger} />
          Spur löschen
        </Btn>
      </View>
    </Sheet>
  );
}

/**
 * External instrument: the track's notes (after arpeggiator / sequencer) go to a hardware synth on the MIDI output, in time
 * with the song. The synth's sound comes out of the synth itself, not out of SAMPLEVX.
 */
function MidiOutSection({ track }: { track: Track }) {
  const midi = useStore((st) => st.midi);
  const on = !!track.midiOut?.on;
  const channel = clampChannel(track.midiOut?.channel ?? 1);
  const internal = !!track.midiOut?.internal;
  return (
    <Section title="Externes Gerät (MIDI Out)">
      <View style={s.buttons}>
        <Chip variant={!on ? 'on' : 'ghost'} accessibilityLabel="Externes Gerät aus" onPress={() => setTrackMidiOut(track.id, { on: false })}>
          Aus
        </Chip>
        <Chip variant={on ? 'on' : 'ghost'} accessibilityLabel="Externes Gerät an" onPress={() => setTrackMidiOut(track.id, { on: true })}>
          An
        </Chip>
      </View>
      {on && (
        <>
          <View style={[s.buttons, { marginTop: 10, alignItems: 'center' }]}>
            <Btn small disabled={channel <= 1} accessibilityLabel="MIDI-Kanal tiefer" onPress={() => setTrackMidiOut(track.id, { channel: channel - 1 })}>
              −
            </Btn>
            <Txt style={s.channel}>{`Kanal ${channel}`}</Txt>
            <Btn small disabled={channel >= 16} accessibilityLabel="MIDI-Kanal höher" onPress={() => setTrackMidiOut(track.id, { channel: channel + 1 })}>
              ＋
            </Btn>
            <Btn small accessibilityLabel="Testton an das externe Gerät" onPress={() => testMidiOutput(channel)}>
              Testton
            </Btn>
          </View>
          <View style={[s.buttons, { marginTop: 10, alignItems: 'center' }]}>
            <Txt style={s.note}>Sound der Spur:</Txt>
            <Chip variant={!internal ? 'on' : 'ghost'} textStyle={{ fontSize: 12 }} accessibilityLabel="Nur das externe Gerät spielt" onPress={() => setTrackMidiOut(track.id, { internal: false })}>
              Stumm
            </Chip>
            <Chip variant={internal ? 'on' : 'ghost'} textStyle={{ fontSize: 12 }} accessibilityLabel="Sound der Spur spielt mit" onPress={() => setTrackMidiOut(track.id, { internal: true })}>
              Spielt mit
            </Chip>
          </View>
          {!midi.supported ? (
            <Txt style={[s.note, { color: C.danger }]}>Hier kann SAMPLEVX kein MIDI senden: Browser auf dem iPhone dürfen das nicht. Es geht in Chrome am PC oder auf Android und in der installierten iPhone-App.</Txt>
          ) : !midi.enabled ? (
            <View style={[s.buttons, { marginTop: 10 }]}>
              <Btn small kind="primary" accessibilityLabel="MIDI einschalten" onPress={() => void enableMidi()}>
                MIDI einschalten
              </Btn>
            </View>
          ) : (
            <Txt style={[s.note, !midi.out && { color: C.danger }]}>
              {midi.out ? `Sendet an „${midi.out.name}“.` : 'Kein MIDI-Ausgang gefunden. Stecke das Gerät per USB an oder verbinde es per Bluetooth.'}
            </Txt>
          )}
          <View style={[s.buttons, { marginTop: 10 }]}>
            <Btn small accessibilityLabel="MIDI-Einstellungen öffnen" onPress={() => setState({ panel: 'midi' })}>
              MIDI-Einstellungen …
            </Btn>
          </View>
        </>
      )}
      <Txt style={s.note}>
        Die Noten der Spur (mit Arpeggiator / Sequencer) gehen im Takt an einen Hardware-Synth, z. B. den M-VAVE FM-1. Sein Klang kommt aus dem Gerät selbst; im Export ist er nur, wenn du ihn als Audio aufnimmst.
      </Txt>
    </Section>
  );
}

/** A big tap target for one of the track's main views: title, one line of what is there now. */
function Tile({ title, sub, label, primary, onPress }: { title: string; sub: string; label: string; primary?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.tile, primary && s.tilePrimary, pressed && { opacity: 0.7 }]}>
      <Txt numberOfLines={1} style={[s.tileTitle, primary && { color: C.accentInk }]}>
        {title}
      </Txt>
      <Txt numberOfLines={1} style={[s.tileSub, primary && { color: C.accentInk, opacity: 0.75 }]}>
        {sub}
      </Txt>
    </Pressable>
  );
}

const panText = (v: number) => (!v ? 'Mitte' : `${Math.round(Math.abs(v) * 100)} ${v < 0 ? 'L' : 'R'}`);
const filterText = (v: number) => (!v ? 'Aus' : v < 0 ? `LP ${hz(djFilter(v).lowpass)}` : `HP ${hz(djFilter(v).highpass)}`);
/** Which group a track plays through, or (for a group) which tracks it holds. */
function GroupSection({ trackId }: { trackId: string }) {
  const project = useStore((st) => st.project);
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return null;
  const set = (fn: (p: typeof project) => typeof project) => updateProject(fn, { reschedule: false });
  if (trackKind(track) === 'group') {
    const members = groupMembers(project, trackId);
    const free = project.tracks.filter((t) => trackKind(t) !== 'group' && t.groupId !== trackId);
    return (
      <Section title="Gruppe">
        <Txt style={s.note}>
          {members.length
            ? `Spuren in dieser Gruppe: ${members.map((m) => m.name).join(', ')}. Sie laufen durch die Geräte, Effekte und den Fader dieser Spur.`
            : 'Noch leer. Füge Spuren hinzu: sie laufen dann durch die Geräte, Effekte und den Fader der Gruppe (zum Beispiel alle Drums in einen Bus).'}
        </Txt>
        <View style={s.buttons}>
          {free.map((t) => (
            <Chip key={t.id} variant="ghost" textStyle={{ fontSize: 12 }} accessibilityLabel={`${t.name} zur Gruppe hinzufügen`} onPress={() => set((p) => setTrackGroup(p, t.id, trackId))}>
              {`+ ${t.name}`}
            </Chip>
          ))}
          {members.map((m) => (
            <Chip key={m.id} variant="on" textStyle={{ fontSize: 12 }} accessibilityLabel={`${m.name} aus der Gruppe nehmen`} onPress={() => set((p) => setTrackGroup(p, m.id, null))}>
              {`${m.name} ✕`}
            </Chip>
          ))}
        </View>
        <View style={[s.buttons, { marginTop: 8 }]}>
          <Btn small accessibilityLabel="Gruppe auflösen" onPress={() => { set((p) => ungroup(p, trackId)); setState({ panel: 'none', selectedTrackId: null }); }}>
            Gruppe auflösen
          </Btn>
        </View>
      </Section>
    );
  }
  const groups = project.tracks.filter((t) => trackKind(t) === 'group');
  const current = groupOf(project, track);
  return (
    <Section title="Gruppe">
      <View style={s.buttons}>
        <Chip variant={!current ? 'on' : 'ghost'} onPress={() => set((p) => setTrackGroup(p, trackId, null))}>
          Keine (Master)
        </Chip>
        {groups.map((g) => (
          <Chip key={g.id} variant={current?.id === g.id ? 'on' : 'ghost'} accessibilityLabel={`In Gruppe ${g.name}`} onPress={() => set((p) => setTrackGroup(p, trackId, g.id))}>
            {g.name}
          </Chip>
        ))}
        <Chip variant="ghost" accessibilityLabel="Neue Gruppe aus dieser Spur" onPress={() => set((p) => groupTracks(p, [trackId]).project)}>
          ＋ Neue Gruppe
        </Chip>
      </View>
      <Txt style={s.note}>Eine Gruppe ist ein Bus mit eigenen Geräten, Effekten und Fader (Cmd/Strg+G).</Txt>
    </Section>
  );
}

const s = StyleSheet.create({
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  channel: { minWidth: 70, textAlign: 'center', fontSize: 14 },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: '#fff' },
  input: {
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    paddingHorizontal: 12,
    marginBottom: 8,
    color: C.text,
    ...font(400),
    fontSize: 14,
    outlineWidth: 0,
  },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  tile: { flexGrow: 1, flexBasis: '45%', minHeight: 58, justifyContent: 'center', gap: 2, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  tilePrimary: { backgroundColor: C.accent, borderColor: C.accent },
  tileTitle: { ...font(700), fontSize: 14 },
  tileSub: { color: C.muted, fontSize: 12 },
  note: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 4 },
  sampleList: { maxHeight: 176, marginTop: 8, borderWidth: 1, borderColor: C.line, borderRadius: 10 },
  sampleRow: { paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.line },
  sampleRowOn: { backgroundColor: 'rgba(198,255,61,0.08)' },
  sampleName: { fontSize: 13 },
});

/** One tap puts the techno vocal chain (EQ, compressor, warmth, echo, plate) in front of the track's devices; a second tap removes it. */
export function VocalFxChip({ track, compact }: { track: Track; compact?: boolean }) {
  const on = hasVocalChain(track);
  const toggle = () => {
    if (!on && !vocalChainFits(track)) {
      toast(VOCAL_CHAIN_FULL);
      return;
    }
    updateProject((p) => {
      let unchanged = true;
      const next = mapTrack(p, track.id, (t) => {
        const updated = withVocalChain(t, !on);
        unchanged = updated === t;
        return updated;
      });
      return unchanged ? p : next;
    }, { reschedule: false });
    toast(on ? 'Techno-Vocal-FX entfernt.' : `Techno-Vocal-FX auf „${track.name}“: EQ, Kompressor, Wärme, Echo 1/8 punktiert, Plate (in den Geräten einstellbar).`);
  };
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: compact ? 0 : 8, alignItems: 'center' }}>
      <Chip variant={on ? 'on' : 'ghost'} accessibilityLabel={on ? 'Techno-Vocal-FX entfernen' : 'Techno-Vocal-FX einschalten'} onPress={toggle} textStyle={compact ? { fontSize: 12 } : undefined}>
        {on ? '✓ Vocal-FX' : '✦ Techno-Vocal-FX'}
      </Chip>
    </View>
  );
}
