# Packs shop (issue #186): money loop v1

DRKNSS Music is Charly's label; the first pack is Carl Haze x Stanix (hard techno). Flow: catalogue in Supabase, preview for everybody,
Stripe checkout on the web, the **server** writes the entitlement after Stripe confirms the payment, the app then downloads the files
into the library (folder = pack title, sample id `pack:<item id>`). Nothing in the app can unlock a pack.

## What Charly must do (once)

1. **Supabase SQL** (Dashboard → SQL Editor → paste `supabase/packs.sql` → Run). Idempotent. It creates `packs`, `pack_items`,
   `pack_entitlements`, `pack_orders` with RLS (users can only READ published packs and their own entitlements/orders, nobody can
   write them from the client) and the buckets `pack-previews` (public) and `pack-files` (private, no policy = service role only).
2. **Vercel env vars** (Project `loopvx-native` → Settings → Environment Variables), then redeploy:

   | Variable | Value |
   |---|---|
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` secret. Server only, never `EXPO_PUBLIC_`. |
   | `STRIPE_SECRET_KEY` | Stripe → Developers → API keys (`sk_live_…`, use `sk_test_…` first). |
   | `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → endpoint `https://loopvx-native.vercel.app/api/packs`, events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `charge.refunded` → signing secret `whsec_…`. |
   | `PACKS_SITE_URL` (optional) | Where Stripe returns to, default `https://loopvx-native.vercel.app`. |

   `SUPABASE_URL` / `SUPABASE_ANON_KEY` are already used by the other functions. Without the Stripe variables the shop shows
   "Bezahlung ist noch nicht eingerichtet" and `POST /api/packs {action:'checkout'}` answers 503: **nothing is ever marked as paid**.
3. Check in Stripe test mode with card 4242 4242 4242 4242 before going live.

## Add the DRKNSS pack (admin path, SQL editor + Storage)

1. Storage → bucket `pack-previews`: upload `cover.jpg` and `preview.mp3` (a short teaser, ideally 30–60 s). Copy their public URLs.
2. Storage → bucket `pack-files` (private): upload the samples under `drknss-vol1/…` (e.g. `drknss-vol1/Kicks/Kick 01.wav`).
3. SQL editor:

```sql
insert into public.packs (id, title, artist, label, genre, bpm_min, bpm_max, key, price_web, price_ios, cover_url, preview_url, description, licence, status)
values ('drknss-vol1', 'DRKNSS Vol. 1', 'Carl Haze x Stanix', 'DRKNSS Music', 'Hard Techno', 150, 160, null,
        1999, 2499,                        -- euro cents: web is cheaper than iOS (Apple's cut)
        'https://<project>.supabase.co/storage/v1/object/public/pack-previews/drknss-vol1/cover.jpg',
        'https://<project>.supabase.co/storage/v1/object/public/pack-previews/drknss-vol1/preview.mp3',
        'Hard-Techno-Kicks, Rumble, Screeches und Vocal-Chops.',
        'Lizenz: royalty-free für eigene Produktionen, kein Weiterverkauf oder Teilen der Einzelsamples. (Text von Charly/Stanix prüfen.)',
        'draft');                          -- 'draft' = invisible in the shop; switch to 'published' when ready

insert into public.pack_items (pack_id, name, category, folder, bpm, key, file_path, size_bytes, sort) values
  ('drknss-vol1', 'Kick 01.wav', 'kick', 'Kicks', 155, null, 'drknss-vol1/Kicks/Kick 01.wav', null, 1);
  -- category: kick | synth | top | vocal | other. One row per file.

update public.packs set status = 'published' where id = 'drknss-vol1';
```

## Test pack / review account (no payment)

Grant a pack by hand (the same row Stripe's webhook writes, `source = 'manual'`):

```sql
insert into public.pack_entitlements (user_id, pack_id, source)
select id, 'drknss-vol1', 'manual' from auth.users where email = 'review@example.com'
on conflict do nothing;
-- take it away again:  delete from public.pack_entitlements where pack_id = 'drknss-vol1' and source = 'manual';
```

For a review pack set `price_web = 0`-style test packs to `status = 'draft'` and use the grant above; a draft is not visible in the shop, so
publish a separate "Test Pack" if the reviewer must see it in the list.

## Security model

- `pack_entitlements` / `pack_orders` have a `select own rows` policy and **no** insert/update/delete policy, plus revoked table grants: a client can't unlock anything.
- Files sit in the private bucket `pack-files` (no storage policy). `api/packs.ts` `files` checks the entitlement with the service role and
  only then returns 10-minute signed URLs. No entitlement = 403, preview only.
- The price is read from the database in the checkout, never from the client. The webhook verifies Stripe's HMAC signature on the raw body
  (5 min tolerance), only a session with `payment_status = paid` whose order WE created (order id + session id + user + pack must match) unlocks.
  A full refund (`charge.refunded`) marks the order `refunded` and removes the Stripe entitlement.
- Bought samples are `pack:` ids: never shared into the community. They do sync to the buyer's own Drive like every library sample.

## Receipts, refunds, support

Orders (`pack_orders`) show in Packs → Meine Packs → Bestellungen with status and a number. Stripe sends the payment receipt e-mail if "Customer emails"
are on in Stripe's settings. Refund = Stripe dashboard (the webhook then locks the pack). The support contact in the UI is a placeholder:
**add Charly's support address in `SUPPORT` in `src/ui/PacksPanel.tsx`**.

## iOS (not implemented, on purpose)

Apple requires In-App Purchase for digital goods unlocked inside the iOS app, so the iPhone app shows the iOS price but has **no buy button and no fake purchase**.
Planned path: create a non-consumable IAP per pack in App Store Connect (product id stored in `packs.ios_product_id`), buy with StoreKit 2 (e.g. `expo-iap` / RevenueCat),
send the signed transaction to a new `api/packs.ts` action that verifies it with Apple's App Store Server API and inserts `pack_entitlements (source = 'apple')`.
The same account then unlocks the pack on web and iOS (the entitlement is per Supabase user). Web price < iOS price because of Apple's cut. Check Apple's
current rules on linking to external purchase before adding a "buy on the web" link in the iOS app.

## Not tried

Never run against real Stripe or real Supabase (no keys in the sandbox): tests use mocks (`tests/packs.test.ts`). Not seen in a browser or on a device.
