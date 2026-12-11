import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { APP_NAME } from '../config';
import { C, font, mono } from '../constants/theme';
import { engine } from '../audio/engine';
import { formatBarPosition, formatClock, secondsPerBar } from '../audio/timing';
import { setCursor, togglePlay } from '../lib/actions';
import { toggleTrackRecording } from '../lib/trackRecording';
import { KEYS } from '../lib/project';
import { setMetronome, setState, updateProject, useStore } from '../lib/store';
import { toggleBrowser } from './commands';
import { useEngine, usePlayhead, useSmall } from './hooks';
import { NATIVE_TABS } from '../lib/nativeTabs';
import { useSession } from '../lib/supabase';
import { totalUnread, useSocial } from '../lib/social';
import { Export, LibraryIcon, LoopIcon, Metronome, More, Play, Rewind, SelectArrow, Stop, Users } from './icons';
import { Badge, IconBtn, Mono, Pill, PillGroup, Spacer, Txt, iconColor } from './kit';

function Position({ small }: { small: boolean }) {
  const bpm = useStore((s) => s.project.bpm);
  const pos = usePlayhead();
  return (
    <Pill style={small && sm.pill}>
      {!small && <Mono>{formatClock(pos * secondsPerBar(bpm))}</Mono>}
      <Mono>{formatBarPosition(pos)}</Mono>
    </Pill>
  );
}

function KeyPicker({ small }: { small: boolean }) {
  const key = useStore((s) => s.project.key);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<View>(null);
  const show = () => {
    // The list opens right under the button, not in the middle of the screen.
    if (box.current?.measureInWindow) box.current.measureInWindow((x, y, _w, h) => (setAnchor({ x, y: y + h + 4 }), setOpen(true)));
    else setOpen(true);
  };
  return (
    <>
      <Pill style={small && sm.pill} onPress={show}>
        <View ref={box} style={s.select}>
          <Mono numberOfLines={1} style={{ paddingLeft: 4, maxWidth: (small ? 78 : 96) - 14 }}>
            {key}
          </Mono>
          <SelectArrow />
        </View>
      </Pill>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={[s.menuBackdrop, anchor && { alignItems: 'flex-start', justifyContent: 'flex-start' }]} onPress={() => setOpen(false)}>
          <View style={[s.menu, anchor && { marginLeft: Math.max(8, anchor.x), marginTop: anchor.y }]}>
            <ScrollView>
              {KEYS.map((k) => (
                <Pressable
                  key={k}
                  style={[s.menuItem, k === key && s.menuItemOn]}
                  onPress={() => {
                    updateProject((p) => ({ ...p, key: k, scale: undefined }), { reschedule: false });
                    setOpen(false);
                  }}
                >
                  <Mono style={k === key && { color: C.accent }}>{k}</Mono>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

/** ● Record onto the selected track: tap to start (count-in, then the take), tap again to stop; long press for the settings. */
function RecBtn() {
  const recording = useStore((s) => s.recording);
  const view = useStore((s) => s.view);
  const [blink, setBlink] = useState(true);
  useEffect(() => {
    if (recording?.phase !== 'count') return;
    const t = setInterval(() => setBlink((b) => !b), 300);
    return () => clearInterval(t);
  }, [recording?.phase]);
  const phase = recording?.phase;
  return (
    <IconBtn
      accessibilityLabel={phase ? 'Aufnahme beenden' : 'Aufnehmen auf Spur'}
      accessibilityState={{ selected: !!phase }}
      disabled={view !== 'arrange' || phase === 'saving'}
      onPress={() => void toggleTrackRecording()}
      onLongPress={() => setState({ panel: 'record' })}
    >
      <Txt style={{ color: C.danger, fontSize: phase === 'rec' ? 15 : 17, lineHeight: 18, opacity: phase === 'count' && !blink ? 0.25 : phase === 'saving' ? 0.4 : 1 }}>{phase === 'rec' ? '■' : '●'}</Txt>
    </IconBtn>
  );
}

export function TopBar() {
  const project = useStore((s) => s.project);
  const metronome = useStore((s) => s.metronome);
  const browserOpen = useStore((s) => s.browserOpen);
  const playing = useEngine(() => engine.playing);
  const small = useSmall();
  const unread = useSocial((st) => totalUnread(st));
  const [bpmText, setBpmText] = useState<string | null>(null);

  const commitBpm = () => {
    const v = Number(bpmText?.replace(',', '.'));
    if (bpmText !== null && v >= 60 && v <= 220) updateProject((p) => ({ ...p, bpm: Math.round(v * 10) / 10 }));
    setBpmText(null);
  };

  const [brand, accent] = [APP_NAME.slice(0, -2), APP_NAME.slice(-2)];

  return (
    <View style={[s.bar, small && sm.bar]}>
      <Txt style={s.logo}>
        {brand}
        <Txt style={[s.logo, { color: C.accent, paddingHorizontal: 0 }]}>{accent}</Txt>
      </Txt>
      {/* Issue #141: the Library button sits on the left, above the browser column it opens. */}
      {!small && (
        <Pill accessibilityLabel="Sample-Library" onPress={toggleBrowser}>
          <LibraryIcon size={16} color={iconColor(browserOpen)} />
          <Txt style={browserOpen ? { color: C.accent } : undefined}>Library</Txt>
        </Pill>
      )}
      <Pill style={small && sm.pill} accessibilityLabel="Projekte" onPress={() => setState({ panel: 'projects' })}>
        <Txt numberOfLines={1} style={{ maxWidth: small ? 96 : 160 }}>
          {project.name}
        </Txt>
        <More size={16} />
      </Pill>

      {small && (
        <>
          <Spacer />
          {/* With the system tab bar (iPhone) Library and Chat live there; the menu stays up here. */}
          <Pill style={sm.pill} accessibilityLabel="Menü" onPress={() => setState({ panel: 'menu' })}>
            <Txt style={{ fontSize: 16, lineHeight: 18 }}>☰</Txt>
          </Pill>
          <Pill style={sm.pill} accessibilityLabel="Exportieren" onPress={() => setState({ panel: 'export' })}>
            <Export size={16} />
          </Pill>
          <AccountButton />
          <View style={s.break} />
        </>
      )}

      <PillGroup>
        {!small && (
          <IconBtn accessibilityLabel="Zum Anfang" onPress={() => setCursor(0)}>
            <Rewind size={16} />
          </IconBtn>
        )}
        <IconBtn accessibilityLabel="Play / Stop" onPress={() => void togglePlay()}>{playing ? <Stop size={16} /> : <Play size={16} />}</IconBtn>
        <RecBtn />
        <IconBtn accessibilityLabel="Loop" onPress={() => updateProject((p) => ({ ...p, loop: { ...p.loop, enabled: !p.loop.enabled } }))}>
          <LoopIcon size={16} color={iconColor(project.loop.enabled)} />
        </IconBtn>
        {/* On a phone the row is full; the metronome switch lives in the mixer there. */}
        {!small && (
          <IconBtn accessibilityLabel="Metronom" onPress={() => setMetronome(!metronome)}>
            <Metronome size={16} color={iconColor(metronome)} />
          </IconBtn>
        )}
      </PillGroup>

      <Position small={small} />

      <Pill style={small && sm.pill}>
        <TextInput
          style={[s.bpmInput, small && { width: 34 }]}
          inputMode="decimal"
          accessibilityLabel="Tempo (BPM)"
          value={bpmText ?? String(project.bpm)}
          onFocus={() => setBpmText(String(project.bpm))}
          onChangeText={setBpmText}
          onBlur={commitBpm}
          onSubmitEditing={commitBpm}
          selectTextOnFocus
        />
        <Mono style={s.muted}>BPM</Mono>
        {!small && <Mono style={s.muted}>4/4</Mono>}
      </Pill>

      <KeyPicker small={small} />

      {!small && (
        <>
          <Spacer />
          <Pill accessibilityLabel="Exportieren" onPress={() => setState({ panel: 'export' })}>
            <Export size={16} />
            <Txt>Export</Txt>
          </Pill>
          <Pill accessibilityLabel="Community" onPress={() => setState({ panel: 'community' })}>
            <Users size={16} />
            <Txt>Community</Txt>
            {unread > 0 && <Badge n={unread} />}
          </Pill>
          <AccountButton />
        </>
      )}
    </View>
  );
}

/** Issue #142: a round button with the account's initial at the right end opens Einstellungen (account, Drive sync). */
export function AccountButton() {
  const session = useSession();
  const email = session?.user.email ?? '';
  const initial = email ? email[0].toUpperCase() : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={email ? `Einstellungen (${email})` : 'Einstellungen'}
      onPress={() => setState({ panel: 'settings' })}
      hitSlop={6}
      style={({ pressed }) => [s.account, pressed && { opacity: 0.7 }]}>
      {initial ? <Txt style={s.accountText}>{initial}</Txt> : <Users size={16} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  account: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.accent,
  },
  accountText: { color: C.accentInk, ...font(700), fontSize: 15 },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.lineSoft,
    backgroundColor: C.bg,
    zIndex: 5,
  },
  logo: { ...font(700), fontSize: 20, letterSpacing: 1.2, paddingLeft: 2, paddingRight: 6 },
  break: { flexBasis: '100%', height: 0 },
  muted: { color: C.muted },
  select: { flexDirection: 'row', alignItems: 'center' },
  bpmInput: {
    width: 46,
    paddingVertical: 1,
    paddingLeft: 2,
    paddingRight: 1,
    textAlign: 'right',
    color: C.text,
    ...mono(),
    fontSize: 13,
    letterSpacing: 0.26,
    outlineWidth: 0,
  },
  menuBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  menu: {
    width: 200,
    maxHeight: 420,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 12,
    paddingVertical: 6,
  },
  menuItem: { paddingHorizontal: 14, paddingVertical: 8 },
  menuItemOn: { backgroundColor: C.panel2 },
});

const sm = StyleSheet.create({
  bar: { paddingVertical: 8, paddingHorizontal: 8, gap: 6 },
  pill: { paddingHorizontal: 8, gap: 4 },
});
