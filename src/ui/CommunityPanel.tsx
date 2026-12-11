import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { C, font } from '../constants/theme';
import { displayName } from '../lib/callMath';
import {
  addComment,
  deleteComment,
  deleteSharedSample,
  importSharedSample,
  listSharedSamples,
  loadFeedback,
  previewingShared,
  setReaction,
  setSampleVisibility,
  shareSample,
  togglePreviewShared,
  type SampleFeedback,
} from '../lib/community';
import { CATEGORY_COLORS, CATEGORY_LABELS } from '../lib/project';
import {
  COMMUNITY_PAGE,
  COMMUNITY_POLL_PAGES,
  VISIBILITY_LABELS,
  communitySampleId,
  emptySharedText,
  inSamplesTab,
  mergeRefreshed,
  mergeSharedList,
  reactionSummary,
  MAX_COMMENT,
  shareDoneText,
  friendIds,
  isShareable,
  isValidHandle,
  normalizeHandle,
  relationTo,
  roomTitle,
  sortRooms,
  type Relation,
} from '../lib/sharing';
import { pickAvatarImage } from '../lib/avatarImage';
import { createCollab, follow, useFriends, initSocial, nameOf, openDm, openRoom, removeAvatar, saveProfile, searchProfiles, setAvatar, unfollow, useSocial } from '../lib/social';
import { createReloadController } from '../lib/listReload';
import { errorText, getState, setState, toast, useStore, type CommunityTab } from '../lib/store';
import { signIn, useSession } from '../lib/supabase';
import type { CommunitySample, Profile, SampleCategory, SampleVisibility } from '../types';
import { confirmDestructive } from './confirm';
import { Check, Download, Play, Plus, Stop, Trash, Upload } from './icons';
import { useEngine } from './hooks';
import { Badge, Btn, Chip, IconBtn, Section, Txt } from './kit';
import { s } from './communityStyles';
import { Avatar } from './Avatar';
import { PushToggle } from './PushToggle';
import { RoomView } from './RoomView';
import { SamplePicker } from './SamplePicker';
import { Sheet } from './Sheet';

const FILTERS: (SampleCategory | 'all')[] = ['all', 'kick', 'top', 'synth', 'vocal', 'other'];
const TABS: { id: CommunityTab; label: string }[] = [
  { id: 'chats', label: 'Chats' },
  { id: 'samples', label: 'Samples' },
  { id: 'people', label: 'Freunde' },
];

/** Run an async action, show its error as a toast; `busy` holds the key of the running action. */
function useRunner() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

export function CommunityPanel() {
  const tab = useStore((st) => st.communityTab);
  const ready = useSocial((st) => st.ready);
  const me = useSocial((st) => st.me);
  const profile = useSocial((st) => st.profile);
  const unread = useSocial((st) => st.unread);
  const loadError = useSocial((st) => st.loadError);
  const session = useSession();

  useEffect(() => {
    void initSocial().catch((e) => toast(errorText(e), 'error'));
  }, [session?.user.id]);

  const unreadTotal = Object.values(unread).reduce((a, b) => a + b, 0);

  let body: ReactNode;
  if (!session) {
    body = (
      <Section title="Community">
        <Txt style={[s.note, { marginBottom: 12 }]}>
          Melde dich an, um Producern zu folgen, Samples mit Freunden zu teilen und an Collabs zu chatten.
        </Txt>
        <View style={{ flexDirection: 'row' }}>
          <Btn kind="primary" onPress={() => void signIn().catch((e) => toast(errorText(e), 'error'))}>
            Mit Google anmelden
          </Btn>
        </View>
      </Section>
    );
  } else if (!ready || !me) {
    body = <Txt style={s.note}>Lädt …</Txt>;
  } else if (!profile && loadError) {
    // Not "no profile yet": the load failed, so a profile form could clash with the real one.
    body = (
      <Section title="Community">
        <Txt style={[s.note, { marginBottom: 12 }]}>{loadError}</Txt>
        <View style={{ flexDirection: 'row' }}>
          <Btn kind="primary" onPress={() => void initSocial().catch((e) => toast(errorText(e), 'error'))}>
            Erneut versuchen
          </Btn>
        </View>
      </Section>
    );
  } else if (!profile) {
    body = <ProfileForm session={session} />;
  } else {
    body = (
      <>
        <View style={s.tabs}>
          {TABS.map((t) => (
            <Chip key={t.id} variant={tab === t.id ? 'on' : 'ghost'} onPress={() => setState({ communityTab: t.id })}>
              {t.id === 'chats' && unreadTotal > 0 ? `${t.label} · ${unreadTotal}` : t.label}
            </Chip>
          ))}
          <View style={{ flex: 1 }} />
          <Txt style={s.meta} accessibilityRole="button" accessibilityLabel="Profil öffnen" onPress={() => setState({ communityTab: 'people' })}>
            @{profile.handle}
          </Txt>
        </View>
        {tab === 'chats' && <ChatsTab />}
        {tab === 'samples' && <SamplesTab me={me} />}
        {tab === 'people' && <PeopleTab />}
      </>
    );
  }

  return <Sheet title="Community">{body}</Sheet>;
}

// ---------------- profile ----------------

function ProfileForm({ session, initial, onDone }: { session?: Session; initial?: Profile; onDone?: () => void }) {
  const suggested = session ? displayName(session.user) : '';
  const [name, setName] = useState(initial?.displayName ?? suggested);
  const [handle, setHandle] = useState(initial?.handle ?? normalizeHandle(suggested));
  const [genre, setGenre] = useState(initial?.genre ?? '');
  const [bio, setBio] = useState(initial?.bio ?? '');
  const { busy, run } = useRunner();
  const valid = isValidHandle(handle) && name.trim().length > 0;

  return (
    <Section title={initial ? 'Profil bearbeiten' : 'Dein Profil'}>
      {!initial && <Txt style={[s.note, { marginBottom: 10 }]}>Unter diesem Namen finden dich andere Producer. Deine E-Mail-Adresse bleibt privat.</Txt>}
      <TextInput style={s.input} value={name} maxLength={40} onChangeText={setName} placeholder="Anzeigename, z. B. Carl Haze" placeholderTextColor={C.dim} />
      <TextInput
        style={s.input}
        value={handle}
        onChangeText={(t) => setHandle(normalizeHandle(t))}
        placeholder="@name"
        placeholderTextColor={C.dim}
        autoCapitalize="none"
        accessibilityLabel="Benutzername"
      />
      <TextInput style={s.input} value={genre} maxLength={40} onChangeText={setGenre} placeholder="Genre, z. B. Hard Techno" placeholderTextColor={C.dim} accessibilityLabel="Genre" />
      <TextInput style={[s.input, { minHeight: 72 }]} value={bio} maxLength={200} multiline onChangeText={setBio} placeholder="Bio (max. 200 Zeichen)" placeholderTextColor={C.dim} accessibilityLabel="Bio" />
      {!isValidHandle(handle) && <Txt style={[s.note, { fontSize: 12, marginBottom: 8 }]}>3–20 Zeichen: a–z, 0–9 und _</Txt>}
      <View style={s.row}>
        {onDone && (
          <Btn small onPress={onDone}>
            Abbrechen
          </Btn>
        )}
        <Btn kind="primary" disabled={!valid || busy === 'save'} onPress={() => void run('save', () => saveProfile(handle, name, genre, bio).then(() => initSocial()).then(() => onDone?.()))}>
          Speichern
        </Btn>
      </View>
    </Section>
  );
}

// ---------------- chats ----------------

function ChatsTab() {
  const active = useSocial((st) => st.activeRoomId);
  const rooms = useSocial((st) => st.rooms);
  const me = useSocial((st) => st.me)!;
  const profiles = useSocial((st) => st.profiles);
  const unread = useSocial((st) => st.unread);
  const [creating, setCreating] = useState(false);

  if (active && rooms.some((r) => r.id === active)) return <RoomView roomId={active} />;

  return (
    <>
      {creating ? (
        <NewCollab onDone={() => setCreating(false)} />
      ) : (
        <View style={[s.row, { marginBottom: 12 }]}>
          <Btn kind="primary" onPress={() => setCreating(true)}>
            <Plus size={16} color={C.accentInk} />
            Neue Collab
          </Btn>
        </View>
      )}
      {rooms.length === 0 && (
        <Txt style={s.note}>
          Noch keine Chats. Folgt euch gegenseitig unter „Freunde“, dann könnt ihr schreiben, Samples schicken und Collab-Räume mit Video-Call starten.
        </Txt>
      )}
      <PushToggle compact />
      {sortRooms(rooms).map((r) => (
        <Pressable key={r.id} style={s.item} onPress={() => void openRoom(r.id).catch((e) => toast(errorText(e), 'error'))}>
          {r.kind === 'dm' ? (
            <Avatar profile={profiles.get(r.memberIds.find((id) => id !== me) ?? '')} name={roomTitle(r, me, profiles)} size={36} />
          ) : (
            <View style={[s.kind, { width: 36, alignItems: 'center' }]}>
              <Txt style={s.kindText}>Collab</Txt>
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt numberOfLines={1} style={font(unread[r.id] ? 700 : 500)}>
              {roomTitle(r, me, profiles)}
            </Txt>
            <Txt numberOfLines={1} style={s.meta}>
              {r.kind === 'collab' ? `${r.memberIds.length} Leute · ` : ''}
              {r.lastMessageAt ? new Date(r.lastMessageAt).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' }) : 'Noch keine Nachrichten'}
            </Txt>
          </View>
          {unread[r.id] ? <Badge n={unread[r.id]} /> : null}
        </Pressable>
      ))}
    </>
  );
}

function NewCollab({ onDone }: { onDone: () => void }) {
  const friendList = useFriends();
  const [name, setName] = useState(getState().project.name);
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, run } = useRunner();

  return (
    <Section title="Neue Collab">
      <TextInput style={s.input} value={name} maxLength={60} onChangeText={setName} placeholder="Name, z. B. Track-Titel" placeholderTextColor={C.dim} />
      {friendList.length === 0 ? (
        <Txt style={[s.note, { fontSize: 12, marginBottom: 10 }]}>Du hast noch keine Freunde (gegenseitig folgen). Du kannst sie später hinzufügen.</Txt>
      ) : (
        <View style={[s.row, { marginBottom: 10 }]}>
          {friendList.map((id) => (
            <Chip key={id} variant={picked.includes(id) ? 'on' : 'ghost'} onPress={() => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])}>
              {nameOf(id)}
            </Chip>
          ))}
        </View>
      )}
      <View style={s.row}>
        <Btn small onPress={onDone}>
          Abbrechen
        </Btn>
        <Btn small kind="primary" disabled={busy === 'create' || !name.trim()} onPress={() => void run('create', () => createCollab(name, picked).then(onDone))}>
          Erstellen
        </Btn>
      </View>
    </Section>
  );
}

// ---------------- samples ----------------

function SamplesTab({ me }: { me: string }) {
  const librarySamples = useStore((st) => st.samples);
  const libraryIds = useMemo(() => new Set(librarySamples.map((x) => x.id)), [librarySamples]);
  const shareable = useMemo(() => librarySamples.filter(isShareable), [librarySamples]);
  const [items, setItems] = useState<CommunitySample[] | null>(null);
  const [filter, setFilter] = useState<SampleCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [shareId, setShareId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [visibility, setVisibility] = useState<SampleVisibility>('friends');
  const [rights, setRights] = useState(false);
  const { busy, run } = useRunner();
  useSocial((st) => st.profiles); // re-render when author names arrive
  const friends = useFriends();
  const followingCount = useSocial((st) => st.following.length);
  const reloads = useRef(createReloadController()).current;
  const loading = useSyncExternalStore(reloads.subscribe, reloads.getLoading, reloads.getLoading);

  // A friend's new share used to appear only after closing and reopening the panel (issue #93): reload while the tab is open.
  const [feedback, setFeedback] = useState<SampleFeedback>({ reactions: [], comments: [] });
  const playingId = useEngine(() => previewingShared());

  const reloadFeedback = (list: CommunitySample[], merge = false) => {
    const ids = list.filter(inSamplesTab).map((x) => x.id);
    return loadFeedback(ids)
      .then((next) => {
        if (!merge) {
          setFeedback(next);
          return;
        }
        const refreshed = new Set(ids);
        setFeedback((cur) => ({
          reactions: mergeRefreshed(cur.reactions, next.reactions, (r) => r.sample_id, refreshed),
          comments: mergeRefreshed(cur.comments, next.comments, (c) => c.sampleId, refreshed),
        }));
      })
      .catch((e) => console.warn('could not load reactions/comments', e));
  };
  // Only the latest call publishes or clears the spinner: a 30 s poll must not end a manual refresh early, and a slow answer must not overwrite a newer list.
  // The poll refetches the first page and merges it; a manual refresh still reads every page.
  const reload = (quiet = false) =>
    reloads.run(
      quiet,
      () => listSharedSamples(quiet ? { maxPages: COMMUNITY_POLL_PAGES } : {}),
      (list) => {
        const pages = COMMUNITY_PAGE * COMMUNITY_POLL_PAGES;
        const replace = !quiet || list.length < pages;
        setItems((cur) => (replace ? list : mergeSharedList(cur, list, pages)));
        void reloadFeedback(list, !replace);
      },
      (e) => {
        setItems((cur) => cur ?? []);
        toast(errorText(e), 'error');
      },
    );
  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(true), 30000);
    return () => clearInterval(timer);
  }, []);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? [])
      .filter(inSamplesTab)
      .filter((x) => filter === 'all' || x.category === filter)
      .filter((x) => !q || x.name.toLowerCase().includes(q) || nameOf(x.userId).toLowerCase().includes(q));
  }, [items, filter, query]);
  const mine = list.filter((x) => x.userId === me);
  const others = list.filter((x) => x.userId !== me);
  const chosen = shareable.find((x) => x.id === shareId);

  const share = () =>
    run('share', async () => {
      if (!chosen) return;
      await shareSample(chosen, visibility);
      const done = shareDoneText(visibility, friends.length);
      toast(done.text, done.warn ? 'error' : undefined);
      setShareId(null);
      setRights(false);
      await reload();
    });

  return (
    <>
      <Section title="Sample teilen">
        <Pressable style={s.pick} onPress={() => setPicking(!picking)}>
          <Txt numberOfLines={1} style={{ flex: 1, color: chosen ? C.text : C.dim }}>
            {chosen ? chosen.name : 'Aus Library wählen …'}
          </Txt>
          <Txt style={s.meta}>{picking ? '▲' : '▼'}</Txt>
        </Pressable>
        {picking && (
          <SamplePicker
            samples={shareable}
            value={shareId}
            onChange={(id) => {
              setShareId(id);
              setPicking(false);
            }}
          />
        )}
        <View style={[s.row, { marginTop: 10 }]}>
          <Txt style={[s.note, { fontSize: 12 }]}>Sichtbar für</Txt>
          {(['friends', 'public'] as SampleVisibility[]).map((v) => (
            <Chip key={v} variant={visibility === v ? 'on' : 'ghost'} onPress={() => setVisibility(v)}>
              {VISIBILITY_LABELS[v]}
            </Chip>
          ))}
        </View>
        <Pressable style={s.check} onPress={() => setRights(!rights)} accessibilityRole="checkbox" accessibilityState={{ checked: rights }}>
          <View style={[s.box, rights && s.boxOn]}>{rights && <Check size={12} color={C.accentInk} />}</View>
          <Txt style={[s.note, { flex: 1, fontSize: 12 }]}>Ich besitze die Rechte an diesem Sample und darf es teilen (max. 25 MB)</Txt>
        </Pressable>
        <View style={s.row}>
          <Btn kind="primary" disabled={!chosen || !rights || busy === 'share'} onPress={() => void share()}>
            <Upload size={16} color={C.accentInk} />
            {busy === 'share' ? 'Lädt hoch …' : 'Teilen'}
          </Btn>
        </View>
      </Section>

      <View style={[s.row, { justifyContent: 'space-between', marginBottom: 4 }]}>
        <Txt style={s.h}>Geteilt mit dir</Txt>
        <Chip onPress={() => { if (!loading) void reload(); }} accessibilityLabel="Liste aktualisieren">
          {loading ? 'Lädt …' : '↻ Aktualisieren'}
        </Chip>
      </View>
      <TextInput style={s.input} placeholder="Geteilte Samples durchsuchen …" placeholderTextColor={C.dim} value={query} onChangeText={setQuery} />
      <View style={[s.row, { marginBottom: 6 }]}>
        {FILTERS.map((f) => (
          <Chip key={f} variant={filter === f ? 'on' : 'ghost'} onPress={() => setFilter(f)}>
            {f === 'all' ? 'Alle' : CATEGORY_LABELS[f]}
          </Chip>
        ))}
      </View>

      {items === null && <Txt style={s.note}>Lädt …</Txt>}
      {items && others.length === 0 && <Txt style={s.note}>{emptySharedText(friends.length, followingCount)}</Txt>}
      {others.map((c) => (
        <SharedRow
          key={c.id}
          sample={c}
          meta={nameOf(c.userId)}
          me={me}
          playing={playingId === c.id}
          feedback={feedback}
          onFeedback={() => void reloadFeedback(items ?? [])}
        >
          {libraryIds.has(communitySampleId(c.id)) ? (
            <Check size={16} color={C.accent} />
          ) : (
            <IconBtn
              disabled={busy === c.id}
              accessibilityLabel="In Library laden"
              onPress={() => void run(c.id, () => importSharedSample(c).then(() => toast(`„${c.name}“ liegt jetzt in deiner Library`)))}
            >
              <Download size={16} />
            </IconBtn>
          )}
        </SharedRow>
      ))}

      {mine.length > 0 && <Txt style={s.h}>Von dir geteilt</Txt>}
      {mine.map((c) => (
        <SharedRow
          key={c.id}
          sample={c}
          meta={`Sichtbar: ${VISIBILITY_LABELS[c.visibility]}`}
          me={me}
          playing={playingId === c.id}
          feedback={feedback}
          onFeedback={() => void reloadFeedback(items ?? [])}
        >
          <Chip
            onPress={() => {
              // Chat-only samples are not listed here (issue #156), so the switch is Freunde ↔ Alle.
              const next: SampleVisibility = c.visibility === 'public' ? 'friends' : 'public';
              void run(c.id, () => setSampleVisibility(c, next).then(() => reload()));
            }}
            accessibilityLabel="Sichtbarkeit ändern"
          >
            {VISIBILITY_LABELS[c.visibility]}
          </Chip>
          <IconBtn
            disabled={busy === c.id}
            accessibilityLabel="Nicht mehr teilen"
            onPress={() => void confirmDestructive(`„${c.name}“ nicht mehr teilen?`, undefined, 'Nicht mehr teilen').then((ok) => { if (ok) void run(c.id, () => deleteSharedSample(c).then(() => reload())); })}
          >
            <Trash size={16} />
          </IconBtn>
        </SharedRow>
      ))}
    </>
  );
}

function SharedRow({
  sample: c,
  meta,
  me,
  playing,
  feedback,
  onFeedback,
  children,
}: {
  sample: CommunitySample;
  meta: string;
  me: string;
  playing: boolean;
  feedback: SampleFeedback;
  onFeedback: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const reactions = reactionSummary(feedback.reactions, c.id, me);
  const comments = feedback.comments.filter((x) => x.sampleId === c.id);
  const act = (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    fn()
      .then(onFeedback)
      .catch((e) => toast(errorText(e), 'error'))
      .finally(() => setBusy(false));
  };
  const play = () => void togglePreviewShared(c).catch((e) => toast(errorText(e), 'error'));
  return (
    <View style={[s.item, { flexDirection: 'column', alignItems: 'stretch', gap: 6 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <IconBtn accessibilityLabel={playing ? 'Stoppen' : 'Anhören'} onPress={play}>
          {playing ? <Stop size={16} color={C.accent} /> : <Play size={16} />}
        </IconBtn>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt numberOfLines={1}>{c.name}</Txt>
          <Txt numberOfLines={1} style={s.meta}>
            <Txt style={{ color: CATEGORY_COLORS[c.category], fontSize: 11 }}>●</Txt> {c.bpm ? `${c.bpm} BPM` : 'One-Shot'}
            {c.key ? ` · ${c.key}` : ''} · {meta}
          </Txt>
        </View>
        {children}
      </View>
      <View style={[s.row, { gap: 6 }]}>
        {reactions.map((r) => (
          <Chip
            key={r.emoji}
            variant={r.mine ? 'on' : 'ghost'}
            accessibilityLabel={r.emoji === '❤️' ? (r.mine ? 'Like entfernen' : 'Liken') : `Reaktion ${r.emoji}`}
            onPress={() => act(() => setReaction(c.id, r.emoji, !r.mine))}
          >
            {r.count ? `${r.emoji} ${r.count}` : r.emoji}
          </Chip>
        ))}
        <Chip variant={open ? 'on' : 'ghost'} accessibilityLabel="Kommentare" onPress={() => setOpen(!open)}>
          {`💬 ${comments.length || ''}`.trim()}
        </Chip>
      </View>
      {open && (
        <View style={{ gap: 6, paddingLeft: 4 }}>
          {comments.length === 0 && <Txt style={s.note}>Noch keine Kommentare.</Txt>}
          {comments.map((x) => (
            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <Txt style={{ flex: 1, fontSize: 13 }}>
                <Txt style={[s.meta, { color: C.text }]}>{x.userId === me ? 'Du' : nameOf(x.userId)}: </Txt>
                {x.body}
              </Txt>
              {(x.userId === me || c.userId === me) && (
                <IconBtn accessibilityLabel="Kommentar löschen" onPress={() => act(() => deleteComment(x.id))}>
                  <Trash size={14} />
                </IconBtn>
              )}
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              style={[s.input, { flex: 1, marginBottom: 0 }]}
              placeholder="Kommentar schreiben …"
              placeholderTextColor={C.dim}
              value={text}
              maxLength={MAX_COMMENT}
              onChangeText={setText}
              onSubmitEditing={() => act(() => addComment(c.id, text).then(() => setText('')))}
            />
            <Btn small kind="primary" disabled={busy || !text.trim()} onPress={() => act(() => addComment(c.id, text).then(() => setText('')))}>
              Senden
            </Btn>
          </View>
        </View>
      )}
    </View>
  );
}

// ---------------- people ----------------

function PeopleTab() {
  const me = useSocial((st) => st.me)!;
  const profile = useSocial((st) => st.profile)!;
  const following = useSocial((st) => st.following);
  const followers = useSocial((st) => st.followers);
  const profiles = useSocial((st) => st.profiles);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Profile[]>([]);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => void searchProfiles(q).then(setResults).catch((e) => toast(errorText(e), 'error')), 250);
    return () => clearTimeout(t);
  }, [query]);

  const friendList = friendIds(following, followers);
  const followsMe = followers.filter((id) => !following.includes(id));
  const pending = following.filter((id) => !followers.includes(id));
  const [avatarBusy, setAvatarBusy] = useState(false);
  const changeAvatar = async () => {
    try {
      const image = await pickAvatarImage();
      if (!image) return;
      setAvatarBusy(true);
      await setAvatar(image);
      toast('Profilbild gespeichert');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setAvatarBusy(false);
    }
  };
  const row = (id: string) => (
    <PersonRow key={id} profile={profiles.get(id) ?? { userId: id, handle: '…', displayName: nameOf(id) }} relation={relationTo(id, me, following, followers)} />
  );

  return (
    <>
      {editing ? (
        <ProfileForm initial={profile} onDone={() => setEditing(false)} />
      ) : (
        <View style={[s.row, { marginBottom: 12, flexWrap: 'nowrap' }]}>
          <Pressable onPress={() => void changeAvatar()} accessibilityLabel="Profilbild ändern">
            <Avatar profile={profile} size={56} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <Txt>
              <Txt style={font(700)}>{profile.displayName}</Txt>{' '}
              <Txt style={s.meta} accessibilityRole="button" accessibilityLabel="Profil bearbeiten" onPress={() => setEditing(true)}>
                @{profile.handle}
              </Txt>
            </Txt>
            {!!profile.genre && <Txt style={s.meta}>{profile.genre}</Txt>}
            {!!profile.bio && <Txt style={s.note}>{profile.bio}</Txt>}
            <View style={s.row}>
              <Btn small disabled={avatarBusy} onPress={() => void changeAvatar()}>
                {avatarBusy ? 'Lädt …' : profile.avatarUrl ? 'Bild ändern' : 'Profilbild'}
              </Btn>
              {profile.avatarUrl && !avatarBusy && (
                <Btn small onPress={() => void removeAvatar().catch((e) => toast(errorText(e), 'error'))}>
                  Bild entfernen
                </Btn>
              )}
              <Btn small onPress={() => setEditing(true)}>
                Profil
              </Btn>
            </View>
          </View>
        </View>
      )}
      <PushToggle />

      <TextInput style={s.input} placeholder="Producer suchen (@name oder Name) …" placeholderTextColor={C.dim} value={query} onChangeText={setQuery} autoCapitalize="none" />
      {results.map((p) => (
        <PersonRow key={p.userId} profile={p} relation={relationTo(p.userId, me, following, followers)} />
      ))}
      {query.trim().length >= 2 && results.length === 0 && <Txt style={s.note}>Niemanden gefunden.</Txt>}

      <Txt style={s.h}>Freunde ({friendList.length})</Txt>
      {friendList.length === 0 && <Txt style={s.note}>Freunde sind Leute, denen du folgst und die dir zurückfolgen.</Txt>}
      {friendList.map(row)}
      {followsMe.length > 0 && <Txt style={s.h}>Folgen dir</Txt>}
      {followsMe.map(row)}
      {pending.length > 0 && <Txt style={s.h}>Du folgst</Txt>}
      {pending.map(row)}
    </>
  );
}

const RELATION_LABELS: Record<Relation, string> = { friend: 'Freund', following: 'Du folgst', follower: 'Folgt dir', none: '', self: 'Du' };

function PersonRow({ profile: p, relation }: { profile: Profile; relation: Relation }) {
  const { busy, run } = useRunner();
  const following = relation === 'friend' || relation === 'following';
  return (
    <View style={s.item}>
      <Avatar profile={p} size={36} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt style={font(600)}>{p.displayName}</Txt>
        <Txt style={s.meta}>
          @{p.handle}
          {RELATION_LABELS[relation] ? ` · ${RELATION_LABELS[relation]}` : ''}
          {p.genre ? ` · ${p.genre}` : ''}
        </Txt>
        {!!p.bio && <Txt style={s.note}>{p.bio}</Txt>}
      </View>
      {relation === 'friend' && (
        <Btn small kind="primary" disabled={!!busy} onPress={() => void run('dm', () => openDm(p.userId).then(() => setState({ communityTab: 'chats' })))}>
          Chat
        </Btn>
      )}
      {relation !== 'self' && (
        <Btn small disabled={!!busy} onPress={() => void run('follow', () => (following ? unfollow(p.userId) : follow(p.userId)))}>
          {following ? 'Entfolgen' : relation === 'follower' ? 'Zurückfolgen' : 'Folgen'}
        </Btn>
      )}
    </View>
  );
}
