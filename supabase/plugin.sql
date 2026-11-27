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
