import { MAX_PARTICIPANTS, displayName, isRoomFull, isSignal, shouldInitiate } from './callMath';

describe('video calls', () => {
  it('lets exactly one peer of a pair initiate', () => {
    expect(shouldInitiate('a', 'b')).toBe(true);
    expect(shouldInitiate('b', 'a')).toBe(false);
  });

  it('limits the call size', () => {
    expect(isRoomFull(MAX_PARTICIPANTS - 1)).toBe(false);
    expect(isRoomFull(MAX_PARTICIPANTS)).toBe(true);
  });

  it('never suggests an email address as name', () => {
    expect(displayName({ email: 'carl.haze@example.com' })).toBe('carl.haze');
    expect(displayName({ email: 'x@y.at', user_metadata: { full_name: 'Carl Haze' } })).toBe('Carl Haze');
    expect(displayName({})).toBe('Producer');
  });

  it('validates signals', () => {
    expect(isSignal({ from: 'a', to: 'b', kind: 'offer', data: {} })).toBe(true);
    expect(isSignal({ from: 'a', to: 'b', kind: 'nope' })).toBe(false);
    expect(isSignal(null)).toBe(false);
  });
});
