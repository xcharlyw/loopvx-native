jest.mock('./supabase', () => ({ getSession: jest.fn(), supabase: jest.fn() }));
import { mergeSongTexts } from './songTextSync';

it('adds the Bridge texts the device does not have, by id and title', () => {
  const local = [{ id: 'a', title: 'Heat', text: 'x', addedAt: 1 }];
  const out = mergeSongTexts(local, [
    { id: 'a', title: 'Heat', text: 'old', at: 2 },
    { id: 'b', title: 'heat ', text: 'dup', at: 3 },
    { id: 'c', title: 'Night', text: 'y', language: 'en', at: 4 },
  ]);
  expect(out).toEqual([local[0], { id: 'c', title: 'Night', text: 'y', language: 'en', addedAt: 4 }]);
});
