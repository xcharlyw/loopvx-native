# Google OAuth verification (no CASA assessment)

SAMPLEVX asks Google for one Drive scope, and it is not "restricted":

| Scope | Class | Used for |
|---|---|---|
| `openid` `email` `profile` | non-sensitive | sign-in (the SAMPLEVX account) |
| `https://www.googleapis.com/auth/drive.file` | non-sensitive | files and folders the app created, plus files the user opens in the Google Picker |

`drive.file` does not need the paid yearly CASA assessment. Restricted scopes (`drive.readonly`, `drive`) did: an earlier build requested `drive.readonly` so the app could browse any folder. That scope is no longer requested (see CLAUDE.md, "Auth / Drive"). Sensitive scopes (`gmail.send` and the like) are not used.

Sign-in and Drive are two steps. `signIn` sends only `openid email profile`. „Google Drive verbinden“ sends those plus `drive.file`, with `access_type=offline` and `prompt=consent`, and does **not** send `include_granted_scopes`. A refresh token keeps whatever was granted until the user reconnects; the app shows a hint while the stored token still lists `drive.readonly`.

Because the only Drive scope is non-sensitive, Google's sensitive-scope review is not required once `drive.readonly` is removed from the consent screen. Publishing the consent screen to production is still required: while the app is in "Testing", refresh tokens expire after 7 days. If the Cloud project previously requested `drive.readonly`, the verification form may still ask about it until that scope is deleted from the consent screen. The texts below are what to paste if it does.

## Consent screen settings (manual, in Google Cloud Console)

The app does not change the Cloud project. The owner does this once:

- App name: **SAMPLEVX**
- Home page: `https://loopvx-native.vercel.app`
- Privacy policy: a public URL on a domain you control. The repo does not ship one yet; the consent screen refuses to go to production without it. Put the same URL in the app when it exists.
- Authorized domain: `loopvx-native.vercel.app` (or a custom domain in front of it). The domain must be verified in Google Search Console with the same Google account that owns the Cloud project.
- Scopes on the consent screen: `openid`, `email`, `profile`, `drive.file`. **Remove `drive.readonly`** (and `drive`, if it is listed). Google asks you to justify every scope that stays on the list, even if the app no longer sends it.
- Supabase → Authentication → Providers → Google: if the provider's "Scopes" field still lists `drive.readonly` or `drive`, remove it there too. The app no longer sends it, but a scope configured on the provider is added to the request. Do not change the client id or secret.
- User type: External. Publish to **In production**. In "Testing" the limit is 100 test users and refresh tokens die after 7 days.
- OAuth client: the same Web client Supabase uses (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` on Vercel). Authorized redirect URIs stay the ones Supabase already has (`https://imjsaqqbfpyegkkqcgzf.supabase.co/auth/v1/callback`). Do not create a second client for this.
- Optional, for the in-Drive picker on the web: enable the **Google Picker API** and create a browser API key restricted by HTTP referrer to the app's origin. Set it as `EXPO_PUBLIC_GOOGLE_PICKER_KEY` (public, not a secret). The Picker also needs the Cloud project number (`setAppId`). The app derives that from the numeric prefix of `GOOGLE_CLIENT_ID` (the digits before the first `-`). Set `EXPO_PUBLIC_GOOGLE_APP_ID` only to override it. Both values are public. Without the picker key, the web import uses the file picker. The iPhone import uses the Files app either way.

## Scope justification (paste into the form, if it still asks)

**drive.file**

> SAMPLEVX is a music app (a small studio for producing tracks). With drive.file the app stores, in the user's own Google Drive, only files the app itself creates: the user's projects (JSON), samples (audio), MIDI files, song lyrics, stem exports and Ableton project exports, all under a folder named SAMPLEVX that the app creates. drive.file limits access to files and folders the app created and to files the user explicitly opens with the Google Picker, so SAMPLEVX cannot see, list or modify any other file in the user's Drive. The app does not share files and does not read sharing settings. A wider scope is not used: importing other files happens through the device's file picker (on iPhone, the Files app, which can show Drive) or through the Google Picker, not by reading the whole Drive.

**openid, email, profile**

> These identify the signed-in user (the SAMPLEVX account). They are not used to read Gmail, Drive or any other Google product. Drive access is a separate consent, and only drive.file.

## Limited Use disclosure

> SAMPLEVX's use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. Data from Google is used only to provide the user-facing features described above (keeping the user's own projects and audio in a folder the app created, and opening files the user picks), is not transferred to others except as necessary to provide those features or to comply with law, is not used for advertising, and no human reads it except with the user's consent, for security, or as required by law.

## Reviewer access

Server functions (Drive token exchange included) allow only addresses in the Vercel env `ALLOWED_EMAILS`. A Google reviewer cannot sync until that address is on the list. Do not put the password or the address in this repo.

1. Pick an address you can read, used only for this review. Add it to `ALLOWED_EMAILS` on the Vercel project `loopvx-native` (comma-separated). No 2FA on this Google account.
2. Sign in with it on `https://loopvx-native.vercel.app`. Leave **Google Drive disconnected** so the reviewer sees the Drive consent screen (Einstellungen → „Google Drive verbinden“).
3. Put the e-mail and the Google password **only into the Google form**.

There is no separate demo mode that talks to Google. The reviewer uses this account.

## Demo video script (YouTube, unlisted, about 3 minutes, English)

Record the desktop browser full screen with the address bar visible. The reviewer must see the OAuth consent screen with the client id visible in the URL, and `drive.file` actually used. Speak, or add English captions. Have a second tab open on Google Drive.

| Time | Show | Say |
|---|---|---|
| 0:00 | `https://loopvx-native.vercel.app`, the sign-in screen | "SAMPLEVX is a music studio app. Sign-in does not ask for access to the user's whole Drive." |
| 0:15 | Tap **Mit Google anmelden**. If a consent screen appears, zoom the address bar (`accounts.google.com`, client id visible) and show that Drive is not in the list, or that only the account identity is requested. Land in the app. | "The user signs in with their Google account." |
| 0:40 | Einstellungen → **Google Drive verbinden**. Zoom the address bar, then the consent screen. It must list access to files the app creates (drive.file) and must **not** list "see and download all your Google Drive files". Click **Allow**. The card says Google Drive is connected. | "Connecting Drive asks for one permission: files created by this app. There is no permission to read the rest of the Drive." |
| 1:20 | Make a small change in the arrangement and wait until the status says synchronisiert. Switch to Drive: the folder **LOOPVX** holds the project file the app just wrote. Open no other folder. | "Projects are saved in a folder the app created. With drive.file the app cannot see any other file." |
| 2:00 | Library → Google Drive → **Dateien wählen**. Pick one audio file from the computer (or, if the Picker key is set, from the Google Picker). It appears in the library. | "Files from outside that folder are chosen by the user. The app does not browse the Drive." |
| 2:30 | Einstellungen → **Abmelden**. The sign-in screen is back. | "The user can disconnect by signing out, here or in their Google account settings." |

If Google still has `drive.readonly` on the consent screen, the video will show it and the review will ask why. Remove the scope before recording.

## Before you submit

- Consent screen: `drive.readonly` removed, status **In production**, privacy policy URL and authorized domain set.
- Supabase Google provider scopes do not add `drive.readonly` back.
- Search Console: the app's domain verified.
- Each existing account that connected with the old scope should tap „Google Drive neu verbinden“ once (the app shows the hint). That revokes the old refresh token before the new consent, because revoking any token for this client revokes the whole grant. If the old permission is still listed afterwards, the user removes SAMPLEVX at https://myaccount.google.com/permissions and connects again.
- `EXPO_PUBLIC_GOOGLE_PICKER_KEY` is optional and not required for verification.

## After submitting

Google answers by e-mail when a review is actually required, often with one question (a scope still on the consent screen, or the domain not verified). A project that only requests non-sensitive scopes is usually not held for the sensitive-scope review.
