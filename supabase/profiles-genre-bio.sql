-- Profile genre and bio (issues #175, #182). Run once in the Supabase SQL editor
-- (Dashboard -> SQL Editor -> New query -> paste -> Run). Idempotent, existing profiles stay as they are.
alter table public.profiles add column if not exists genre text check (genre is null or char_length(genre) <= 40);
alter table public.profiles add column if not exists bio text check (bio is null or char_length(bio) <= 200);

-- Make PostgREST see the new columns right away.
notify pgrst, 'reload schema';
