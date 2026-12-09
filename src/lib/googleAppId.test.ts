import { googleProjectNumber, pickerAppId } from './googleAppId';

const CLIENT = '123456789012-abcDEF.apps.googleusercontent.com';

describe('google project number for the Picker', () => {
  it('takes the numeric prefix of a Google OAuth client id, before the first dash', () => {
    expect(googleProjectNumber(CLIENT)).toBe('123456789012');
    expect(googleProjectNumber(`  ${CLIENT}  `)).toBe('123456789012');
    expect(googleProjectNumber('123456789012')).toBe('123456789012');
  });

  it('returns nothing when the client id has no numeric project prefix', () => {
    expect(googleProjectNumber('cid')).toBeNull();
    expect(googleProjectNumber('not-a-client')).toBeNull();
    expect(googleProjectNumber('')).toBeNull();
    expect(googleProjectNumber(undefined)).toBeNull();
    expect(googleProjectNumber(null)).toBeNull();
  });

  it('uses a numeric env override and otherwise the client id', () => {
    expect(pickerAppId('999000111', CLIENT)).toBe('999000111');
    expect(pickerAppId('  42 ', CLIENT)).toBe('42');
    expect(pickerAppId('not-a-number', CLIENT)).toBe('123456789012');
    expect(pickerAppId('', CLIENT)).toBe('123456789012');
    expect(pickerAppId(undefined, '123456789012')).toBe('123456789012');
    expect(pickerAppId('nope', 'cid')).toBeNull();
  });
});
