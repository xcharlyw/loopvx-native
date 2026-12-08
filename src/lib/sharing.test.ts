import type { Profile, Room } from '../types';
import {
  audioMimeType,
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
  });
});
