import { targetFromSearch, withoutOpen } from './deepLink';

describe('deep links', () => {
  it('reads the tool to open', () => {
    expect(targetFromSearch('?open=songtext')).toBe('songtext');
    expect(targetFromSearch('?open=Vocals&x=1')).toBe('vocals');
    expect(targetFromSearch('?open=notes')).toBe('notes');
    expect(targetFromSearch('?open=mixer')).toBeNull();
    expect(targetFromSearch('')).toBeNull();
  });
  it('drops only the open parameter', () => {
    expect(withoutOpen('?open=songtext')).toBe('');
    expect(withoutOpen('?room=1&open=songtext')).toBe('?room=1');
  });
});
