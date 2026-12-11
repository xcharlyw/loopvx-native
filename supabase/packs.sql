-- Sample pack shop (issue #186). Run once in the Supabase SQL editor (Dashboard -> SQL Editor -> New query -> paste -> Run).
-- Idempotent. The shop's money loop:
--   packs / pack_items      the catalogue (readable by everybody while status = 'published'; drafts only by the service role)
--   pack_entitlements       "this user owns this pack". NO insert/update/delete policy for users: only the server
--                           (api/packs.ts, service-role key) writes it after a verified Stripe payment or a manual grant.
--   pack_orders             receipts / order state, readable by the buyer, written by the server only.
-- Storage:
--   pack-previews (public)  cover + preview audio, safe for everybody.
--   pack-files   (private)  the real sample files; no storage policy at all, so only the service role can read them.
--                           The app gets short-lived signed URLs from api/packs.ts, and only for an owned pack.

create table if not exists public.packs (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  title text not null check (char_length(title) between 1 and 80),
  artist text not null check (char_length(artist) between 1 and 80),
  label text not null default 'DRKNSS Music' check (char_length(label) <= 80),
  genre text not null check (genre in ('Hard Techno', 'Hard Bounce', 'Hard Groove', 'Schranz')),
  bpm_min int check (bpm_min is null or bpm_min between 40 and 250),
  bpm_max int check (bpm_max is null or bpm_max between 40 and 250),
  key text check (key is null or char_length(key) <= 20),
  -- Prices in euro cents. The web price is lower than the iOS price (Apple's cut); the same account unlocks on every platform.
  price_web int not null default 0 check (price_web >= 0 and price_web <= 100000),
  price_ios int check (price_ios is null or (price_ios >= 0 and price_ios <= 100000)),
  currency text not null default 'eur' check (currency = 'eur'),
  cover_url text,
  preview_url text,
  description text not null default '' check (char_length(description) <= 2000),
  licence text not null default '' check (char_length(licence) <= 6000),
  -- Apple product id of the pack (App Store Connect), only documented for the later IAP path.
  ios_product_id text,
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now()
);

create table if not exists public.pack_items (
  id uuid primary key default gen_random_uuid(),
  pack_id text not null references public.packs (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  -- The app's coarse category: kick | synth | top | vocal | other
  category text not null default 'other' check (category in ('kick', 'synth', 'top', 'vocal', 'other')),
  folder text check (folder is null or char_length(folder) <= 80),
  bpm numeric check (bpm is null or (bpm >= 40 and bpm <= 250)),
  key text check (key is null or char_length(key) <= 20),
  -- Path inside the private bucket pack-files, e.g. "drknss-vol1/Kick 01.wav".
  file_path text not null,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  sort int not null default 0
);
create index if not exists pack_items_pack_idx on public.pack_items (pack_id, sort);

create table if not exists public.pack_entitlements (
  user_id uuid not null references auth.users (id) on delete cascade,
  pack_id text not null references public.packs (id) on delete cascade,
  -- stripe | manual (test / review account / gift) | apple (later)
  source text not null check (source in ('stripe', 'manual', 'apple')),
  order_id uuid,
  created_at timestamptz not null default now(),
  primary key (user_id, pack_id)
);

create table if not exists public.pack_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pack_id text not null references public.packs (id),
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'refunded')),
  amount_cents int not null check (amount_cents >= 0),
  currency text not null default 'eur',
  stripe_session_id text unique,
  stripe_payment_intent text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists pack_orders_user_idx on public.pack_orders (user_id, created_at desc);
create index if not exists pack_orders_pi_idx on public.pack_orders (stripe_payment_intent);

alter table public.packs enable row level security;
alter table public.pack_items enable row level security;
alter table public.pack_entitlements enable row level security;
alter table public.pack_orders enable row level security;

-- Catalogue: published packs for everybody (also signed out), nothing else. Writes only through the service role / SQL editor.
drop policy if exists packs_read on public.packs;
create policy packs_read on public.packs for select using (status = 'published');
drop policy if exists pack_items_read on public.pack_items;
create policy pack_items_read on public.pack_items for select
  using (exists (select 1 from public.packs p where p.id = pack_id and p.status = 'published'));

-- Own rows only, read only. There is deliberately no insert / update / delete policy: a client can never unlock a pack itself.
drop policy if exists pack_entitlements_own on public.pack_entitlements;
create policy pack_entitlements_own on public.pack_entitlements for select using (user_id = auth.uid());
drop policy if exists pack_orders_own on public.pack_orders;
create policy pack_orders_own on public.pack_orders for select using (user_id = auth.uid());

revoke insert, update, delete on public.packs, public.pack_items, public.pack_entitlements, public.pack_orders from anon, authenticated;
grant select on public.packs, public.pack_items to anon, authenticated;
grant select on public.pack_entitlements, public.pack_orders to authenticated;

-- Storage. previews: public read. files: private, no policy = only the service role (api/packs.ts) can read or sign.
insert into storage.buckets (id, name, public) values ('pack-previews', 'pack-previews', true) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('pack-files', 'pack-files', false) on conflict (id) do update set public = false;

notify pgrst, 'reload schema';
