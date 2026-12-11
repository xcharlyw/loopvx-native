-- LOOPVX community: profiles, follows (mutual follow = friends), shared samples, chat rooms
-- (direct messages + collab rooms). Run in the Supabase SQL editor of the "Loopvx" project
-- (imjsaqqbfpyegkkqcgzf); safe to run again. Shared with the original web app (xcharlyw/loopvx).
-- Applied on 2026-10-22.

-- =====================================================================
-- Social: profiles, follows (mutual follow = friends), shared samples,
-- chat rooms (direct messages + collab rooms).
-- Safe to run again; also removes the short-lived credit system.
-- =====================================================================

drop function if exists public.spend_credits(text);
drop function if exists public.refund_credits(uuid, text);
drop function if exists public.credit_add(uuid, integer, text, text);
drop function if exists public.credit_cost(text);
drop function if exists public.publish_sample(text, text, numeric, text, bigint, text);
drop function if exists public.download_sample(uuid);
drop table if exists public.credit_exempt, public.credit_ledger, public.credit_balances, public.community_downloads;

-- ---------- profiles ----------

create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null check (char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now()
);

-- Profile genre and bio (issue #175); idempotent.
alter table public.profiles add column if not exists genre text check (genre is null or char_length(genre) <= 40);
alter table public.profiles add column if not exists bio text check (bio is null or char_length(bio) <= 200);

alter table public.profiles enable row level security;
drop policy if exists "members read profiles" on public.profiles;
create policy "members read profiles" on public.profiles for select to authenticated using (true);
drop policy if exists "create own profile" on public.profiles;
create policy "create own profile" on public.profiles for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---------- follows ----------

create table if not exists public.follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  followee_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follows_followee on public.follows (followee_id);

alter table public.follows enable row level security;
drop policy if exists "see own follows" on public.follows;
create policy "see own follows" on public.follows for select to authenticated
  using ((select auth.uid()) = follower_id or (select auth.uid()) = followee_id);
drop policy if exists "follow as self" on public.follows;
create policy "follow as self" on public.follows for insert to authenticated with check ((select auth.uid()) = follower_id);
drop policy if exists "unfollow as self" on public.follows;
create policy "unfollow as self" on public.follows for delete to authenticated using ((select auth.uid()) = follower_id);

create or replace function public.are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.follows where follower_id = a and followee_id = b)
     and exists (select 1 from public.follows where follower_id = b and followee_id = a);
$$;

-- ---------- rooms (dm + collab) ----------

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('dm', 'collab')),
  name text check (name is null or char_length(name) between 1 and 60),
  created_by uuid not null references auth.users (id) on delete cascade,
  -- "<smaller uuid>:<larger uuid>" so two friends share exactly one dm room
  dm_key text unique,
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index if not exists room_members_user on public.room_members (user_id);

create or replace function public.is_room_member(p_room uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.room_members where room_id = p_room and user_id = p_user);
$$;

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
drop policy if exists "members see room" on public.rooms;
create policy "members see room" on public.rooms for select to authenticated using (public.is_room_member(id, (select auth.uid())));
drop policy if exists "members see members" on public.room_members;
create policy "members see members" on public.room_members for select to authenticated
  using (public.is_room_member(room_id, (select auth.uid())));
-- Rooms and memberships are changed through the functions below only.

-- ---------- shared samples ----------

create table if not exists public.community_samples (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  category text not null check (category in ('kick', 'top', 'synth', 'vocal', 'other')),
  bpm numeric check (bpm is null or bpm between 40 and 250),
  key text,
  size bigint not null check (size between 1 and 26214400),
  storage_path text not null unique,
  created_at timestamptz not null default now()
);
-- Upgrade from the credit version of this table.
alter table public.community_samples drop column if exists author;
alter table public.community_samples drop column if exists downloads;
-- private: only the owner and the rooms it was sent to; friends: mutual follows; public: every member
alter table public.community_samples add column if not exists visibility text not null default 'friends'
  check (visibility in ('private', 'friends', 'public'));
create index if not exists community_samples_user_created on public.community_samples (user_id, created_at desc);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 2000),
  sample_id uuid references public.community_samples (id) on delete set null,
  created_at timestamptz not null default now(),
  check (char_length(body) > 0 or sample_id is not null)
);
create index if not exists messages_room_created on public.messages (room_id, created_at desc);
-- Cover the foreign keys (Supabase advisor 0001): deleting a user or a shared sample looks these up.
create index if not exists messages_user on public.messages (user_id);
create index if not exists messages_sample on public.messages (sample_id);
create index if not exists rooms_created_by on public.rooms (created_by);

create or replace function public.can_see_sample(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.community_samples s
    where s.id = p_id and (
      s.user_id = auth.uid()
      or s.visibility = 'public'
      or (s.visibility = 'friends' and public.are_friends(s.user_id, auth.uid()))
      or exists (
        select 1 from public.messages m
        join public.room_members rm on rm.room_id = m.room_id and rm.user_id = auth.uid()
        where m.sample_id = s.id
      )
    )
  );
$$;

create or replace function public.can_read_community_file(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.community_samples s where s.storage_path = p_name and public.can_see_sample(s.id));
$$;

alter table public.community_samples enable row level security;
drop policy if exists "read community samples" on public.community_samples;
drop policy if exists "see visible samples" on public.community_samples;
-- The owner check is on the row itself: insert ... returning (shareSample) checks this policy on the new row, and the security definer
-- function's snapshot does not see a row inserted by the same statement yet ("new row violates row-level security policy").
create policy "see visible samples" on public.community_samples for select to authenticated
  using ((select auth.uid()) = user_id or public.can_see_sample(id));
drop policy if exists "share own samples" on public.community_samples;
create policy "share own samples" on public.community_samples for insert to authenticated
  with check ((select auth.uid()) = user_id and split_part(storage_path, '/', 1) = (select auth.uid())::text);
drop policy if exists "change own samples" on public.community_samples;
create policy "change own samples" on public.community_samples for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "delete own community samples" on public.community_samples;
create policy "delete own community samples" on public.community_samples for delete to authenticated using ((select auth.uid()) = user_id);

alter table public.messages enable row level security;
drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages for select to authenticated using (public.is_room_member(room_id, (select auth.uid())));
drop policy if exists "members write messages" on public.messages;
-- Only your own samples can be attached, so nobody can leak someone else's file into a room.
create policy "members write messages" on public.messages for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and public.is_room_member(room_id, (select auth.uid()))
    and (sample_id is null or exists (select 1 from public.community_samples s where s.id = sample_id and s.user_id = (select auth.uid())))
  );
drop policy if exists "delete own messages" on public.messages;
create policy "delete own messages" on public.messages for delete to authenticated using ((select auth.uid()) = user_id);

-- Live delivery of new messages (Realtime respects the RLS above).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- ---------- storage: bucket for shared files, <user_id>/<file> ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'community', 'community', false, 26214400,
  array['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/aiff', 'audio/x-aiff', 'audio/flac', 'audio/x-flac', 'audio/ogg']
)
on conflict (id) do nothing;

drop policy if exists "members read community files" on storage.objects;
drop policy if exists "read visible community files" on storage.objects;
create policy "read visible community files" on storage.objects
  for select to authenticated
  using (bucket_id = 'community' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.can_read_community_file(name)));
drop policy if exists "members upload own community files" on storage.objects;
create policy "members upload own community files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'community' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "members delete own community files" on storage.objects;
create policy "members delete own community files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'community' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------- room functions ----------

-- The one direct-message room between two friends (created on first use).
create or replace function public.open_dm(p_other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  k text;
  rid uuid;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if not public.are_friends(uid, p_other) then raise exception 'not_friends'; end if;
  k := least(uid::text, p_other::text) || ':' || greatest(uid::text, p_other::text);
  select id into rid from public.rooms where dm_key = k;
  if rid is null then
    insert into public.rooms (kind, created_by, dm_key) values ('dm', uid, k)
      on conflict (dm_key) do nothing returning id into rid;
    if rid is null then select id into rid from public.rooms where dm_key = k; end if;
    insert into public.room_members (room_id, user_id) values (rid, uid), (rid, p_other) on conflict do nothing;
  end if;
  return rid;
end;
$$;

-- A collab room: you plus up to 5 friends (calls are peer-to-peer, so rooms stay small).
create or replace function public.create_collab(p_name text, p_members uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  others uuid[] := array(select distinct m from unnest(coalesce(p_members, '{}')) m where m <> auth.uid());
  m uuid;
  rid uuid;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if coalesce(cardinality(others), 0) > 5 then raise exception 'room_full'; end if;
  foreach m in array others loop
    if not public.are_friends(uid, m) then raise exception 'not_friends'; end if;
  end loop;
  insert into public.rooms (kind, name, created_by) values ('collab', left(trim(p_name), 60), uid) returning id into rid;
  insert into public.room_members (room_id, user_id) select rid, x from unnest(array_append(others, uid)) x;
  return rid;
end;
$$;

-- Any member of a collab can bring in one of their own friends.
create or replace function public.add_collab_member(p_room uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.rooms where id = p_room and kind = 'collab') or not public.is_room_member(p_room, uid) then
    raise exception 'not_found';
  end if;
  if not public.are_friends(uid, p_user) then raise exception 'not_friends'; end if;
  if (select count(*) from public.room_members where room_id = p_room) >= 6 then raise exception 'room_full'; end if;
  insert into public.room_members (room_id, user_id) values (p_room, p_user) on conflict do nothing;
end;
$$;

create or replace function public.leave_collab(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and kind = 'collab') then raise exception 'not_found'; end if;
  delete from public.room_members where room_id = p_room and user_id = auth.uid();
  delete from public.rooms r where r.id = p_room and not exists (select 1 from public.room_members where room_id = p_room);
end;
$$;

create or replace function public.mark_room_read(p_room uuid) returns void
language sql security definer set search_path = public as $$
  update public.room_members set last_read_at = now() where room_id = p_room and user_id = auth.uid();
$$;

drop function if exists public.unread_counts();
-- Per room: unread messages from others and the time of the latest message.
create or replace function public.room_activity() returns table (room_id uuid, unread bigint, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  select rm.room_id,
         count(m.id) filter (where m.created_at > rm.last_read_at and m.user_id <> rm.user_id),
         max(m.created_at)
  from public.room_members rm
  left join public.messages m on m.room_id = rm.room_id
  where rm.user_id = auth.uid()
  group by rm.room_id;
$$;

-- ---------- permissions ----------

do $$
declare f text;
begin
  foreach f in array array[
    'public.are_friends(uuid, uuid)', 'public.is_room_member(uuid, uuid)', 'public.can_see_sample(uuid)',
    'public.can_read_community_file(text)', 'public.open_dm(uuid)', 'public.create_collab(text, uuid[])',
    'public.add_collab_member(uuid, uuid)', 'public.leave_collab(uuid)', 'public.mark_room_read(uuid)', 'public.room_activity()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- =====================================================================
-- Profile pictures, push notifications, call messages (2026-10-23).
-- =====================================================================

alter table public.profiles add column if not exists avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500);

-- Public bucket: profile pictures are shown to everyone who sees the profile. Files: <user_id>/avatar.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "upload own avatar" on storage.objects;
create policy "upload own avatar" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "replace own avatar" on storage.objects;
create policy "replace own avatar" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "read own avatar files" on storage.objects;
create policy "read own avatar files" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "delete own avatar" on storage.objects;
create policy "delete own avatar" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 'call' = "started a video call" (the app shows a join button and notifies the room).
alter table public.messages add column if not exists kind text not null default 'text' check (kind in ('text', 'call'));
-- Set once the push for this message went out (push_targets hands the targets out only once).
alter table public.messages add column if not exists notified_at timestamptz;

-- Web Push subscriptions of a browser / home-screen app. Clients only see and remove their own.
create table if not exists public.push_subscriptions (
  endpoint text primary key check (char_length(endpoint) <= 1000),
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists "see own push subscriptions" on public.push_subscriptions;
create policy "see own push subscriptions" on public.push_subscriptions for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "remove own push subscriptions" on public.push_subscriptions;
create policy "remove own push subscriptions" on public.push_subscriptions for delete to authenticated using ((select auth.uid()) = user_id);

-- Register this device for the caller (a device that was signed in with another account moves over).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if p_endpoint !~ '^https://' then raise exception 'invalid_endpoint'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
end;
$$;

-- What to push for a message the caller just wrote: who gets it and what it says. Only the author, only
-- within 5 minutes and only once (notified_at). The endpoints are useless without the server's VAPID key.
create or replace function public.push_targets(p_message bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  m public.messages;
  r public.rooms;
  sender text;
  sample_name text;
  targets jsonb;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into m from public.messages where id = p_message;
  if not found or m.user_id <> uid then raise exception 'not_found'; end if;
  if m.notified_at is not null or m.created_at < now() - interval '5 minutes' then
    return jsonb_build_object('targets', '[]'::jsonb);
  end if;
  update public.messages set notified_at = now() where id = p_message;
  select * into r from public.rooms where id = m.room_id;
  select display_name into sender from public.profiles where user_id = uid;
  if m.sample_id is not null then select name into sample_name from public.community_samples where id = m.sample_id; end if;
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
    into targets
    from public.push_subscriptions s
    join public.room_members rm on rm.user_id = s.user_id and rm.room_id = m.room_id
    where s.user_id <> uid;
  return jsonb_build_object(
    'room_id', m.room_id, 'room_kind', r.kind, 'room_name', r.name,
    'sender', coalesce(sender, 'Jemand'), 'kind', m.kind, 'body', left(m.body, 140), 'sample', sample_name,
    'targets', targets);
end;
$$;

-- Drop a subscription the push service reported as gone (404/410); only for members of a shared room.
create or replace function public.forget_push_endpoint(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions s
  where s.endpoint = p_endpoint
    and exists (
      select 1 from public.room_members a join public.room_members b on a.room_id = b.room_id
      where a.user_id = auth.uid() and b.user_id = s.user_id
    );
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.save_push_subscription(text, text, text)', 'public.push_targets(bigint)', 'public.forget_push_endpoint(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- =====================================================================
-- Reactions (like = ❤️, emojis) and comments on shared samples (issue #156, 2026-12-09).
-- Whoever may see a sample may react and comment; you remove your own, the sample's owner may remove any comment on it.
-- =====================================================================

create table if not exists public.sample_reactions (
  sample_id uuid not null references public.community_samples (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '🔥', '🤯', '👏', '😍')),
  created_at timestamptz not null default now(),
  primary key (sample_id, user_id, emoji)
);
create index if not exists sample_reactions_user on public.sample_reactions (user_id);

alter table public.sample_reactions enable row level security;
drop policy if exists "see reactions of visible samples" on public.sample_reactions;
create policy "see reactions of visible samples" on public.sample_reactions for select to authenticated
  using (public.can_see_sample(sample_id));
drop policy if exists "react as self" on public.sample_reactions;
create policy "react as self" on public.sample_reactions for insert to authenticated
  with check ((select auth.uid()) = user_id and public.can_see_sample(sample_id));
drop policy if exists "remove own reaction" on public.sample_reactions;
create policy "remove own reaction" on public.sample_reactions for delete to authenticated using ((select auth.uid()) = user_id);

create table if not exists public.sample_comments (
  id uuid primary key default gen_random_uuid(),
  sample_id uuid not null references public.community_samples (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists sample_comments_sample on public.sample_comments (sample_id, created_at);
create index if not exists sample_comments_user on public.sample_comments (user_id);

alter table public.sample_comments enable row level security;
drop policy if exists "see comments of visible samples" on public.sample_comments;
create policy "see comments of visible samples" on public.sample_comments for select to authenticated
  using (public.can_see_sample(sample_id));
drop policy if exists "comment as self" on public.sample_comments;
create policy "comment as self" on public.sample_comments for insert to authenticated
  with check ((select auth.uid()) = user_id and public.can_see_sample(sample_id));
drop policy if exists "remove own or received comments" on public.sample_comments;
create policy "remove own or received comments" on public.sample_comments for delete to authenticated
  using (
    (select auth.uid()) = user_id
    or exists (select 1 from public.community_samples s where s.id = sample_id and s.user_id = (select auth.uid()))
  );
