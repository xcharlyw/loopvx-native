-- LOOPVX Ableton plugins: keys that let the Max for Live devices (AI Vocals, AI Arranger) call the
-- app's server functions without a Google sign-in inside Ableton. Run in the Supabase SQL editor of
-- the "Loopvx" project (imjsaqqbfpyegkkqcgzf); safe to run again.
--
-- A key is made in the app (signed in), shown once, and pasted into the device. Only its SHA-256
-- hash is stored. The server functions trade a key for the owner's e-mail (`plugin_email`) and then
-- apply the same ALLOWED_EMAILS rule as for a signed-in app user.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.plugin_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  token_hash text not null unique,
  label text not null default 'Ableton',
  created_at timestamptz not null default now(),
  last_used timestamptz
);

alter table public.plugin_tokens enable row level security;

-- The owner may list and delete their keys (never read a key: only the hash is stored); creating goes through the function.
drop policy if exists plugin_tokens_select on public.plugin_tokens;
create policy plugin_tokens_select on public.plugin_tokens for select using ((select auth.uid()) = user_id);
drop policy if exists plugin_tokens_delete on public.plugin_tokens;
create policy plugin_tokens_delete on public.plugin_tokens for delete using ((select auth.uid()) = user_id);

-- A new key for the signed-in user ("lvx_" + 48 hex characters), returned once.
create or replace function public.create_plugin_token(p_label text default 'Ableton')
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  t text;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if (select count(*) from public.plugin_tokens where user_id = auth.uid()) >= 10 then
    raise exception 'too many plugin keys';
  end if;
  t := 'lvx_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.plugin_tokens (user_id, token_hash, label)
  values (auth.uid(), encode(extensions.digest(t, 'sha256'), 'hex'), left(coalesce(nullif(trim(p_label), ''), 'Ableton'), 40));
  return t;
end;
$$;

revoke all on function public.create_plugin_token(text) from public, anon;
grant execute on function public.create_plugin_token(text) to authenticated;

-- The e-mail of a key's owner, or null for an unknown key. Callable without a session (the key is the secret).
create or replace function public.plugin_email(p_token text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid;
  mail text;
begin
  if p_token is null or p_token !~ '^lvx_[0-9a-f]{48}$' then
    return null;
  end if;
  update public.plugin_tokens set last_used = now()
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  returning user_id into uid;
  if uid is null then
    return null;
  end if;
  select email into mail from auth.users where id = uid;
  return mail;
end;
$$;

revoke all on function public.plugin_email(text) from public;
grant execute on function public.plugin_email(text) to anon, authenticated;

-- ---------- Bridge templates and projects (2026-11-27) ----------
-- The Bridge's Aufbau-Vorlagen are also kept here, so another Mac and the app ("Track bauen" → Ableton-Vorlage) see them, and
-- "An LOOPVX senden" drops an arrangement from Live into an inbox the app imports as a project. The Bridge only has its plugin key,
-- so it reaches these through security-definer functions that take the key; the app reads its own rows through RLS.

create table if not exists public.ableton_templates (
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, name)
);
alter table public.ableton_templates enable row level security;
drop policy if exists ableton_templates_select on public.ableton_templates;
create policy ableton_templates_select on public.ableton_templates for select using ((select auth.uid()) = user_id);
drop policy if exists ableton_templates_delete on public.ableton_templates;
create policy ableton_templates_delete on public.ableton_templates for delete using ((select auth.uid()) = user_id);

create table if not exists public.ableton_inbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  data jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.ableton_inbox enable row level security;
drop policy if exists ableton_inbox_select on public.ableton_inbox;
create policy ableton_inbox_select on public.ableton_inbox for select using ((select auth.uid()) = user_id);
drop policy if exists ableton_inbox_delete on public.ableton_inbox;
create policy ableton_inbox_delete on public.ableton_inbox for delete using ((select auth.uid()) = user_id);

-- The owner of a plugin key (null for an unknown one). Internal: not callable from outside.
create or replace function public.plugin_user(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid;
begin
  if p_token is null or p_token !~ '^lvx_[0-9a-f]{48}$' then
    return null;
  end if;
  update public.plugin_tokens set last_used = now()
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  returning user_id into uid;
  return uid;
end;
$$;
revoke all on function public.plugin_user(text) from public, anon, authenticated;

-- A template from the Bridge: the same name (any case) replaces, at most 20 per user (the oldest go).
create or replace function public.plugin_save_template(p_token text, p_name text, p_data jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.plugin_user(p_token);
  nm text := left(trim(coalesce(p_name, '')), 32);
begin
  if uid is null or nm = '' or octet_length(p_data::text) > 1000000 then
    return false;
  end if;
  delete from public.ableton_templates where user_id = uid and lower(name) = lower(nm);
  insert into public.ableton_templates (user_id, name, data) values (uid, nm, p_data);
  delete from public.ableton_templates where user_id = uid and name in (
    select name from public.ableton_templates where user_id = uid order by updated_at desc offset 20
  );
  return true;
end;
$$;
revoke all on function public.plugin_save_template(text, text, jsonb) from public;
grant execute on function public.plugin_save_template(text, text, jsonb) to anon, authenticated;

create or replace function public.plugin_delete_template(p_token text, p_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.plugin_user(p_token);
begin
  if uid is null then
    return false;
  end if;
  delete from public.ableton_templates where user_id = uid and lower(name) = lower(trim(coalesce(p_name, '')));
  return true;
end;
$$;
revoke all on function public.plugin_delete_template(text, text) from public;
grant execute on function public.plugin_delete_template(text, text) to anon, authenticated;

-- Every template of the key's owner (the Bridge merges them with its own), null for an unknown key.
create or replace function public.plugin_templates(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.plugin_user(p_token);
begin
  if uid is null then
    return null;
  end if;
  return coalesce((select jsonb_agg(data order by updated_at desc) from public.ableton_templates where user_id = uid), '[]'::jsonb);
end;
$$;
revoke all on function public.plugin_templates(text) from public;
grant execute on function public.plugin_templates(text) to anon, authenticated;

-- An arrangement sent from Live ("An LOOPVX senden"): into the owner's inbox, at most 20 waiting, 4 MB each.
create or replace function public.plugin_send_project(p_token text, p_name text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := public.plugin_user(p_token);
  new_id uuid;
begin
  if uid is null or octet_length(p_data::text) > 4000000 then
    return null;
  end if;
  insert into public.ableton_inbox (user_id, name, data) values (uid, left(coalesce(nullif(trim(p_name), ''), 'Aus Ableton'), 60), p_data) returning id into new_id;
  delete from public.ableton_inbox where user_id = uid and id in (
    select id from public.ableton_inbox where user_id = uid order by created_at desc offset 20
  );
  return new_id;
end;
$$;
revoke all on function public.plugin_send_project(text, text, jsonb) from public;
grant execute on function public.plugin_send_project(text, text, jsonb) to anon, authenticated;

-- ---------- Song texts and exports shared between the app and the Bridge (2026-11-27) ----------
-- Karl: "no connection to Songtext or Projekte". The app keeps its saved song texts here too (and reads them back), and records each
-- Ableton export it writes to Drive, so the Bridge lists both with its plugin key.
create table if not exists public.song_texts (
  user_id uuid not null references auth.users on delete cascade,
  id text not null,
  title text not null,
  text text not null,
  language text,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
-- training = the app's "Dein Stil trainieren" / inspiration switch: the Bridge sends these texts with its lyric requests too
alter table public.song_texts add column if not exists training boolean not null default false;
alter table public.song_texts enable row level security;
drop policy if exists song_texts_own on public.song_texts;
create policy song_texts_own on public.song_texts for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create table if not exists public.ableton_exports (
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  folder text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, name)
);
alter table public.ableton_exports enable row level security;
drop policy if exists ableton_exports_own on public.ableton_exports;
create policy ableton_exports_own on public.ableton_exports for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create or replace function public.plugin_songtexts(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.plugin_user(p_token);
begin
  if uid is null then return null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'text', text, 'language', language, 'training', training) order by updated_at desc)
    from (select * from public.song_texts where user_id = uid order by updated_at desc limit 50) t), '[]'::jsonb);
end; $$;
revoke all on function public.plugin_songtexts(text) from public;
grant execute on function public.plugin_songtexts(text) to anon, authenticated;

create or replace function public.plugin_save_songtext(p_token text, p_title text, p_text text, p_language text)
returns text language plpgsql security definer set search_path = public as $$
declare uid uuid := public.plugin_user(p_token); nid text;
begin
  if uid is null or coalesce(trim(p_text), '') = '' or length(p_text) > 20000 then return null; end if;
  select id into nid from public.song_texts where user_id = uid and lower(title) = lower(trim(coalesce(p_title, '')));
  nid := coalesce(nid, 'abl-' || replace(gen_random_uuid()::text, '-', ''));
  insert into public.song_texts (user_id, id, title, text, language, updated_at)
  values (uid, nid, left(coalesce(nullif(trim(p_title), ''), 'Songtext'), 60), p_text, p_language, now())
  on conflict (user_id, id) do update set title = excluded.title, text = excluded.text, language = excluded.language, updated_at = now();
  return nid;
end; $$;
revoke all on function public.plugin_save_songtext(text, text, text, text) from public;
grant execute on function public.plugin_save_songtext(text, text, text, text) to anon, authenticated;

create or replace function public.plugin_exports(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.plugin_user(p_token);
begin
  if uid is null then return null; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', name, 'folder', folder, 'at', updated_at) order by updated_at desc)
    from public.ableton_exports where user_id = uid), '[]'::jsonb);
end; $$;
revoke all on function public.plugin_exports(text) from public;
grant execute on function public.plugin_exports(text) to anon, authenticated;
