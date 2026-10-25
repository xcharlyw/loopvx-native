import { keyPicked, splitKey } from './keyFilter';

describe('key filter', () => {
  it('splits keys and normalises flats', () => {
    expect(splitKey('F# minor')).toEqual({ note: 'F#', mode: 'minor' });
    expect(splitKey('Bb major')).toEqual({ note: 'A#', mode: 'major' });
    expect(splitKey('E')).toEqual({ note: 'E', mode: undefined });
    expect(splitKey('Am')).toEqual({ note: 'A', mode: 'minor' });
    expect(splitKey(undefined)).toBeUndefined();
  });
  it('filters by note, by mode, by both', () => {
    expect(keyPicked('C minor', { note: 'C' })).toBe(true);
    expect(keyPicked('C# minor', { note: 'C' })).toBe(false);
    expect(keyPicked('C minor', { mode: 'major' })).toBe(false);
    expect(keyPicked('D major', { mode: 'major' })).toBe(true);
    expect(keyPicked('E', { note: 'E', mode: 'minor' })).toBe(true);
    expect(keyPicked(undefined, { mode: 'minor' })).toBe(false);
    expect(keyPicked(undefined, {})).toBe(true);
  });
});
