import { cleanKey, maskKey } from './elevenKey';

describe('elevenKey', () => {
  it('cleans what was pasted', () => {
    expect(cleanKey('  sk_abcdef123456 \n')).toBe('sk_abcdef123456');
    expect(cleanKey('xi-api-key: sk_abcdef123456')).toBe('sk_abcdef123456');
    expect(cleanKey('"sk_abcdef123456"')).toBe('sk_abcdef123456');
  });
  it('rejects things that cannot be a key', () => {
    expect(cleanKey('')).toBe('');
    expect(cleanKey('kurz')).toBe('');
    expect(cleanKey('mein key mit leerzeichen')).toBe('');
    expect(cleanKey('sk_äöü12345678')).toBe('');
  });
  it('masks a key', () => {
    expect(maskKey('sk_abcdef123456')).toBe('sk_a…3456');
    expect(maskKey('abc')).toBe('••••');
  });
});
