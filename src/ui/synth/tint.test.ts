import { alpha } from './tint';

describe('section tint', () => {
  it('adds an alpha to a hex colour', () => {
    expect(alpha('#ff9f3d', 1)).toBe('#ff9f3dff');
    expect(alpha('#3dc8ff', 0.22)).toBe('#3dc8ff38');
    expect(alpha('#abc', 0)).toBe('#aabbcc00');
    expect(alpha('#c6ff3d', 2)).toBe('#c6ff3dff');
  });
});
