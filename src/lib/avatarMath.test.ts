import { coverCrop, initials } from './avatarMath';

describe('avatar helpers', () => {
  it('takes the centred square', () => {
    expect(coverCrop(4000, 3000)).toEqual({ x: 500, y: 0, size: 3000 });
    expect(coverCrop(1080, 1920)).toEqual({ x: 0, y: 420, size: 1080 });
    expect(coverCrop(256, 256)).toEqual({ x: 0, y: 0, size: 256 });
  });
  it('makes initials', () => {
    expect(initials('Carl Haze')).toBe('CH');
    expect(initials('@karl')).toBe('K');
    expect(initials('DJ Carl Haze')).toBe('DH');
    expect(initials('  ')).toBe('?');
  });
});
