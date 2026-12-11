import type { CommunitySample, Profile, Room, Sample } from '../types';
import {
  COMMUNITY_ID_CHUNK,
  COMMUNITY_PAGE,
  audioMimeType,
  MAX_COMMENT,
  REACTIONS,
  chunkIds,
  cleanComment,
  dedupeById,
  mergeRefreshed,
  mergeSharedList,
  inSamplesTab,
  isConfirmedMissing,
  missingAudioMessage,
  reactionSummary,
  emptySharedText,
  shareAudioError,
  shareDoneText,
  shareRow,
  communityStoragePath,
  communityToSample,
  isShareable,
  friendIds,
  isValidHandle,
  normalizeHandle,
  relationTo,
  roomTitle,
  rowToCommunitySample,
  socialErrorMessage,
  isMissingProfileColumn,
  sortRooms,
} from './sharing';

describe('sample sharing helpers', () => {
  it('derives a content type storage will accept', () => {
    expect(audioMimeType('Kick.WAV')).toBe('audio/wav');
    expect(audioMimeType('loop.mp3')).toBe('audio/mpeg');
    expect(audioMimeType('loop.aif')).toBe('audio/aiff');
    expect(audioMimeType('mystery', 'audio/x-foo')).toBe('audio/x-foo');
    expect(audioMimeType('mystery', 'application/octet-stream')).toBe('audio/wav');
  });

  it('keeps uploads inside the uploader folder', () => {
    expect(communityStoragePath('u1', 'abc', 'My Loop.FLAC')).toBe('u1/abc.flac');
    expect(communityStoragePath('u1', 'abc', 'noext')).toBe('u1/abc.wav');
  });

  it('maps rows to library samples', () => {
    const c = rowToCommunitySample({
      id: 's1',
      user_id: 'u1',
      name: 'ZEN_160_kick_E',
      category: 'kick',
      bpm: 160,
      key: null,
      size: 1234,
      storage_path: 'u1/s1.wav',
      visibility: 'friends',
      created_at: '2026-10-01T10:00:00Z',
    });
    expect(c.key).toBeUndefined();
    expect(communityToSample(c, 'Carl/Haze', 5)).toEqual({
      id: 'community:s1',
      name: 'ZEN_160_kick_E.wav',
      category: 'kick',
      bpm: 160,
      key: undefined,
      folder: 'Geteilt/Carl-Haze',
      size: 1234,
      addedAt: 5,
    });
    expect(isShareable(communityToSample(c, 'x'))).toBe(false);
    expect(isShareable({ id: 'local:1', name: 'a', category: 'kick', addedAt: 1 })).toBe(true);
  });
});

describe('social helpers', () => {
  it('normalizes and validates handles', () => {
    expect(normalizeHandle(' @Carl.Haze ')).toBe('carl_haze');
    expect(isValidHandle('carl_haze')).toBe(true);
    expect(isValidHandle('ab')).toBe(false);
    expect(isValidHandle('Carl')).toBe(false);
  });

  it('treats mutual follows as friends', () => {
    expect(friendIds(['a', 'b', 'c'], ['b', 'd'])).toEqual(['b']);
    expect(relationTo('b', 'me', ['a', 'b'], ['b', 'd'])).toBe('friend');
    expect(relationTo('a', 'me', ['a', 'b'], ['b', 'd'])).toBe('following');
    expect(relationTo('d', 'me', ['a', 'b'], ['b', 'd'])).toBe('follower');
    expect(relationTo('x', 'me', [], [])).toBe('none');
    expect(relationTo('me', 'me', [], [])).toBe('self');
  });

  it('names and sorts rooms', () => {
    const profiles = new Map<string, Profile>([['b', { userId: 'b', handle: 'bob', displayName: 'Bob' }]]);
    const dm: Room = { id: 'r1', kind: 'dm', name: null, memberIds: ['me', 'b'], createdAt: 1, lastMessageAt: 50 };
    const collab: Room = { id: 'r2', kind: 'collab', name: 'Rave Tool', memberIds: ['me'], createdAt: 10 };
    expect(roomTitle(dm, 'me', profiles)).toBe('Bob');
    expect(roomTitle(collab, 'me', profiles)).toBe('Rave Tool');
    expect(sortRooms([collab, dm]).map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('translates database errors', () => {
    expect(socialErrorMessage('not_friends')).toContain('gegenseitig folgen');
    expect(socialErrorMessage('duplicate key value violates unique constraint "profiles_handle_key"')).toContain('vergeben');
    expect(socialErrorMessage('Could not find the function public.open_dm in the schema cache')).toContain('schema.sql');
    // Issue #93: share errors from Postgres / Storage come out in German.
    expect(socialErrorMessage('new row violates row-level security policy for table "community_samples"')).toContain('keine Berechtigung');
    expect(socialErrorMessage('mime type audio/x-m4a is not supported')).toContain('Dateiformat');
    expect(socialErrorMessage('The object exceeded the maximum allowed size')).toContain('25 MB');
    expect(socialErrorMessage('Payload too large')).toContain('25 MB');
    expect(socialErrorMessage('new row for relation "community_samples" violates check constraint "community_samples_bpm_check"')).toContain('Tempo');
    expect(socialErrorMessage('boom')).toBe('boom');
    // A 503 with a JSON body but no "message" (gateway / outage) must not crash the error path.
    expect(socialErrorMessage(undefined)).toContain('nicht erreichbar');
    expect(socialErrorMessage('')).toContain('nicht erreichbar');
    // Storage and the network: a real miss, a dropped connection and a sign-in problem are different messages.
    expect(socialErrorMessage('Object not found', 404)).toContain('Existiert nicht mehr');
    expect(socialErrorMessage('The resource was not found')).toContain('Existiert nicht mehr');
    expect(socialErrorMessage(undefined, 404)).toContain('Existiert nicht mehr');
    expect(socialErrorMessage('Failed to fetch')).toContain('Keine Verbindung');
    expect(socialErrorMessage('Network request failed')).toContain('später erneut versuchen');
    expect(socialErrorMessage('Load failed')).toContain('Keine Verbindung');
    expect(socialErrorMessage('upstream', 503)).toContain('später erneut versuchen');
    expect(socialErrorMessage('Google Drive 429: Too many requests')).toContain('später erneut versuchen');
    expect(socialErrorMessage('Google-Drive-Zugriff abgelaufen, bitte neu mit Google anmelden')).toContain('neu anmelden');
    expect(socialErrorMessage('Google Drive ist nicht verbunden')).toContain('neu anmelden');
    expect(socialErrorMessage(undefined, 401)).toContain('anmelden');
  });
});

describe('audio read errors (share and sync)', () => {
  it('treats 404, 410 and the local miss as confirmed missing, and nothing else', () => {
    expect(isConfirmedMissing(new Error('Audio für "Kick.wav" nicht gefunden'))).toBe(true);
    expect(isConfirmedMissing(new Error('Google Drive 404: File not found'))).toBe(true);
    expect(isConfirmedMissing(new Error('Google Drive 410: Gone'))).toBe(true);
    expect(isConfirmedMissing({ message: 'Object not found', statusCode: '404' })).toBe(true);
    expect(isConfirmedMissing({ message: 'nope', status: 410 })).toBe(true);
    expect(isConfirmedMissing(new TypeError('Failed to fetch'))).toBe(false);
    expect(isConfirmedMissing(new Error('Google Drive 503: Backend Error'))).toBe(false);
    expect(isConfirmedMissing(new Error('Google Drive 429: rate limit'))).toBe(false);
    const auth = new Error('Google-Drive-Zugriff abgelaufen, bitte neu mit Google anmelden');
    auth.name = 'DriveAuthError';
    expect(isConfirmedMissing(auth)).toBe(false);
  });

  it('words a share failure as missing only for a confirmed miss', () => {
    expect(shareAudioError('Kick', new Error('Audio für "Kick" nicht gefunden'))).toBe(missingAudioMessage('Kick'));
    expect(missingAudioMessage('Kick')).toContain('weder auf diesem Gerät noch in Google Drive');
    expect(shareAudioError('Kick', new TypeError('Failed to fetch'))).toContain('Keine Verbindung');
    expect(shareAudioError('Kick', new TypeError('Failed to fetch'))).not.toContain('weder auf diesem Gerät');
    const auth = new Error('Google Drive ist nicht verbunden');
    auth.name = 'DriveAuthError';
    expect(shareAudioError('Kick', auth)).toContain('neu anmelden');
    // A custom 401 body does not match the message regex; the class name still has to.
    const custom = new Error('token exchange failed');
    custom.name = 'DriveAuthError';
    expect(isConfirmedMissing(custom)).toBe(false);
    expect(shareAudioError('Kick', custom)).toContain('neu anmelden');
    expect(shareAudioError('Kick', custom)).not.toContain('weder auf diesem Gerät');
    expect(shareAudioError('Kick', new Error('Google Drive 503: Backend Error'))).toContain('später erneut versuchen');
    expect(shareAudioError('Kick', new Error('Google Drive 500: boom'))).not.toContain('weder auf diesem Gerät');
  });

  it('chunks id lists so a filter URL stays short', () => {
    expect(chunkIds([])).toEqual([]);
    expect(chunkIds(['a', 'b'], 2)).toEqual([['a', 'b']]);
    const ids = Array.from({ length: COMMUNITY_ID_CHUNK + 1 }, (_, i) => `id-${i}`);
    const chunks = chunkIds(ids);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(COMMUNITY_ID_CHUNK);
    expect(chunks[1]).toEqual([ids[ids.length - 1]]);
  });

  it('dedupes a page boundary and merges a poll into the rows already shown', () => {
    const sample = (id: string) => ({ id, name: id });
    expect(dedupeById([sample('a'), sample('b'), sample('a')]).map((s) => s.id)).toEqual(['a', 'b']);

    const previous = [sample('new-old'), ...Array.from({ length: COMMUNITY_PAGE }, (_, i) => sample(`p${i}`))];
    const fresh = [sample('brand-new'), ...previous.slice(0, COMMUNITY_PAGE - 1)];
    const merged = mergeSharedList(previous, fresh, COMMUNITY_PAGE);
    expect(merged[0].id).toBe('brand-new');
    expect(merged.filter((s) => s.id === 'p0')).toHaveLength(1);
    expect(merged.map((s) => s.id)).toContain(`p${COMMUNITY_PAGE - 1}`);
    expect(new Set(merged.map((s) => s.id)).size).toBe(merged.length);

    const gone = mergeSharedList([sample('keep'), sample('drop')], [sample('keep')], COMMUNITY_PAGE);
    expect(gone.map((s) => s.id)).toEqual(['keep']);
  });

  it('replaces feedback for the samples a poll just refetched', () => {
    const previous = [
      { id: 'c1', sampleId: 'a' },
      { id: 'c2', sampleId: 'b' },
    ];
    const fresh = [{ id: 'c3', sampleId: 'a' }];
    expect(mergeRefreshed(previous, fresh, (c) => c.sampleId, new Set(['a']))).toEqual([
      { id: 'c2', sampleId: 'b' },
      { id: 'c3', sampleId: 'a' },
    ]);
  });
});

describe('shareRow / share texts (issue #93)', () => {
  const base = { id: 's1', name: 'Hard Kick Ü 150.wav', category: 'kick', addedAt: 0 } as Sample;

  it('drops values the table checks would refuse instead of failing the share', () => {
    const row = shareRow({ ...base, bpm: 320, key: 'F minor' }, 'u', 'u/x.wav', 10, 'friends');
    expect(row).toMatchObject({ user_id: 'u', name: 'Hard Kick Ü 150', category: 'kick', bpm: null, key: 'F minor', size: 10, storage_path: 'u/x.wav', visibility: 'friends' });
    expect(shareRow({ ...base, bpm: 150 }, 'u', 'p', 1, 'public').bpm).toBe(150);
    expect(shareRow({ ...base, bpm: Number.NaN }, 'u', 'p', 1, 'public').bpm).toBeNull();
    expect(shareRow({ ...base, name: '.wav' }, 'u', 'p', 1, 'public').name).toBe('Sample');
    expect(shareRow({ ...base, name: 'x'.repeat(200) }, 'u', 'p', 1, 'public').name).toHaveLength(120);
    expect(shareRow({ ...base, category: 'tune' as never }, 'u', 'p', 1, 'public').category).toBe('other');
  });

  it('warns when a friends share reaches nobody', () => {
    expect(shareDoneText('friends', 0).warn).toBe(true);
    expect(shareDoneText('friends', 0).text).toContain('zurück folgen');
    expect(shareDoneText('friends', 1)).toEqual({ text: 'Mit deinem Freund geteilt', warn: false });
    expect(shareDoneText('friends', 3).text).toBe('Mit deinen 3 Freunden geteilt');
    expect(shareDoneText('public', 0).warn).toBe(false);
  });

  it('explains an empty list by the follow state', () => {
    expect(emptySharedText(2, 2)).toContain('noch nichts geteilt');
    expect(emptySharedText(0, 1)).toContain('zurück folgen');
    expect(emptySharedText(0, 0)).toContain('Tab Freunde');
  });
});

describe('reactions, comments, samples tab (issue #156)', () => {
  it('sums reactions per emoji in a fixed order and marks mine', () => {
    const rows = [
      { sample_id: 's', user_id: 'a', emoji: '❤️' },
      { sample_id: 's', user_id: 'me', emoji: '❤️' },
      { sample_id: 's', user_id: 'a', emoji: '🔥' },
      { sample_id: 'other', user_id: 'me', emoji: '🔥' },
    ];
    const sum = reactionSummary(rows, 's', 'me');
    expect(sum.map((r) => r.emoji)).toEqual([...REACTIONS]);
    expect(sum[0]).toEqual({ emoji: '❤️', count: 2, mine: true });
    expect(sum[1]).toEqual({ emoji: '🔥', count: 1, mine: false });
  });

  it('cleans comments', () => {
    expect(cleanComment('  hart   gut \n\n\n\nja ')).toBe('hart gut \n\nja');
    expect(cleanComment('   ')).toBe('');
    expect(cleanComment('x'.repeat(900))).toHaveLength(MAX_COMMENT);
  });

  it('keeps chat-only samples out of the samples tab', () => {
    const c = { visibility: 'private' } as CommunitySample;
    expect(inSamplesTab(c)).toBe(false);
    expect(inSamplesTab({ ...c, visibility: 'friends' })).toBe(true);
    expect(inSamplesTab({ ...c, visibility: 'public' })).toBe(true);
  });
});

describe('missing profile columns (issue #182)', () => {
  it('recognises the Postgres / PostgREST wording and words it for the user', () => {
    expect(isMissingProfileColumn('column profiles.genre does not exist')).toBe(true);
    expect(isMissingProfileColumn('column profiles.bio does not exist')).toBe(true);
    expect(isMissingProfileColumn("Could not find the 'genre' column of 'profiles' in the schema cache")).toBe(true);
    expect(isMissingProfileColumn('duplicate key value violates unique constraint "profiles_handle_key"')).toBe(false);
    expect(isMissingProfileColumn(undefined)).toBe(false);
    expect(socialErrorMessage('column profiles.genre does not exist')).toContain('profiles-genre-bio.sql');
  });
});
