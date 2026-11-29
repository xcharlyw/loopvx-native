jest.mock('./supabase', () => ({ getSession: jest.fn(), supabase: jest.fn() }));
import { mergeSongTexts, songTextRows } from './songTextSync';

it('adds the Bridge texts the device does not have, by id and title', () => {
  const local = [{ id: 'a', title: 'Heat', text: 'x', addedAt: 1 }];
  const out = mergeSongTexts(local, [
    { id: 'a', title: 'Heat', text: 'old', at: 2 },
    { id: 'b', title: 'heat ', text: 'dup', at: 3 },
    { id: 'c', title: 'Night', text: 'y', language: 'en', at: 4 },
  ]);
  expect(out).toEqual([local[0], { id: 'c', title: 'Night', text: 'y', language: 'en', addedAt: 4 }]);
});

it('marks the training texts for the Bridge', () => {
  const rows = songTextRows([{ id: 'a', title: 'A', text: 'x', addedAt: 1 }, { id: 'b', title: 'B', text: 'y', language: 'de', addedAt: 2 }], 'u1', ['b']);
  expect(rows).toEqual([
    { user_id: 'u1', id: 'a', title: 'A', text: 'x', language: null, training: false },
    { user_id: 'u1', id: 'b', title: 'B', text: 'y', language: 'de', training: true },
  ]);
});
