# SAMPLEVX native – notes for Claude

**Renamed LOOPVX → SAMPLEVX (2026-12-11)**, repo `xcharlyw/samplevx-native`. Older notes below still say LOOPVX.
Keep these under the old name, existing data depends on them: the `.loopvx` / `loopvx.json` backup format, `loopvx:*`
storage keys, IndexedDB `loopvx-audio`, the Drive folder `LOOPVX` and its `loopvx` app property, header
`x-loopvx-plugin`, realtime channel names, `modules/loopvx-midi`, the DSP worklet `loopvx-synth`, and the Vercel
project / URL `loopvx-native`. The Ableton Bridge and Session Notes (`ableton/`, `plugins/`) are not renamed yet.
SoulVX is a separate product: never rename it.

Owner: Karl (hard techno DJ "Carl Haze", Austria). He talks German; **all UI copy is German**.
Code, comments and commits in English. He tests on an iPhone (Chrome/Safari, i.e. WebKit) and a PC.

This is the Expo / React Native rebuild (web + iOS + Android) of the original PWA in
`xcharlyw/loopvx` (Vite + React). The original stays live at loopvx.vercel.app and is the
**design reference**: the UI was ported 1:1 (tokens in `src/constants/theme.ts`, copied from its
`src/styles.css`). Keep new UI in that style. Live web build: https://loopvx-native.vercel.app
(Vercel project `loopvx-native`, deploys `main` on push). Also read `AGENTS.md` (Expo rules).

## Product

Minimal mobile producing studio, "Ableton, but small". Default tracks: Kick + Bass/Rumble, Top Loop,
Synth/Lead, Vocals. Hard techno tempos 145–165 BPM. Positions and lengths are in **bars** (4/4).
Loops warp by playbackRate = projectBpm / sampleBpm: re-pitch by default, or per sample
`warp: 'stretch'` (time-stretch, pitch kept) through react-native-audio-api's `pitchCorrection`.
On web that stretcher is a worklet loaded from `/react-native-audio-api/signalsmithStretch.mjs`,
copied into `public/` by `scripts/copy-web-assets.js` on `npm install` (not committed). Offline
export waits for each stretcher (`voiceReady`); never `suspend()` an OfflineAudioContext with
stretchers in it: Chromium crashes.

## Verify before every push

```bash
npx tsc --noEmit
npx jest                                     # app tests (src/**/*.test.ts) + server tests (tests/)
npx expo export --platform web --output-dir <scratch>/dist-web   # the real build gate
npx expo export --platform ios --output-dir <scratch>/dist-ios   # when touching native-only code
```

`expo install` and `expo lint` can't reach api.expo.dev from the sandbox: pick SDK-compatible
versions from `node_modules/expo/bundledNativeModules.json` and `npm install` them.

Browser checks: Playwright from `/opt/node-tools/node_modules/playwright` with
`executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'` (if that path is gone: plain `require('playwright')` and `chromium.launch()` use the pre-installed browser), iPhone via
`devices['iPhone 13']`, dev server `CI=1 npx expo start --web --port 8081 --clear`.
- **Metro serves stale bundles** after edits: restart it with `--clear` before trusting a result.
- `pkill -f "expo start"` also matches (and kills) the shell running it: run it as its own command.
- Finger input on react-native-web differs from mouse: test touch paths with `page.touchscreen`
  or CDP `Input.dispatchTouchEvent`, not only `mouse`.

## Layout

```
src/app/            expo-router entry (one screen; the app is src/ui/App.tsx)
src/ui/             screens and panels (ArrangeView, SessionView, *Panel sheets, BottomBar, TopBar)
src/audio/          engine.ts (react-native-audio-api), dsp/ (new synth engine: AudioWorklet DSP core), mixgraph.ts (track strips: filter, drive, pan,
                    fader, reverb/delay sends; one per context, live and offline), fx.ts + synth.ts
                    (pure effect/instrument math; synth.ts `planVoice` is the recipe of one synth note),
                    presets.ts (sound library + applyPreset), tempo.ts (BPM detection),
                    devices.ts + devicemath.ts + devicenodes.ts + devicebay.ts (device chain, see below),
                    timing.ts (pure tempo math), wav.ts, pageAudio.ts
src/lib/            store.ts (state, undo, autosave), project.ts (pure project mutations), actions.ts,
                    midi.ts (.mid read/write), patterns.ts (seeded pattern generator, drums and bass),
                    melody.ts (scales, chord progressions, trance/reese/hypnotic/pad/stab generators),
                    samples(.web).ts, sync*.ts + drive.ts (Google Drive sync), supabase.ts, vocals.ts
src/storage/db.ts   AsyncStorage persistence; emits change events (Drive sync listens)
api/                Vercel Functions (vocals.ts, drive-token.ts, splice.ts, arrange.ts, stems.ts); api/_lib is shared, not deployed
tests/              server tests (anything in api/ is deployed as a function)
```

## Rules

- **Project state is immutable; change it only through `updateProject()`** (`src/lib/store.ts`).
  It records undo (`History`, bursts of `reschedule: false` edits merge into one step), autosaves,
  and reschedules audio. Pure logic (tempo math, project edits, sync planning) goes in testable
  modules with a `*.test.ts` next to them.
- **Platform splits** live in file pairs (`samples.ts` / `samples.web.ts`, `url-polyfill*`).
  Web stores audio in IndexedDB, native in the document directory. Web `decodeAudioData` needs an
  ArrayBuffer, native takes a file URI. Guard window/document access with `Platform.OS === 'web'`
  (Expo pre-renders the web build in Node: no `window` at import time, so the Supabase client is lazy).
- **iOS web audio**: the AudioContext may only start inside a tap, and the silent switch mutes Web
  Audio unless the page plays media (`pageAudio.ts`). `engine.unlock()` handles both and rebuilds a
  context iOS left stuck after an interruption. Decoding uses a suspended context; never resume
  outside a gesture.
- **Secrets stay server-side** (Vercel env): `ELEVENLABS_API_KEY`, `GOOGLE_CLIENT_SECRET`, `GEMINI_API_KEY`. Never put
  a secret in `src/config.ts` or an `EXPO_PUBLIC_` variable. Public: Supabase URL + publishable key.
  Server functions authorize via the caller's Supabase token + `ALLOWED_EMAILS` (`api/_lib/auth.ts`).
  **Own ElevenLabs account per user**: Optionen → "ElevenLabs-Account …" (`ElevenPanel`, `lib/elevenKey.ts`) stores the user's API key on the device only (kv `elevenKey`, never synced, never on the server). `api/vocals.ts`, `api/voice.ts` and `api/stems.ts` take it from the header `x-elevenlabs-key` (`elevenAccess` in `_lib/auth.ts`); with a key any signed-in Supabase user may call them (`authorize(req, { anyUser: true })`, no `ALLOWED_EMAILS` check, the credits are theirs), without one the server's `ELEVENLABS_API_KEY` is used and `ALLOWED_EMAILS` still applies. No key and no server key = 400 "Kein ElevenLabs-Key". Cloned voices belong to the account that made them. Tests in `tests/elevenKey.test.ts`.
- **Auth / Drive**: Supabase "Loopvx" project (`imjsaqqbfpyegkkqcgzf`, Google provider). Google
  sign-in also requests `drive.file` with offline access; the Google refresh token is kept on the
  device and traded for access tokens by `api/drive-token.ts` (needs `GOOGLE_CLIENT_ID/SECRET` of the
  same OAuth client). Sync mirrors projects (JSON) and samples (audio) into a "LOOPVX" Drive folder;
  `syncPlan.ts` is the merge (newest wins, deletions via synced/deleted memory). Never hard-delete on
  Drive (trash only). Sign-in (`signIn` in `src/lib/supabase.ts`) asks only for `openid email profile`. A separate step „Google Drive verbinden“ (`connectDrive`) asks for `drive.file` (`DRIVE_FILE_SCOPE` in `config.ts`) together with those identity scopes, `access_type=offline` and `prompt=consent`. `include_granted_scopes` is not sent. A new consent alone does not drop the old grant: revoking any token for this client revokes the whole grant, so `connectDrive` revokes the stored refresh token first and only then asks again. On the phone it also drops the cached access token and fetches a new one, so the old `drive.readonly` token is not reused for up to an hour. `drive.readonly` is not requested: it is a restricted scope and would need a paid CASA audit. The refresh token stays on the device and `api/drive-token.ts` still returns the granted `scope`. `googleHasOldScopes` (`lib/googleScopes.ts`, `OLD_SCOPES`) is true when that scope still contains `drive.readonly` or the full `drive` scope; Einstellungen then shows „Google Drive neu verbinden“ and the app toasts the same German hint once. The app opens after sign-in even when Drive is not connected yet; sync starts once it is. Library → Google Drive no longer browses the whole Drive (`browseChildren` / `searchByName` / `driveCanRead` are gone). „Dateien wählen“ uses `expo-document-picker` (on iOS the Files app, which includes Drive). On the web, when `EXPO_PUBLIC_GOOGLE_PICKER_KEY` is set, the Google Picker opens with the Drive token so the chosen files become readable under `drive.file` (`googlePicker.web.ts`, `drivePick.ts`); otherwise the same file picker. Picked Drive files go through `importDriveItems` (id `drive:<fileId>`). Melody training lists only `listMidiFiles()` (LOOPVX/MIDI). `copyFile` is still tried for a sample that has a `driveId` and, when Drive refuses, the bytes on the device are uploaded; a missing or invisible original with no local audio is counted as missing (`DriveRequestError.missing`), not a failed sync. The AI arranger no longer searches Drive by name. Never write outside the LOOPVX folder. Scope justifications, the Limited Use text and the console steps are in `docs/GOOGLE-VERIFICATION.md`. The SoulVX Supabase project and its Google client are unrelated: don't touch.
- Commit trailers per the session's attribution reminder; no model names in pushed artifacts.

**Drive errors** (`lib/driveError.ts`, tested; used by `call` and the upload in `drive.ts`): Google answers JSON, so an **HTML** body means a page from the network in between (Karl at the office PC:
"Google Drive 403: <!--# Id: streamingmedia.html … <!DOCTYPE HTML PUBLIC …"): `driveErrorText` names the page's title and says a company proxy or web filter probably blocks Google Drive (try another
network, e.g. the phone hotspot, or ask IT to allow googleapis.com), or Google's own "unusual traffic" page; a JSON error keeps its `error.message`. The sync status in the Projekte panel shows up to 6 lines on an
error. Not a fix for the block itself: the app cannot get past a filter of the company network.

**Drive relay** (Karl: "build the detour"): the same office PC blocks googleapis.com, but the app's own Vercel domain gets through (the sibling Finance app works because Google is called server-side). `driveFetch` in `drive.ts` tries Google directly; a web page instead of JSON/bytes (`looksBlocked`, `driveRelay.ts`) or a `TypeError` (dropped connection, no CORS headers) switches the session to `viaRelay`: every Drive request then goes as a POST to `api/drive-proxy.ts` (`DRIVE_PROXY_ENDPOINT`; headers `X-Drive-Url/-Method/-Headers/-Token`, raw body; the caller must be a signed-in `ALLOWED_EMAILS` user; only `https://www.googleapis.com/drive/v3/` and `/upload/drive/v3/`, no redirects followed; the answer is always 200 with Google's status in `X-Drive-Status`, plus `X-Drive-Location/-Content-Range/-Range`). Vercel limits a request and an answer to 4.5 MB, so in relay mode `download` fetches 3 MB `Range` pieces and `uploadLarge`/big `createFile` use a resumable session with 2 MiB `Content-Range` pieces (308 = send the next). The token call (`api/drive-token`) was always a Vercel call. A `download` first sends a tiny request when the route is unknown; when that gets through but the media itself is blocked (the office filter's page was "streamingmedia.html"), the big request throws `RelaySwitched` instead of being relayed whole and is redone in pieces (also a blocked first upload PUT or a big multipart `createFile`). Relay downloads ask for the size first (an empty file is 0 bytes, no 416), chunked uploads continue from Drive's 308 `Range` (`nextOffset`), a relay 401 is a `DriveAuthError`, a dropped relay connection forgets the route. Mock-tested as the office network in `driveRelayFlow.test.ts`. Slower than direct and counted against the Vercel quota, so it only starts when blocked. Tested with mocks (`tests/drive-proxy.test.ts`, `driveRelay.test.ts`); **never tried on the office network**: the filter may also block the app's domain or the upload.

## Commands, shortcuts and menus (Live 12 style)

`src/ui/commands.ts` is the one table of actions (`COMMANDS`: id, German label, menu group Datei / Bearbeiten / Erstellen / Ansicht / Optionen / Hilfe or null, `keys`, `run`,
`enabled`). The key handler (`useShortcuts` in `App.tsx`), the desktop menu bar (`MenuBar.tsx`, web and wide screens only, `MENU_BAR_H`; hovering another title while one is
open switches, like a Mac menu bar), the phone menu (☰ in the TopBar → panel `menu`) and the shortcut list (panel `shortcuts`, Hilfe → Tastenkürzel or `?`) all read it,
so a shortcut shown is one that works. Pure key matching in `lib/keymap.ts` (tested): letters match the typed character (German Z/Y work), with Alt the physical key (⌥B
types "∫" on a Mac); named keys check Shift only when the spec sets it. Shortcuts are Live's where the browser allows it; Chrome never hands Cmd/Ctrl+T, N, W, Shift+T to a
page, so tracks also have Alt+T / Alt+Shift+T and a new project is Cmd/Ctrl+Alt+N. Own additions (no Live default): Cmd+Shift+K metronome, Cmd+Shift+L loop on/off, Cmd+I marker,
↑/↓ select track, ? shortcut list. Keys typed into inputs are ignored; Space on a focused button is left to the button.

**Context menu** (Karl: "Ctrl+click with the mouse, the shortcuts like Ableton"): a right click, or Ctrl+click on a Mac (the browser turns it into `contextmenu`), on a clip,
a track header or an empty lane in the arrangement opens Live's context menu (`ContextMenu.tsx`, mounted in `Shell`; web only, a finger's long press keeps its own action). It
first selects what was clicked (a clip already in the selection keeps the selection; on a lane or a clip the playhead goes to the click, like Live's insert marker, so Einfügen,
MIDI-Clip einfügen and Clip teilen act there), then lists commands of `COMMANDS` with their shortcuts (`MenuItem` of the menu bar). Which commands: pure `contextItems` in `lib/contextMenu.ts`
(tested; clip: Ausschneiden … Loop auf Auswahl, MIDI clips Quantisieren + Piano Roll, audio clips Slicen; track: umbenennen, duplizieren, löschen, gruppieren, einfrieren …;
lane: Einfügen, Marker, Spuren einfügen), `menuPosition` keeps it on screen. Targets are marked with `ctxProps(kind, id)` (`ctxProps.ts`: RN-web `dataSet` → `data-ctx` /
`data-ctxid`), one capture listener finds them with `elementsFromPoint` (so a right click on the open menu's backdrop opens the menu for what is below). New commands for it:
`cut` (Cmd/Ctrl+X, `cutSelectedClips`), `deleteTrack`, `clipProps`, `pianoRoll`. Checked in Chromium with right clicks (Ctrl+click on a Mac not tried: no Mac in the sandbox).

**Files dropped from the desktop** (Karl: "loading MIDI onto a track says unable to load audio data, and I want to drag samples in too"): `FileDrop.tsx` (web, mounted in `Shell`) takes files dragged onto the page. A `.mid`
(browsers call it `audio/midi`, so audio detection must exclude it: that was the "Unable to decode audio data") becomes a MIDI clip via `dropMidiData` (actions.ts) on the MIDI track it was dropped on, else the
selected MIDI track, else a new MIDI track, at the drop bar on a lane; audio files join the library (`importDroppedFiles`, folder "Uploads", tempo detection) and `placeSample` puts them on the track under the drop
(`data-ctx` marks of the context menu) or the track they belong on. The library's "Vom Gerät hochladen" says so when a .mid is picked there. Checked in Chromium with synthetic `DragEvent`s (a real OS drag not tried).

## Hidden features (issues #139 / #140, "hide only")

`src/lib/features.ts` `FEATURES` switches features off without deleting code or data. `session: false` (#140, Karl: "I don't use the session view"):
no Session button in the BottomBar, no Session tab in the phone pill or the iPhone system tab bar (`TABS` in nativeTabs.ts, the route stays as a
hidden trigger), the `view` command (Tab) is disabled and out of the menus / shortcut list (so the Deskimon remote note does nothing). `SessionView`,
the engine's session mode and `Track` slots stay; projects keep their slots. Set the flag to true to bring it back.

## Settings panel (Einstellungen, issue #142)

Karl: "the account can be better visible, maybe a settings tab". Panel `settings` (`SettingsPanel.tsx`): **Konto & Google Drive** first (signed-in e-mail big, Abmelden, `DriveSync`: status,
"Jetzt synchronisieren"; signed out: "Mit Google anmelden"), then Anzeige (the `UI_SCALES` chips) and links to the ElevenLabs, MIDI, Aufnahme and Ableton-Plugins panels. Opened by the round
account button with the e-mail's initial at the right end of the desktop TopBar (`AccountButton`), Optionen → "Einstellungen …" (also in the phone ☰ menu) and the Projekte panel's
"Konto & Google-Drive-Sync" row (the account section used to live there). No shortcut: Chrome keeps Cmd+, for itself.

## Plugin skin (mixer and device cards)

`src/ui/skin.tsx`: `PluginFrame` (vertical gradient panel with a lit top edge, `SKIN` colours), `Lcd` (green-on-black read-out), `LedMeter` (segmented ladder -48..+3 dB, yellow
from -6, red above 0, peak hold 1.2 s; pure `ledSegments`, tested), `FaderScale` (dB marks for a linear-gain fader). `Fader` has `cap` (a console fader cap); `Knob` has `width`
for narrow cells. **Mixer** (`MixerPanel`): one console strip per track (name LCD, Hall/Delay send knobs = `fx.reverb`/`fx.delay`, Pan knob, cap fader + scale + LED meter, dB LCD,
M/S hardware buttons, FX button, number) and the master strip at the right end (clip LED, master fader, Master-FX, metronome). On a wide screen the mixer is a detail panel
(docked at the bottom, 62 % high). **Device cards** use `PluginFrame`, accent titles and an LCD preset name; with more than 760 px they line up left to right after the
source card (Live's device chain), otherwise they stack.

## Phone layout (iPhone, 430 pt and below)

Karl works on a wide iPhone (Pro Max, 430 pt). Checked with Playwright `devices['iPhone 14 Pro Max']`:
- **BottomBar** (Karl: "the tool buttons at the bottom are too small"): two rows of captioned buttons (icon + German word, 50 pt high): on top the tools of the moment
  (Auswahl / Automation / Zeichnen, then the clip tools Stumm / Teilen / Kopie / Löschen / Clip … or the track tools), 62 pt wide in a horizontal `ScrollView` with an SVG
  fade on its right edge; below the fixed row Mixer / Arrange / Session / Zurück / Vor / Zoom − / Zoom + sharing the width. The tool row is hidden in Session view.
  **Desktop** (Karl: "not so small, more like Ableton"): Live's look, square buttons (34 px, 19 px icons) in framed segments, the lit one filled in lime, labels on
  Mixer / Arrangement / Session from 1000 px, and a **status line** (Live's info view): the button under the mouse with its shortcut (from `COMMANDS`), else the selection
  ("Track › Clip · Takt 1 – 5", "Spur: …") or the hint that a right click opens the commands.
- **FABs** (`PromptBar` closed, `small`; it sits inside `BarInsetContext` and is lifted by the floating bar's height, else the frosted tab bar covered both buttons and the open Vocals card covered the tool row): a round ✦ button (Arrangement) and a compact "✦ Vocals" pill (44 pt high) instead of two wide pills; the session grid has 76 px bottom padding.
- **AI Vocals sheet**: essentials always visible (prompt, text, length, Nur Vocals, preset); the rest is behind three tabs "Text-Ideen" / "Stil & Sprache" (count of active picks) /
  the voice name, one open at a time (`section`); the body scrolls inside 66 % of the screen height.
- **Library**: the sidebar starts at 460 px panel width (`SIDEBAR_FROM`), so phones get the tab row and the full list width.
- **Track headers**: 132 px wide on a phone (`layout(small).headerW`), M/S/FX/A get `ROW_SLOP` (10 pt above and below, ~44 pt touch height).
- **Mixer button toggles** (a second tap closes, lit while open). On a phone the full-size mixer docks above the transport bar (`PHONE_MIXER` = 62 % of the height in
  `placementFor`, tested) instead of covering it, so the button stays reachable; the ✦ buttons hide while any panel is open on a phone.
- **Track sheet** (`TrackPanel`): name + colour, then big **tiles** for the main views (MIDI: ＋ MIDI-Clip at the playhead, Sound, Geräte, Automation, Arp · Seq,
  .mid laden; audio: Geräte, Automation) with a one-line state each, then Instrument chips, Effekte, and the rarer Position / Gruppe / Spurtyp / Einfrieren / Löschen.
  It used to start with name, position and freeze texts, and the clip/sound buttons were below the fold. "+ Audio" / "+ MIDI" select the new track (`addTrackAndSelect`).
- **Piano roll**: a "🎲 <style>" button in the top toolbar rolls the chosen generator style without scrolling below the grid.

## Panel sizes (Sheet)

The panels are no longer in a `Modal` but in an overlay inside `Shell` (`App.tsx`), so they can dock. `state.sheetSize` (`full` | `half` | `bar`, kept while the app runs, shared by all panels):
**full** = the side panel / whole screen on a phone with a dimmed backdrop (tap = close); **half** = docked above the transport bar (`bottom` = the measured height of `BottomBar`), `main` gets a
`marginBottom` of the sheet's height so the arrangement shrinks instead of being covered and stays scrollable and tappable; **bar** = only the title row. `Sheet.tsx` has the buttons
"Fenster verkleinern" / "Fenster vergrößern"; in bar mode the title reopens it and the body is `display: none` (stays mounted, so an open Drive folder or a plan survives). Sizes in
pure `sheetLayout.ts` (tested): half = 42 % of the screen height (240..440 px), width 560 max, on the right on wide screens. The Android back button closes the panel (`BackHandler`).
**Flexible height**: the arrows step full → 67 % → half → title bar (`stepSheet`), and a docked sheet has a **grip** on its top edge (`Shell`, `useDrag`) to drag it to any height: `state.sheetScale` (1 = full size; below 1 a full-size panel docks at that fraction of its full height, `fullHeight`: the window, or the detail view's share on a wide screen; `clampScale` snaps > 0.96 to 1, min 0.25). Checked in Chromium (phone viewport): 67 % step, drag down shrinks it. **Live layout on wide screens** (web, above the 720 px breakpoint, `menuBar` in `Shell`): the Library is not a panel but Live's **browser column** on the left (`state.browserOpen`,
`browserWidth` (drag its right edge, `state.browserW`, kv `browserW`), toggled by `toggleBrowser` = ⌥⌘B / the TopBar "Library" pill (issue #141: at the left, right after the logo, above the column it opens; lit while open); a `panel: 'library'` from anywhere is redirected to it). It renders `LibraryPanel` inside
`SheetPlace` (`Sheet.tsx` context: no size arrows, its ✕ closes the column). The **detail panels** (`DETAIL_PANELS`: clip, piano, devices, instrument, automation, mixer) dock at
the bottom across the width right of the browser (`placementFor`: full = 46 %, half = 32 % of the height, bar), so the arrangement stays above them; the other panels
(mixer, export, projects, track …) keep the right side sheet. Phones are unchanged.
Pitfall: with react-native-web a style `{ top: undefined }` does not override an earlier `top: 0` (that put the docked sheet at the top): build separate style objects.

## Drive import (file picker, not a whole-Drive browser)

`DriveImport` (Library → Google Drive, button „Dateien wählen“) no longer lists the user's Drive. `drive.file` cannot. On iPhone `expo-document-picker` opens the Files app, which includes the Drive app. On the web, `importFromDriveOrDevice` (`lib/drivePick.ts`) opens the Google Picker when `EXPO_PUBLIC_GOOGLE_PICKER_KEY` is set and Drive is connected. The Picker calls `setAppId` with the Cloud project number (`googleProjectNumber`: the digits before the first `-` of `GOOGLE_CLIENT_ID`, returned by `api/drive-token` as `appId`, or `EXPO_PUBLIC_GOOGLE_APP_ID`). Without that number `drive.file` does not grant the picked files, so the file picker is used instead and those files land in the library folder „Uploads“. When the Picker does open, the chosen files go through `importDriveItems` (`drive:<id>`). A `.mid` becomes a MIDI clip and is saved under LOOPVX/MIDI. Whole-folder import, „Computer“, „Mit mir geteilt“ and search across Drive are gone. `lib/driveAudio.ts` (`previewDriveFile` / `insertDriveFile`) still auditions and inserts a file the app can already read; nothing in the UI browses to it. `startPreview` + `planPreview` are unchanged for library audition.

## Library audition (tempo and level)

A tap on a sample row (with the browser's 🎧 preview switch on) or the preview strip runs `auditionSample` (actions.ts): a sample without a tempo (not a vocal, longer than 1.2 s) is measured first (`detectSampleTempo`, same confidence
gate as the import) and a confident result is **stored on the sample** (toast "Tempo erkannt"), then `engine.preview` plays it warped to the project tempo and, while the
song runs, from the next bar (`planPreview`). Detected tempos go through `snapTempo` (tempo.ts, tested): within 0.35 BPM of a whole number, or within 1 % when the
sample is then whole bars, they become whole BPM (149.82 → 150), otherwise a loop drifts against the song; the Drive preview uses it too. `PreviewLevel` (Library and
Drive browser): a knob for the audition level (`previewDb`, -24..+6 dB, kv `previewDb`, a per-device preference; `engine.setPreviewDb` changes the playing preview)
and "Wie Spur: <track>", which sets it to the fader level of the track the sample would land on (`trackForSample`), plus the now-playing line (tempo → project tempo).

## Browser (Library) = Ableton Live 12's browser

`LibraryPanel` is a browser, phone sheet and desktop column alike (Karl: "design and workflow, plugins and library like Ableton 12"): search field on top (Cmd/Ctrl+F
focuses it, `focusBrowserSearch`), a sidebar of **Kategorien** (Samples, Sounds, Drums, Audio-Effekte, MIDI-Effekte) and **Orte** (Google Drive, Splice, Aufnahmen = record +
upload, Stems = stem separation + the split tunes) when the panel is ≥ 390 px wide, else a row of tabs (`BROWSER_CATS`, `state.browserCat`, `openBrowserAt(cat)` in commands.ts);
the content list; and the **preview strip** at the bottom (`browser/PreviewStrip.tsx`: waveform of the selected sample, 🎧 = audition on tap, level knob, "＋ <where it goes>").
Model and search in pure `lib/browser.ts` (tested): `searchWords`/`matchesAll` (every word somewhere, any order), `sampleMatches` (name, folder, category, key, tempo, loop/one-shot),
`soundGroups` (instrument presets, Drums apart), `fxGroups` (devices by group with their presets, the user's own first; a preset name match lists only that preset), `midiFxGroups`,
`midiTarget`/`fxTarget`, `stepSelection`, `shortKey` ("F minor" → "Fm"). Rows (`browser/Row.tsx`, ids `s:` sample, `f:` folder, `p:` sound, `d:<type>[:<preset>]` effect, `a:`/`q:` arp/seq):
tap = select (+ audition), double tap / Enter / ＋ = load, drag = carry. Loading (`lib/browserActions.ts`): a sample goes on its track at the playhead (phone: the sheet closes, the desktop
column stays), a sound onto the selected MIDI track or a new MIDI track named after it (`loadSound`), an effect to the end of the selected track's chain (`addDeviceFrom`, optional preset and
index), a MIDI effect onto the MIDI track (`applyMidiFx`). **Keys** (web, `browser/keys.ts`): after a pointer down inside the browser, ↑/↓ move (and audition), → opens a folder / a device's
presets, ← goes back, Enter loads; taken in the **capture phase**, because RN-web gives a clicked row focus (even with `focusable={false}`, that is only tabIndex -1) and Enter would press it.
Each list hands its rows to the keys with `useNav` (`browser/nav.ts`). The sample list (`browser/SampleList.tsx`) keeps the tag chips (category, project tempo, key), a column header that sorts
(Name / Neu / BPM / Tonart), folders (compact `FolderBar`: crumbs, "Auswählen", ⋯ = new folder, Pfade kürzen, Duplikate, Fehlende laden). Checked in Chromium (desktop and iPhone 13
viewport with touch): upload, arrows + Enter insert, search "hats 150", sound + effect onto new/selected tracks.

**Drag and drop** (`dnd.tsx`): the payload is a sample, a `sound` (preset) or a `device` (type + preset); `useDropTarget(id, { sample, librarySample, sound, device })` takes only the kinds it has
handlers for (others do not light up). `librarySample` = a sample from the browser only (an audio track header places it at the playhead); a clip dragged in the arrangement carries
`fromClip`, so dragging a clip over an audio header still moves the clip. Targets: track headers (audio: sample; MIDI: sample → sampler, sound; all: effect), the "+ Audio / + MIDI" row
(sample or sound → a new track), the device chain's end ("Effekte hierher ziehen") and each device card (insert in front of it), the instrument card / source slot / Sound window (sound,
sample).

## Device view (Live 12 style)

Docked device chain on wide screens (`DevicePanel` chain mode): all cards **one height** (`alignItems: 'stretch'`), title bar = grip ⋮⋮ (drag left/right to reorder: `reorderTarget`
on the card widths, the target slot gets a lime edge, `moveDevice` on release, one undo step), power LED, name, ✕; a **folded** device is a 34 px strip with its name on its side
(`FOLD_W`, also the folded Arp/Seq cards via `CardFrame`); knobs wrap in one block (the EQ's section rows only in the stacked phone card); the chain ends in the drop zone, whose "+" (and
"+ Gerät") opens the browser on Audio-Effekte (web), else the device list. **User presets** (Live's save button): 💾 on a card names and stores the device's settings
(`lib/userPresets.ts`, tested: same name of the same device replaces, `userPresetOf`, `cleanUserPresets`; kv `devicePresets`, `state.devicePresets`); they lead the card's ◀ ▶ / list (★, ✕
deletes) and the browser's Audio-Effekte ("Eigenes Preset", "Löschen" on the selected row). Per device, not synced to Drive. Rotated strip labels: RN-web's `numberOfLines` caps a Text at
its parent's width, so they use a nowrap web style instead.

## Duplicates

`lib/duplicates.ts` (pure, tested): a duplicate is the same file name (no case) **and** byte size for the Drive import (no size = never a duplicate). The Library button is looser (`sameSample`: same name and a size missing, equal, or the same folder/length; older entries may lack a size). The Drive import skips them
(`splitDuplicates` in `summarizeImport`/`importDriveItems`: against the library under another Drive id, and repeats inside one scan, e.g. "Version 34 - Hard Kick Pack"
vs "Version 34 - Mini Hard Techno Kick Pack"); the plan card says "n Duplikat(e) ... übersprungen". Library → folder bar "Duplikate" (`libraryDuplicates`): keeps the copy a
project uses (else the oldest) and removes only copies that no stored project/slot/sample instrument plays (`usedSampleIds`), after a confirm; Drive originals are never touched.

## Stem separation

**Free in the browser** (Karl: "Dachte es ist gratis ??", chose "Im Browser (gratis)"): Library → Stems has the chips **Im Browser (gratis)** / **Server** (`state.stemMode`, kv `stemMode`; `stemModeFor` in `lib/stemTexts.ts`, tested: the browser by default on a computer, always the server on a phone/iPad or without Worker/WebAssembly (`localEnv`, ~3 GB peak memory)). The browser path (`separateTuneLocally` in stems.ts, `stemsBrowser.web.ts`, native stub `stemsBrowser.ts`) decodes the tune (max `MAX_LOCAL_MINUTES` = 8; longer = `TooLongForBrowser`, and `runSeparation` offers "Auf dem Server trennen" with the same file), cuts it into 60 s pieces with 4 s overlap (`separateChannels`, pure `stemChunks.ts`: `chunkPlan`, `stitchInto` linear crossfade, tested) and runs **one fresh worker per piece** (terminated after it, so the ~3 GB model peak does not grow with the tune; the tune + 4 stereo stems stay in the page, ~0.9 GB at 8 min), each a module Web Worker `public/stems/worker.js` (`src/audio/stems/worker-entry.js`, bundled by `scripts/build-stems.js` with esbuild from `copy-web-assets.js`, so on npm install and the Vercel build; `/public/stems/` is git-ignored, with the onnxruntime-web `.wasm` + `.mjs` files it loads from `wasmPaths`; `buildOrFail` checks every file exists and **stops the build on Vercel / in CI** when the worker cannot be built, locally only a warning) that runs **SCNet** (`@audio/neural-separate`, MIT code and weights; `@audio/neural-runtime` 0.2.1 / `@audio/neural-separate` 0.7.1 pinned exactly (0.x, one published version each); `scnet` int8 = 13 MB, fetched once from Hugging Face at a pinned revision with its SHA-256 and kept in the Cache API `audio-neural`; Meta's HTDemucs weights are research-only, so not used) on WebGPU when there is one, else WASM single-threaded (no COOP/COEP headers: they would break Supabase/Drive). 4 stems (`BROWSER_STEMS`): Drums, Bass, Synth + FX, Vocal (no Keys / Gitarre), each written as a 16-bit WAV "<tune> - <Stem>.wav" to LOOPVX/Stems Export/<tune> in Drive (`uploadLarge`) and stored in the library under its Drive id (same names as the server's stems, so reference reading, rebuild and drum split work). Progress lines `localStepLine`, "Abbrechen" terminates the worker. "＋ Referenz-Tune" (refRun.ts) and the TrackBuilder confirm follow the same choice. Checked in Chromium: the worker with the local HTDemucs ONNX of the npm `demucs` package (SCNet's host is not reachable from the sandbox) on a synthetic 16 s mix: 3 chunks, kick/hats in Drums, the saw bass in Bass, 57 s on the sandbox CPU (WASM). **Never run with the real SCNet download, never timed on Karl's PC, the whole UI flow not clicked through** (unit tests with a fake Worker).

**Engine** (Karl: "free GitHub model instead of ElevenLabs?", chose stems only): with `REPLICATE_API_TOKEN` in Vercel, `api/stems.ts` separates with **Demucs** (`htdemucs_6s`, MIT, six stems like ElevenLabs) on Replicate (`api/_lib/replicate.ts`: `uploadFile` → `POST /v1/files`, `runPrediction` = the model's latest version (`GET /v1/models/<ref>`, or a pinned `owner/name:version`), `Prefer: wait=60`, then polling until done, 240 s deadline, cancel on timeout; `outputFiles` reads `{drums: url, …}` or a URL list). Env: `REPLICATE_DEMUCS_MODEL` (default **pinned** `DEMUCS_DEFAULT` = `ryan5453/demucs:b26a4313…`, a version whose model list has htdemucs_6s, taken from Replicate's public version page and never run; so no `GET /models` and no unreviewed upstream change), `REPLICATE_DEMUCS_INPUT` (JSON merged into `{ audio, model: 'htdemucs_6s', output_format: 'mp3' }`; use it when the model's input names differ). Demucs runs on the server's Replicate account, so only `ALLOWED_EMAILS` users get it; a signed-in user **not** on the list who brings an own ElevenLabs key separates with ElevenLabs on that key (`engineFor` in api/stems.ts with `identify` from `_lib/auth.ts`; `authorize` is a wrapper of it), no 403. `GET api/stems` answers per caller when signed in, and `stemEngine()` sends the session + own key, so the confirm names the right cost. Without the token the ElevenLabs path below runs as before. `GET api/stems` answers `{ engine }`; the confirms word the cost by it (`lib/stemTexts.ts`: `stemEngine`, `costText`, `STEP_TEXT`). Voices and sung vocals stay on ElevenLabs. **Never run against the real Replicate** (replicate.com was not reachable from the sandbox; model name and input fields are from memory, mocks only).


Library → section **"Stems trennen"** at the top (button "Tune hochladen und trennen") or Datei / ☰ → "Tune in Stems trennen …": `startStemSeparation` (picks the tune first, inside the tap, then confirms the ElevenLabs credits; progress in `state.stemStatus`, afterwards `state.libraryJump` opens the stems' folder in the Library), `separateTune` (`lib/stems.ts`): the tune is uploaded (`uploadLarge`, resumable,
no 5 MB limit) to Drive **LOOPVX/Stems Export/<tune>/**, then `api/stems.ts` reads it there with the caller's Drive token (`driveAccessToken`, drive.file scope), sends it
to ElevenLabs `POST /v1/music/stem-separation` (`stem_variation_id` `six_stems_v1`, env `ELEVENLABS_STEM_VARIATION`; the answer is a ZIP), and writes each stem as
"<tune> - <Stem>.mp3" next to the tune (`api/_lib/drive.ts`, resumable). Reason for the Drive round trip: a Vercel function's request and answer stop at 4.5 MB, a tune and
its stems are far bigger. The app then downloads the stems into the library folder **"Stems Export/<tune>"** (`stemNames.ts`, tested: ids `drive:<fileId>`, category Drums/Bass →
kick, Synth + FX/Keys/Gitarre → synth, Vocal → vocal), all with the tune's tempo/key (from the name, else measured on the drums and copied to every stem). Stems: Drums, Bass,
Synth + FX (ElevenLabs "other"), Keys, Gitarre, Vocal: **there is no separate FX stem** in the six-stem model. `maxDuration` 300 s in `vercel.json`. Tested with mocks only
(no ElevenLabs/Drive in the sandbox); never run against the real APIs.

**Tunes from the Library** (Karl, iPhone screenshot: the file chooser showed his Drive tunes in "NEW MUSIC SOUNDEO" greyed out, nothing could be picked): the Stems place has "Tune aus der Library ▾" (`StemsPlace` in LibraryPanel, list from pure `tunesToSplit` in `lib/stemTunes.ts`, tested: type Tunes or longer than 75 s, never stems, the browser's search filters, 8 shown); a tap runs `separateLibraryTune` (stems.ts): a Drive tune (`driveId`) is **copied inside Drive** into LOOPVX/Stems Export/<tune> (`copyFile`, nothing through the phone; download + upload if Drive refuses the copy), any other is read from the device (fetched from Drive first when only its metadata is here). "Vom Gerät hochladen" keeps the file chooser, now with audio types (`pickFile(type)`) instead of `*/*`, which iOS may have read as "nothing fits". Not tried on an iPhone.

## Voice cloning (AI Vocals)

PromptBar → row "Stimme": "AI-Stimme" or one of the cloned voices, "＋ Stimme klonen". Cloning takes a library sample (any library sample (own recording, uploaded iPhone voice memo or mp3, whatever its category; `voiceSources`, newest first with a name search; never the generated "AI Vocals")), the clone panel also has a **record button** (`RecordButton` with `onSaved`/`hidePlace`: the take is stored in "Aufnahmen" and selected as the source at once), the user names it and **must tick the consent chip** (own voice or the person's permission; the function refuses without `consent=1`). `cloneVoice` (`lib/voices.ts`) decodes it, `voiceClip` (`voiceClip.ts`, tested) mixes to mono ~22 kHz and cuts at 80 s (one Vercel request is limited to 4.5 MB), posts multipart to `api/voice.ts` (ElevenLabs Instant Voice Cloning `POST /v1/voices/add`, `remove_background_noise`), and only `{id, name}` is kept on the device (kv `voices`); delete = `{action:'delete'}` → `DELETE /v1/voices/{id}`. Using a voice (Karl: "it should not sing, only speak like me"): `generateVocal({ voiceId, ... })` → `api/vocals.ts` with `speak: true` calls **Text-to-Speech** (`POST /v1/text-to-speech/{voiceId}`, model `eleven_multilingual_v2` or env `ELEVENLABS_TTS_MODEL`; `language_code` only for turbo/flash models) with the lyrics (else the prompt) as text and `voice_settings` from `speechSettings`: knobs Tempo (speed 0.7-1.2), Ausdruck (style) and Ruhe (stability); a cloned voice does **not sing**, and the clip keeps the speech's natural length (whole bars, no warp, no bpm/key on the sample). The server answers with `X-Voice-Id`, the app refuses a result without it. The "Schnellwahl" chips (PromptBar): Männlich/Weiblich, Rap/Sprechen/Gesang, Deutsch/Spanisch/Englisch; without a cloned voice they go into the **music prompt** (`traitsText` in api/vocals.ts), with a voice only Rap/Sprechen (they set the knobs: rap 1.1x/60 %/35 %, speaking 1x/30 %/50 %) and the language (text language decides for the multilingual model). **Similarity** (Karl: "the cloned voice sounds different from the original, always the same different"): `similarity_boost` is the knob **Ähnlichkeit** (default 0.9, `speechSettings`), **Ausdruck** (`style`) now defaults to 0 for plain speech (style exaggeration moves the voice away from the original; rap still 0.6), and cloning only sends `remove_background_noise` when the chip "Hintergrundrauschen entfernen" is on (`denoise`, default off: it can change a clean recording's timbre). A voice cloned earlier keeps its old noise setting: clone it again. Instant Voice Cloning stays an approximation; a closer match needs ElevenLabs Professional Voice Cloning (long clean recording, not available through `/v1/voices/add`). **Pronunciation** (Karl: "Bassline is not spoken correctly, the rest is fine, even with Englisch"): the multilingual model has no language switch (`language_code` only exists for turbo/flash) and a clone of a German speaker read "bass" the German way; `speakableText` (api/vocals.ts, tested) respells the English word for the voice only (with the Englisch chip: bass → base, "Bassline" → "Baseline", sub bass, basslines; "embassy" untouched), the text field keeps what he typed. Add more loan words there when another one is read wrong. **ElevenLabs' own voices** (Karl: use the ready-made ElevenLabs voices, not only clones): the chip "ElevenLabs-Stimmen" in the voice row asks `api/voice.ts` `{action:'list'}` (`GET /v1/voices`, `stockVoicesOf` keeps id, name, category and a short "gender · accent · use case" line) and shows the voices not yet in the row (`stockChoices`, ready-made first); a tap keeps the voice in the device's voice list as `Voice.kind = 'stock'` (`addStockVoice`, kv `voices`) and selects it, so it speaks through the same TTS path, presets and remembered choice as a clone. "Stimme entfernen" on such a voice only forgets it here: `removeVoice` never calls `DELETE /v1/voices` for `kind: 'stock'`. Mocks only (the real list is unverified; which voices a free plan may use through the API is ElevenLabs' rule). **Fixed take and text limit** (Karl: a 2 minute speaking tune in one voice): a spoken request takes at most `MAX_SPEAK_CHARS` = 2500 characters (api/vocals.ts, mirrored in `src/lib/vocals.ts`); a longer text is refused with a 400 and the PromptBar warns from 80 % of the limit (red above it), it is never cut silently. The chip "Take fixieren" (PromptBar, with a voice) sends a `seed` (`speechSeed`, integer 0..2^32-1) to ElevenLabs TTS, so the same text and knobs give the same read (best effort on ElevenLabs' side); "Neuer Take" rolls a new one. Not stored in presets. Mocks only. The chosen voice is remembered (kv `voiceId`). The older Voice Changer path (`voiceId` without `speak`: separated vocal → `POST /v1/speech-to-speech/{voiceId}`) is still in the server but the app no longer uses it. **Unverified**: how natural the clone sounds, and which plan is needed for cloning/TTS (only checked against mocks; the ElevenLabs docs were not reachable from the sandbox).

**Ruhe 200 / 300 %** (Karl: "I meant the Ruhe in between, not so artificially slowed down"; then asked for "a calmer voice + a little pause"): the Ruhe knob goes 0..300 % (`MAX_CALM`, `calmSplit` in `lib/vocalCalm.ts`, tested). Up to 100 % it is ElevenLabs' stability, as always. Above, stability stays 1 and two gentle things are added: the voice speaks a bit slower (`slow` = 1 - 0.12 per 100 % above, 200 % = 0.88x, 300 % = 0.76x (Karl: "300 % makes no difference to 200 %", so the steps were made bigger), multiplied into the Tempo knob; this is the TTS speed, not a stretched take) and the server leaves a pause after every line (`pauseSeconds`: 2 beats per 100 % above at the project tempo, 200 % = 2, 300 % = 4 beats). `withPauses` (api/vocals.ts, tested) puts an ElevenLabs `<break time="Xs" />` after every line, or after every sentence when the text has no line breaks (twice as long after a blank line, max 3 s per tag, stops adding tags before the 10000 character limit). The earlier time-stretched take (`warp: 'stretch'`) sounded artificial and was removed. The clip sheet's "Strecken auf" 24/32 bars and the 1/4..4x stretch mode stay. Not heard (mocks/unit tests only; ElevenLabs warns that many break tags can make a take unstable).

**Vocal level** (Karl: "why are new vocals quieter than the old ones"): ElevenLabs answers differ a lot in level (speech settings, the music model), so `generateVocal` measures the new vocal (`lib/loudness.ts`, tested: RMS of the active part above a -40 dB gate, peak) and sets the **clip gain** (`Clip.gainDb`) so the speech sits at -18 dBFS RMS with the peak at most -1 dBFS (range -12..+6 dB, steps of 0.5; 0 when already close or silent). Vocals placed before this keep their level: raise them with the clip gain slider (Clip panel, Lautstärke & Fades).

**Vocal-Chops and Techno-Vocal-FX** (issue #137, Karl: "great vocals for my techno tracks", no details given; two improvements that cost no ElevenLabs credits): clip sheet of an audio clip → section "Vocal-Chops" ½ Takt / 1 Takt / 2 Takte = `chopClip` (`lib/vocalChops.ts`, tested): the clip is replaced by repeats of its first `n` bars every `2n` bars over its own span (same offset, gain, pitch, a 1/64-bar fade out against clicks, the last chop cut at the clip end), one undo step, the chops end up selected. "✦ Techno-Vocal-FX" (TrackPanel → Effekte on audio tracks, and in the AI Vocals header next to "Spur: …" for the target track) = `withVocalChain` (`lib/vocalFx.ts`, tested): `VOCAL_CHAIN` (EQ low cut 160 Hz + presence, Kompressor vocal-leveler, soft Saturator, Echo 1/8 punktiert ping-pong 18 %, Plate 18 %) as `preset` devices in front of the user's own ones (`withPresetDevices`), a second tap removes them; `hasVocalChain` lights the chip. Not heard.

**Sample picker** (Karl: "Zeig mir meine Ordner der Library"): the clone panel and "Text aus Vocals" choose their source with `SamplePicker.tsx` instead of a flat newest-12 chip list: it browses the Library like its folder view: breadcrumb (Hauptebene › Pack › …), the sub-folders as rows with counts, then the samples directly in that folder with full names; a name search looks through all folders (`samplesInFolder` in `voiceClip.ts`, tested; the "AI Vocals" folder is shown too, so generated vocals can be transcribed or used as a clone source). `voiceSources` stays for tests/other use.

**Vocal presets** (PromptBar row "Presets"): "＋ Speichern" stores the current style prompt, text, length, "Nur Vocals", the quick-pick chips, the three voice knobs and the chosen cloned voice under a name (kv `vocalPresets`, pure helpers `upsertPreset`/`removePreset`/`presetVoice` in `lib/vocalPresets.ts`, tested); same name (any case) replaces, tapping a chip loads everything, "Preset löschen" removes the selected one. A preset's voice only counts while that cloned voice still exists. Ten built-in **Vorlagen** (`FACTORY_PRESETS`: Alexa, Roxanne, Luna, Nova, Raven, Valentina, Kira, Nina, Electra, Zara, Karl's list of techno / neo rave vocal styles, each with its style prompt and knob values, female, "no singing") load the same way and cannot be deleted.

**AI Songtext is its own tool** (Karl, 2026-11-27: "LOOPVX and the Bridge miss an AI Songtext tool, at the moment it is inside AI Vocals; split it, better for the overview"): panel `songtext` (`SongtextPanel.tsx`; FAB "✎ AI Songtext" next to AI Arranger / AI Vocals, Erstellen → "AI Songtext …", the chip "✎ AI Songtext" under the AI Vocals text field). One working text + title ("Dein Songtext", kept in a module memo while the panel is closed), Text-Ideen (theme, Sprache, Genre, Stimme/Art, 4/8/16 Zeilen, "Stil nur Stimme" = `vocalsOnly`; Übernehmen = replace, Anhängen = next part after a blank line, `appendText` in `lib/songtext.ts`, tested), "Text holen" (Text aus Vocals = transcription, Lyrics laden = file / Drive LOOPVX/Songtexte, both into the working text), "Gespeicherte Songtexte" (Öffnen, Inspiration, Löschen; same kv `songTexts` / `inspoIds`). "In AI Vocals" sets `state.vocalDraft` (lyrics, the used idea's style prompt, language, genre) and opens the PromptBar, which takes it into its fields (style prompt only without a cloned voice). The PromptBar no longer has the Text-Ideen tab (tabs: Stil & Sprache, AI-Stimme). `api/lyrics.ts` cut 16-line ideas to 8 lines (`parseIdeas(…, clamp(lines, 2, 8))`): now 16 (tested). Bridge page **Songtext** (second page): theme, Sprache, Genre (live.menu), Zeilen, "Ideen" / "Mehr Ideen" (net.js `ideas`/`moreideas` → `api/lyrics` with the plugin key, `avoid` = titles shown), umenu of ideas + their lines, "Übernehmen" / "Anhängen" put the lines (" / " between lines) and the style prompt onto the Vocals page (`lyricsset`/`promptset`, conf.lyrics/prompt). Checked in Chromium (desktop + iPhone 14 Pro Max) with a mocked api/lyrics; Bridge only in jest.

**Text verbessern** (issue #122, Karl: a button that improves his own text, e.g. "Wenn wir Nachts durch die Straße ziehen / … Bauch von Wien"): `api/lyrics.ts` has an improve mode (no new
function): a body with `improve` uses the system prompt `IMPROVE` (keep meaning, language, line count and blank-line parts; end rhymes first, even syllables per block, stronger images, three versions:
close / tighter / bolder, each with a German `note` of what changed) and `buildImproveText` (language, genre, delivery, the training texts, `learned`); `parseVersions` (tested in `tests/lyricsImprove.test.ts`)
keeps versions with 2+ lines, blank lines as "", drops one equal to the original, sorts by `rhymeScore` and adds `rhyme`. App: `improveLyrics` / `versionText` (lib/lyrics.ts); AI Songtext "✦ Text verbessern"
under the working text shows the versions as cards (Übernehmen / Weg, "Original" brings the text from before back; loading another text clears them); the AI Vocals lyrics field has the chip "✦ Text verbessern"
(the best version goes straight into the field, "Original" undoes). Checked in Chromium (desktop + iPhone 14 Pro Max) with a mocked api/lyrics; not run against the real Gemini.

**End rhymes and training** (Karl, 2026-11-29: "the best lyrics rhyme at the end of the line, 4 lines … can I train my AI lyrics?", with hard-techno examples in AAAB and AABB):
`api/lyrics.ts`'s system prompt now makes end rhymes the first rule (blocks of 4: AABB / AAAA / AAAB with the 4th line as a deliberate break; a real rhyme on the last stressed
vowel, German examples of rhyme words; one block keeps one line length, 3-7 or 8-14 words) with an own German example idea (BLITZLICHT). `api/_lib/rhyme.ts` (pure, tested in
`tests/rhyme.test.ts`): `rhymeKey` (spelling → rough sound: ck/kk, tz, ß, double consonants, ei/ai, eu/äu, English ee/ea, final devoicing; key = last vowel group + rest, a German
schwa ending "-en/-er/-ern/-e" takes the vowel before it: schallern / ballern = "alern"), `rhymeOf` (1 / 0.5 same vowel / 0), `rhymeScheme`, `rhymeScore` (share of line ends
rhyming within their block of 4). The server asks Gemini for half as many ideas again and `bestRhymed` keeps the `count` best (score ≥ `MIN_RHYME` 0.5, filled up with the best
of the rest when too few rhyme); each idea carries `rhyme` ("AABB"), shown on the idea card ("· Reim AABB"). **Training** = the inspiration switch, made explicit: AI Songtext →
section "Dein Stil trainieren": name + paste field → "Als Beispiel speichern" stores a song text with inspiration on (`saveTraining`); up to `MAX_TRAINING` = 6 (the newest,
`inspirationOf`; server `MAX_INSPIRATION`) go along, each with its measured rhyme scheme, and the request says to write new lyrics with the same kind of end rhymes, never copying lines.
**Training lives in the app, works in the Bridge too** (Karl: "better, so users use my app and not only the plugin"): `song_texts.training` (column added 2026-11-29, `supabase/plugin.sql`;
`plugin_songtexts` returns it) = the app's inspiration switch, written by `syncSongTexts(list, removed, trainingIds)` (`songTextRows`, tested); the Bridge's `askIdeas` sends the
trained texts (`trainingTexts`, newest 6) as `inspiration`, shows "<title> · Reim AABB" in the idea menu and after the ideas a tip to train in the app; the window's Songtext page has
"Stil trainieren in der LOOPVX-App ↗" → net.js `openapp` → macOS `open <app>/?open=songtext`. The app opens a tool from such a link once after boot (`?open=songtext|vocals|arranger`,
`lib/deepLink.ts`, tested; the parameter is removed from the address bar). Training itself is only in the app on purpose. Not run against the real Gemini.

**Lyric ideas (Gemini) and tracks**: PromptBar → "Text-Ideen" (+ optional theme field) asks `api/lyrics.ts` (same `GEMINI_API_KEY`, model/fallback/retry like `api/arrange.ts`, temperature 1.1, JSON `{ideas:[{title, genre, lines, stylePrompt}]}`, checked by `parseIdeas`) for 4 hook ideas in the language chip's language (default German) with the gender/style chips and the project tempo; "Mehr Ideen" asks again and sends the titles shown so far (`avoid`), so it is endless; "Übernehmen" puts the lines into the text field and (without a cloned voice) the style prompt into the prompt field. The system prompt contains Karl's example hooks (DARK DESIRE ...) as the model of the style. A generated vocal goes onto the **selected vocal track at the playhead** (the lime line; `Math.floor(cursor)`), else onto the first empty vocal track, else onto a new one ("Vocals", "Vocals 2" ...): `vocalTarget` (`lib/vocalTarget.ts`, tested) only takes a selected audio track of category vocal or other, never Kick / Top Loop / Synth (the Kick track is selected by default in a new project, so vocals used to land on the kick). The PromptBar header chip shows the target ("Spur: <name>"), the track with the new clip gets selected. Never run against the real Gemini API (mocks only).

**Genre, language and prompt scope** (Karl: "everything came out German", "only the voice style when Nur Vocals is on", "no BPM in the prompt", "genre clicks", "preset dropdown"): the Genre chips (Techno, Hard Techno, Melodic Techno, Tech House, House, Trance; `GENRES` in lib/lyrics.ts) go into the music prompt (`traitsText`: "<genre> club track") and into the Text-Ideen request. `api/lyrics.ts` builds its system prompt with `systemFor(vocalsOnly)`: with "Nur Vocals" on the style prompt describes **only the voice** (no drums/bass/synths), otherwise the whole production; **never a BPM** and never the language of the lyrics (the ideas used to say "in German" inside the style prompt, which beat the language chip). The language chip alone decides the lyrics language (default German when none is chosen) and is added to the music prompt by `traitsText`. The music prompt itself still gets "Tempo exactly <project BPM>" in `buildPrompt` because the generated length (bars) depends on it. The "Textlänge" chips (4 / 8 / 16 Zeilen) set the lines per idea (api/lyrics.ts allows 2..16; 8+ lines are built as verse + hook; 4 / 3 / 2 ideas per round for 4 / 8 / 16 lines). Presets are a **dropdown** (Vorlagen / Meine Presets, delete ✕ per own preset); presets also store the genre.

**Portuguese and vocals to text** (Karl: "add portugués", "turn sung or rap vocals into text, save as song text, use as inspiration for the AI"): language chips are now Deutsch / Spanisch / Englisch / Portugiesisch (`'de'|'es'|'en'|'pt'` everywhere, `LANGUAGE_NAME` in api/vocals.ts and api/lyrics.ts). PromptBar → "Songtexte: Text aus Vocals": pick a library sample (same `voiceSources` list as the clone panel) or record, `transcribeSample` (`lib/transcribe.ts`) mixes to mono 16 kHz (`monoClip` in voiceClip.ts, max 120 s so one request stays under 4.4 MB) and posts it to `api/transcribe.ts`, which sends the WAV inline to Gemini's audio understanding (same key/models/retry, temperature 0.1, JSON `{language, lines}` checked by `parseTranscript`; 422 when no voice found). The text appears in an editable field (the detected language also selects the language chip) and can be saved as a **Songtext** (kv `songTexts`, `lib/songTexts.ts`, tested: `upsertSongText`, `removeSongText`, `inspirationOf` = at most 3 texts of 1200 chars, `titleFromText`), put into the lyrics field, or switched on as **Inspiration** (kv `inspoIds`): `api/lyrics.ts` then adds a STYLE INSPIRATION block to the request (rhyme scheme, rhythm, line length, vocabulary, imagery, attitude) and forbids copying lines, phrases or titles. Gemini transcribes through the audio, so rap/singing accuracy is unverified (mocks only) and the user is asked to check the text before saving.

**Lyrics laden** (Karl: "next to Text aus Vocals I need to load lyrics text"): chip next to "Text aus Vocals"; same panel (`tMode` 'load'): "Textdatei wählen" (`pickFile`, max 500 KB,
UTF-8) through `lyricsFromFile` (songTexts.ts, tested: BOM/CRLF, LRC time stamps and `[ar:]` tags dropped, blank runs collapsed, title = file name) or paste into the text
field; then the same "Als Songtext speichern" (on as Inspiration) / "Ins Textfeld" as a transcript.

**Multiline text fields** (Karl: "the line breaks must load and show in the text field"): the lyrics field and the transcript editor are multiline and grow with their text (`textHeight` in PromptBar.tsx, 20 px per line, min 3 lines, lyrics max 280 px, then they scroll), so "Ins Textfeld" shows every line. It used to be a single-line input, which glued the lines together ("…flowPull me…"). Checked in Chromium: 6 lines, field 128 px, no scrolling.

**Song texts in Drive** (Karl: "Text aus Vocals should save the text as a text file, under Google Drive, and Lyrics laden picks it"): `lib/songFiles.ts` (`songFileName`, `songTextFiles` tested): a transcript is written
as "<title>.txt" to Drive **LOOPVX/Songtexte** (folder role `songtexts`, same name = overwritten; automatic right after "In Text umwandeln", and the chip "Als Textdatei in Drive speichern" saves
the edited text again). "Lyrics laden" has "Aus Google Drive" next to "Textdatei wählen": lists the .txt/.lrc/.md files of that folder, a tap loads one through `lyricsFromFile`. Uses the app's own `drive.file`
scope only. Mocks/offline only (never run against the real Drive).

**Sync notices (issue #157, "nicht synchronisiert error kommt ständig")**: a sample whose audio is neither on the device nor reachable in Drive was planned for upload on every sync, failed, and toasted "Nicht synchronisiert: …" each time (every 2 s after a change and on every visibility change). Now `syncSamples` takes the bytes from the original Drive file (`driveId`) when the device has only the metadata, counts what still cannot go up as `missing` (no upload attempt), and **automatic syncs never toast sample problems**: only "Jetzt synchronisieren" does (`problemsToast` in `lib/syncNotice.ts`, tested; a "toast once" memory in RAM came back after every reload and whenever another sample failed). A failed upload is tried again by automatic syncs only after 10 min (`retryDue`, `uploadFailedAt`), a manual sync always tries. The problems (`SyncStatus.problems`: id, name, failed | missing) are listed in Einstellungen under the sync status (`SyncProblems` in SettingsPanel.tsx): "Entfernen" per sample without audio and "Alle n ohne Audio entfernen" (`removeSamples` after a confirm that says how many a project still uses), "Erneut versuchen" for failed uploads. A `DriveAuthError` during an upload now stops the sync (sign-in needed) instead of counting as a failed sample.

## Missing samples (device change)

Library folder bar "Fehlende laden" or Datei → "Fehlende Samples laden" (`runLoadMissing` / `loadMissingSamples` in `sync.ts`): a sync first (this device uploads what
Drive lacks, e.g. AI vocals whose upload failed), then every sample the open project plays or the library lists **without audio on this device** (`samplesWithAudio` in the
`samples(.web).ts` pair: IndexedDB keys / file exists) is downloaded from LOOPVX/Samples, else from the original Drive file (`driveId`); pure plan `planMissing`
(`missingSamples.ts`, tested). What is in neither place is named in the toast: it is still only on the other device, which uploads it when the same button runs there.
The normal sync also re-fetches audio for metadata that lost its audio (Safari can clear site data; a local entry newer than Drive was never downloaded). Mocks only.

## Library folders

`Sample.folder` is a path ("Loops/Kicks"), set by the Drive import (the pack name), Splice (the pack name) and the user. Folders that hold samples exist by themselves;
empty ones the user made live in `state.folders` (kv `folders`). Pure logic in `lib/folders.ts` (tree, counts, rename/merge,
dissolve = contents move up, move samples; tested), bulk writes through `db.putSamples`/`upsertSamples` (one storage write,
`updatedAt` touched so Drive sync carries the new `folder`). UI `LibraryFolders.tsx` + `LibraryPanel`: without search/filter
the Library is browsed folder by folder (breadcrumb, "+ Neuer Ordner", folder rows with ⋯ = rename / **verschieben** (a whole folder into another folder or back to the top level, `moveFolder`: never into itself or its own sub-folders, same names merge) / auflösen), "Auswählen"
ticks samples, "Löschen" removes the ticked ones (`removeSamples`) and "Verschieben …" opens the folder picker (also "In Ordner" in a sample's editor); with a search or filter all
folders are searched at once. Folders are meant to be flat (last sub-folder only): "Pfade kürzen" (`flattenFolders`, shown while any folder is nested) flattens an old tree. Empty folders are local (not synced to Drive). "Löschen" in the ⋯ menu deletes a folder with all sub-folders and samples (`samplesUnder` + `withoutFolder`, `removeSamples` in the store → `db.deleteSamples`; confirmed first; Drive copies are trashed by the sync, clips using them go silent; "Auflösen" is the keep-the-samples alternative). All sync memory changes go through `updateMemory` in `sync.ts` (one at a time: bulk deletes fire in parallel). A deletion the user makes **while a sync runs** is remembered too (and that sync skips downloading it: `deletedMidSync`); the sync's own local deletions are marked with `ownDeletes` so they are not mistaken for the user's. Without that, deleted samples stayed in Drive or came back.

## Splice

Library → "Splice": search the Splice catalog (loops/one-shots, tempo filter = project BPM ±3) and load sounds into the library.
Splice offers a remote MCP server (`https://mcp.splice.com/mcp`, Streamable HTTP, OAuth 2.1 + PKCE, dynamic client
registration). The browser can't call it (CORS), so `api/splice.ts` (+ `api/_lib/splice.ts`) is a small MCP client: actions
`start` (discovery, client registration, authorization URL), `token`/`refresh`, `search` (`describe_a_sound`), `download`
(`download_asset`, returns the presigned link) and `fetch` (file bytes through the server when CORS blocks the storage
host; hosts limited to splice.com/amazonaws.com/cloudfront.net). Only those two tools are allowed (nothing that
creates stacks). The caller must be a signed-in LOOPVX user on `ALLOWED_EMAILS` like the other functions. The user's
Splice tokens live on their device (`loopvx:splice`), the server stores nothing; no secret is involved (public OAuth
client). Client: `src/lib/splice.ts` (PKCE, login redirect to `/splice-callback`, search, download), route
`src/app/splice-callback.tsx` (clears `?code=` from the URL first so the Supabase client does not take it; `cleanUrls`
in `vercel.json` serves `/splice-callback`), `spliceResults.ts` (parses Splice's Markdown answer; tested with a real one),
UI `SpliceSearch.tsx`. A pasted Splice link works in the search box (`queryFromSpliceLink`): a sound link finds that sound by its name, a pack link asks for a cross-section of the pack (`searchPackNamed`: the name plus kick/snare/bass ... facets, merged; **not the complete pack**: the search tool answers 10 sounds per question, has no paging, and its "Pack" field is really the label). There is no tool for likes or purchases in the Splice MCP. The **first download of a sound costs the user a Splice credit**: always ask first (done in the UI).
The same search also lives in the device chain as the **Splice slot** (`DeviceType 'splice'`, group "Sounds", no parameters, the signal passes through): `SpliceSearch` gets the track and the button becomes "Auf Spur" (audio track: `placeSample` at the playhead) or "Als Sampler" (MIDI track: sample instrument via `applyInstrument` + `SAMPLER_PRESET`); sounds already in the library skip the download and the credit prompt. Web only for now. **Never verified against the real Splice server** (the sandbox could not reach mcp.splice.com; tests
use a mock): if the login fails, look at the registration step (Splice may restrict redirect URIs) and at the text
`download_asset` answers with (`extractDownloadUrl`).

## Tempo detection

`src/audio/tempo.ts` (pure): onset curve, autocorrelation comb, candidates from whole-bar lengths plus
autocorrelation peaks, a prior around 150 BPM for octave ties, and a crest-factor gate so drones and
speech give "no tempo". Used by the "Tempo erkennen" button (ClipPanel) and `autoDetectTempos` on upload
(loops only, never vocals, only confident results). Checked on a real 160 BPM loop and its variants
(mp3, trimmed, offset, +-10 % speed): all within 0.4 %.

## Synth, presets and melodies

**Hidden for now** (issue #139, Karl: "focus on samples and audio", "hide only"): `FEATURES.synths = false` (`src/lib/features.ts`) hides the browser's
"Sounds" category (`BROWSER_CATS`, a stored `browserCat: 'sounds'` shows the samples via `shownCat`), the "Synth" instrument chip in the track sheet (still shown on a track
that already has a synth), the "Synth" melody chip of Track bauen, and "+ MIDI" makes an empty Sampler track instead of a synth. All synth code, presets and existing synth tracks
stay and play; Track bauen still falls back to the browser synth when neither a loop nor a one-shot exists.

An oscillator instrument (`track.synth`, wave sawtooth/square/sine/triangle) is planned by the pure
`planVoice` (unison copies of oscillator A and B, sub, noise, filter with envelope, tempo-synced LFO) and
built by `startOscVoice` in the engine as one `SynthVoice` that stops all its nodes together. All new
`SynthSettings` fields are optional so old projects sound as before. `presets.ts` is the sound library
(Bass, Lead, Pad, Pluck & Stab, Drums): `applyPreset`/`applyInstrument` replace the whole instrument and the
track's drive/reverb/delay/pump, never the DJ filter or pan. UI: `InstrumentPanel` (opened from the track
sheet). `melody.ts` generators are scale-aware and tested for musical properties (in key, register, phrase
endings, second phrase answers the first); `SUGGESTED_PRESET` maps a generator style to a sound.
All melodic styles (arp, reese, trance, prog-arp, pad, rave) take `progression` (index into the scale's chord
progressions): the piano roll's "Akkordfolge" chips keep it across generations, so bass and arp built on the same
progression play the same chord in every bar (tested). Key (`project.key`, the TopBar), scale (`project.scale`, default the
key's mode) and progression (`project.progression`) belong to the **project** (`projectHarmony`), not to a clip: every
generator on every track plays in them. The reese bass only plays root, fifth and octave of the bar's own chord and the
arp only its triad, so they cannot clash (tested). Without a progression index a generator picks one at random.
WaveShapers that distort (track drive, master limiter, saturator, limiter device) use `oversample` to avoid aliasing
hash; the track drive only while it is turned up (CPU).

## Wavetables and the mod matrix (Serum / Vital style)

`audio/wavetables.ts` (pure, tested): nine tables (Grundformen, Puls, Obertöne, Vokal, Hard Sync, Wavefold, FM, Screech, Acid Reso), each a time-domain shape
`shape(pos, t)` along a position 0..1; `tableSpectrum(id, pos)` turns a frame into harmonics (128, normalised, DC-free) for `createPeriodicWave`, so every frame is band-limited
like the built-in waves; positions snap to 1/64 (`snapPos`), `tableWave` in engine.ts caches spectra globally and waves per context. `SynthSettings.tableA/posA` and
`oscB.table/pos` replace the basic wave of oscillator A / B (unison, detune, sub, noise work as before; `OscPart.table`). `Filter24` = two biquads in a row (12/24 dB chips).
**Mod matrix**: `SynthSettings.mods` = up to 8 `{source: lfo1|lfo2|env2, target: cutoff|reso|pitch|posA|posB|level|pan, amount -1..1}`; `activeMods`/`modPlan` (synth.ts, tested)
drop silent slots (amount 0, a position target without a wavetable) and start only the LFOs/envelope a slot uses (LFO rates are cycles per bar = tempo-synced, default LFO 1 =
1/bar, LFO 2 = 1/2 bar; `lfoShape`/`lfo2Shape`; envelope 2 = `env2` ADSR, default decay 0.4 s). `startOscVoice` routes each source through a gain (the scale) into the AudioParam:
cutoff = filter `detune` ±4 octaves, reso = Q ±12 dB, pitch = oscillator `detune` ±1 octave, level = tremolo gain ±50 %, pan = a StereoPanner (only built when used). **Wavetable
position is modulated by a crossfade of two frames** (pos and pos+amount, `morphRange`: a linear blend of two spectra is what moving through a table sounds like); only the
first posA / posB slot is used. Measured offline in Chromium: Fold position 0 → 1 raises the zero-crossing rate 230 → 1711 Hz, an LFO on the cutoff moves the level over time (0.087 → 0.059),
ENV 2 → position opens the sound at the note start (385 vs 230 Hz), pan LFO swings the left channel (0.04 ↔ 0.11). UI (`ui/synth/SynthPage.tsx`, Karl: "like Serum 2, but simple, few knobs"): for the Synth instrument the Sound panel is **one page** (tabs SYNTH / FX), sections with a Serum-like head (LED, title): OSC A and OSC B (◀ name ▶ through the four basic waves and the wavetables, tap the name for the list, the picture (`TableScope` stack or `WaveScope`), knobs Pos / Unison / Detune, B: LED switch, Oktave, Level), FILTER (LP/HP/BP, 24 dB, picture, Cutoff / Reso / Env), AMP (ADSR, Sub, Noise) and MOD (the matrix rows: tap source / target to cycle, Betrag knob, ✕; LFO 1 rate + shape + cutoff depth; LFO 2 and ENV 2 settings appear once a routing uses them). Side by side on wide panels (>= 620 px), stacked on a phone. Picking a wavetable on a sound with a dull filter (cutoff < 6 kHz) opens the cutoff to 9 kHz: the table's colour is in the upper harmonics, so every table sounded alike behind a closed filter. Not heard on a phone; native `createPeriodicWave` is untested (web only).

## Hard Techno presets, stereo unison, preset effects

Karl: "good hard techno presets that really sound like it: Reese bass, screeches, rave lead, like the Raveyard sound". Category **Hard Techno** (first in `PRESET_CATEGORIES`,
pink in the browser), 14 presets `ht-*`: Raveyard / Dark Phase / Clipped / Wobble Reese, Raveyard / Siren / Metal / Vox Screech, Acid Scream, Raveyard Lead, Neo Rave Stab, Neo
Hoover, Hard Square Lead, Rave Pluck. They are built like a Serum patch with its FX page:
- **Stereo unison**: `SynthSettings.width` (0..1, default 0 = mono as before; knob "Breite" at OSC A). `planVoice` gives each unison copy a `pan` (detuned down = left, up = right,
  the middle copy centred; oscillator B mirrored), the engine sends each side through one StereoPanner into the filter, which then runs in stereo (tested).
- **Preset effects**: `SoundPreset.devices` (type + params) go to the front of the track's device chain marked `Device.preset` (a "SOUND" tag on the card); the next sound or
  instrument replaces them (`withPresetDevices`), the user's own devices stay and are never pushed out of a full chain; `copyDevices` makes copies the target's own (tested).
- **Levels** were matched by offline renders in Chromium through the real engine (notes C2/C3/C4 at 150 BPM, a held bar): RMS -17..-23 dBFS for held sounds, peaks -4..-11 dBFS,
  stereo correlation 0.1 (Raveyard Lead) .. 0.8 (mono-ish reeses: 0.7..0.8), the old presets are mono (1.0). The last saturator's `out` trims each preset (test: drive + out <= 12).
- **Bug found on the way** (`setParam` in devicenodes.ts): it tested `if (env)` (always true) instead of `env.smooth`, so every device parameter glided from its default even in
  a render: an offline export with a note at its very start had ~50 ms of the devices at their defaults (a saturator at 0 dB out: +15 dB burst). Fixed and tested
  (`devicenodes.test.ts`); a device just built (`DeviceBay.sync`, `rebuild` returns the fresh ids) also jumps instead of gliding, so loading a preset while playing does not burst.
**Not heard** by anyone yet: the sound design is from synthesis knowledge and measurements, not from listening against Raveyard records.

## Sounds matched to Karl's own loops (free unison, grit, glide)

Karl: "the screech does not sound like a screech, all sounds sound alike, very basic; use my sample library as inspiration". Reference loops were
pulled from his Drive (PYREZ and RY Wraith screech loops, a RY Wraith lead, KSHMR screeches, a NNW reese, an FSS acid line, a DS lead) and compared
with offline renders of every preset on the same riff by measured features (spectral centroid, density between the harmonics 0.5-8 kHz, formant
peak, band levels, L/R correlation) and spectrograms. Findings and fixes:
- **Phase-locked unison** (the main reason everything sounded alike): every unison copy started at phase 0, so a 7-voice supersaw was one saw
  through a flanger. Copies now start at spread phases (`OscPart.phase`, `unisonPhase`: golden-ratio spacing, deterministic; the engine starts each
  oscillator a fraction of its period early while the amp envelope is still closed; the two frames of a morphing wavetable share a phase).
- **Grit** (`SynthSettings.grit` 0..1, knob in SUB · NOISE · GRIT): his screeches are dense and smeared on top (density 0.2-0.4) while ours were
  clean harmonic ladders (0.004). Grit is noise FM: band-limited noise (250-600 Hz, `gritPlan`) into every oscillator's detune, up to 120 cents RMS
  (`lowNoiseRms` scales it). Slow, wide jitter is what smears (FM index = deviation / rate); a first try with fast 1.5-4 kHz noise did nothing.
- **Glide** (`SynthSettings.glide` s, knob in ENV 1): a note that starts while the one before still sounds slides from its pitch (`glideSources`,
  tested: chords do not slide, a note after a chord slides from its top note; a note joined mid-way by the transport does not); also on a MIDI
  keyboard while a key is held.
- **Hard Techno set reworked**: screeches with unison 7, width 1, grit 0.45-0.9, env 2 pitch swoops, glide, double saturation and reverb (measured:
  Raveyard Screech density 0.205, formant peak 12 dB, correlation 0.16, the references 0.22-0.43 / 7-14 dB / -0.37..0); reeses near mono (width
  0.25-0.3, less sub, body at 120-400 Hz like the NNW reese); the acid is a real 303 line (mono, glide, filter env, a 4-bar cutoff sweep); leads
  and hoovers get grit and glide. Older screech, hoover, reese and acid presets got grit (and glide) too. Levels re-measured (held notes, RMS
  -19..-21 dBFS for the Hard Techno set, peaks -3..-8).
Tools in the scratchpad were temporary (a debug hook exposing the engine, Playwright renders, numpy/scipy features); not committed. **Not heard**
by anyone: the matching is by measurement and spectrogram, not by ear.

## 40 genre presets, arpeggiator and step sequencer, plugin windows

**Presets** (`presets.ts`, now 84 with the Hard Techno set): next to the first set there are Reese (Dark, Wide, Growl, Neuro, Sub, Rave), Hoover (Classic with the env→pitch dive, Mentasm sync, Gabber, Soft), Screech (Sync, Fold,
Acid, Dirty, High), Trance Leads (Classic, Uplifting, Pluck, Hard, Soft, Voice), Stabs (Hoover, Minor, Hard, FM, Organ, Detuned), Plucks (Sine, Saw, Square, Pizzicato, Kalimba, Glass), Bass (Long Rumble,
Wobble, FM, Sub Boom) and Pads (Glass, Ocean, Choir). They use the wavetables and the mod matrix where that makes the sound (`presets.test.ts` checks the families and the sane ranges).

**MIDI effects** (`audio/notefx.ts`, pure, tested; types `ArpSettings`/`SeqSettings` on `Track.arp` / `Track.seq`, **not** in `track.synth`, so loading a sound preset keeps them): they rewrite a clip's notes right
before `scheduleNotes` (live and export alike, `applyNoteFx`, cached per notes array); the clips and the piano roll stay as drawn. **Arpeggiator** (`arpNotes`): at every step of the grid the notes held at that moment
become one note of the run: pattern up / down / up-down (ends not doubled) / random (seeded by the step) / played / chord, rate 1/8, 1/8T, 1/16, 1/16T, 1/32 (steps per bar 8, 12, 16, 24, 32), 1–4 octaves, gate, swing
(every second step late); the run restarts when a new note begins. **Step sequencer** (`seqNotes`): 16 steps (on, semitones, accent), length 1–16, the pattern is aligned to the bar grid and plays on **every held note**,
shifted to that note: draw one long root note and the preset makes the line (rolling bass, acid, gallop …). Only one of the two is on (turning one on turns the other off; sequencer first if both were). Presets in
`notefxPresets.ts` (13 arp, 16 sequencer, tested). UI `NoteFxPanel.tsx` (panel `notefx`, opened from the TrackPanel button "Arpeggiator · Sequencer" or Ansicht → "MIDI-Effekte"): tabs, a ◀ preset ▶ bar with a list,
a one-bar picture of what the effect plays for a demo chord / root note, pattern and rate chips, knobs, and for the sequencer a step grid (tap a step to select it, then on/off, accent, "Ton" knob). Measured offline in Chromium:
arp up on a held chord = one note per 1/16 (16 active windows), chord 1/8 = every second window, a 4-step pattern with steps 1 and 3 = alternating windows.

**Device chain = Live's detail view** (Karl, with a Live screenshot: "windows more like the workflow, and a smaller display for more overview"): on a wide screen the docked `devices` panel (`DevicePanel`, `chain` mode, width > 760)
is a slim strip like Ableton's device view: a one-line toolbar ("+ Gerät", "Kette kopieren", "Alle einklappen"), then the chain left to right: **ARPEGGIATOR**, **SEQUENCER** and the **instrument** card for MIDI tracks
(`ChainCards.tsx`, folded by default for the two MIDI effects: LED, preset ◀▶, pattern/rate chips, small knobs; the sequencer card has a 16-step mini grid you tap to switch steps on and off), then the audio effects as
compact cards (250 px, power LED instead of the AN chip, 36 px knobs, scopes 56 px high; `DeviceCard compact`). The synth card shows preset ◀▶, the oscillator A source ◀▶ with its picture and the 11 knobs that matter
(`synth/synthFields.tsx`); **⤢** on a card opens the full editor (Sound / MIDI-Effekte) as a **floating window**. Edits of the effects live in `lib/notefxActions.ts` (shared with `NoteFxPanel`). `Sheet compact` gives the docked
detail panel a slim title row. The panels `instrument` and `notefx` (TrackPanel buttons, Ansicht menu) open those floating windows on a wide screen (`lib/windows.ts` `FLOAT_PANELS`, `FloatingWindow.tsx`, `lib/windowActions.ts`;
drag the title row, resize at the corner, several at once, a touch raises, ▾ folds, `state.winMemory` reopens where it was closed, a resized browser refits them); phones keep the sheets.

**Interface size** (Karl: "make the whole work window with its text smaller"): Optionen → "Anzeige: Normal / Klein (90 %) / Kleiner (80 %) / Winzig (70 %)" (also in the phone menu; `lib/uiScale.ts`, tested,
`state.uiScale`, kv `uiScale`, a per-device preference). Web only: `ZoomBox` in `App.tsx` puts CSS `zoom` on the whole app (100 % width and height, the content is laid out 1/scale larger, so more fits);
everything that measures the window uses `useAppDims()` / `scaledSize` (Shell, PromptBar, `useSmall` breakpoint, `windowActions.screenArea`), and `useDrag` divides drags by the scale, so windows and knobs
follow the pointer exactly; taps that read `locationX`/`clientX` go through `layoutPx` (`ui/events.ts`: `tapX`/`tapY`, Fader, AutomationCurve), else the playhead landed
left of the click at 70 % (checked in Chromium, desktop and iPhone, at 70 %: a click at bar 5 sets 005.2.1 like at 100 %) (checked in Chromium at 80 %: a 200/80 px drag moved a plugin window 200/80 px; header, tracks, docked chain and bottom bar all fit). Do not give the zoom box a 100/scale size:
Chrome's zoom already keeps percentage boxes at the parent's size (that made the app overflow the window).

## New synth engine "NEU" (AudioWorklet DSP)

Karl: "synth sound ist nicht top", chose an AudioWorklet DSP prototype. `SynthSettings.engine = 'dsp'` (Synth page → panel **ENGINE**, segments ALT / NEU; the panel also holds Porta and, with NEU,
**Drive** 0..30 dB + SOFT / HART / FOLD = `drive` / `driveMode`) plays oscillator synth notes on the new engine; default stays the classic Web Audio graph. It renders **the same recipe**
(`dspSpec` in `audio/dsp/spec.ts` = `planVoice` + `adsrPoints` + glide; every preset works unchanged) sample by sample in `audio/dsp/core.ts` (pure, **no imports**, tested in `core.test.ts`):
band-limited tables per spectrum (`TableSet`: 4096-sample cycles, levels 1/3 octave apart chosen per 16-sample block from the pitch, basic waves 512 harmonics, wavetables 128; normalised by the
full-band peak like a PeriodicWave), free-running unison with Web Audio's equal-power pan, wavetable position morphing through **every frame** between `morphRange`'s ends (the classic engine
crossfades only the two ends), one per-sample pitch multiplier (glide + pitch mod + grit), a TPT state-variable filter (Web Audio's Q: dB for LP/HP, 24 dB = two stages), the drive after the
filter with 2x oversampling (half-band FIR, zero taps skipped; output gain keeps a full-scale peak), amp envelope, level/pan mod, stop = 5 ms fade. `scripts/build-dsp.js` transpiles core.ts
(TypeScript `transpileModule`, `export` stripped) + `audio/dsp/worklet-entry.js` into **public/dsp/loopvx-synth.js** (generated by copy-web-assets.js on npm install and the Vercel build;
git-ignored); `worklet.test.ts` runs that file in a fake worklet scope. Web runtime `dsp/dspVoice.web.ts`: `loadDsp` (addModule once per context; started when the live context is made,
awaited by `render` when a track uses NEU), `startDspVoice` = one `AudioWorkletNode` per note (processorOptions: spec, start time, the spectra this context has not got yet), connected to the
wrapped destination's browser node; returns null while not loaded and `startSynthVoice` falls back to the classic engine for that note. Native `dspVoice.ts` is a stub (classic engine
everywhere in the iPhone app; planned route: react-native-audio-api's `WorkletSourceNode` with the same core). Measured in Chromium (offline, 48 kHz): a 2 kHz saw has nothing between its
harmonics below -50 dB; Hard Techno presets play, end and stay stereo (Raveyard-style screech corr 0.39, reese 0.97); drive 0.6 hard drops the crest factor 11-13 dB → 1.5-4 dB; 8 screech
voices with 7-voice unison + osc B + drive render at 25 % of real time on the sandbox CPU (92 % before the inner-loop rework). **Not heard by anyone; not run on an iPhone** (Safari has
AudioWorklet since 14.5; CPU there is unknown). Next steps from the plan: OTT, macros, presets retuned on NEU, wavetable import from one-shots, native WorkletSourceNode.

## Sound panels: synth, sampler and drums are separate (Serum-style skin)

**Synth redesign (Karl: "improve the plugin design, especially the synth")**: `SynthPage` is laid out by `synthLayout(width)` (`lib/synthView.ts`, tested): **rack** (≥ 900 px, one
plugin screen: OSC A | OSC B | SUB | FILTER, then MODULATION | MATRIX, then FX RACK | KEYBOARD in `SynthPanel`; the Sound window opens 1100 × 740, `DEFAULT_SIZE` in windows.ts, fitted to
the screen), **columns** (620–900) or **tabs** on a phone (OSC / FILTER / MOD). `Panel` is a `PluginFrame` with a header band (LED, title, a control: the oscillator's ◀ wave ▶ LCD, the
filter's LP/HP/BP/24 segment switch, the mod source tabs); the MIDI-effects, sampler and drum panels use it too. MODULATION has tabs ENV 1 (the amp ADSR) / ENV 2 / LFO 1 / LFO 2 (dot =
routed), LFO rates are stepped knobs (`rateIndex`/`rateAt`, LFO 1 has "Aus"), LFO shapes are wave buttons and drawn in `LfoScope`, "+ Ziel" routes the source; the MATRIX rows have a
bipolar amount slider (`BiSlider`, double tap = 0). New knobs: OSC B "Fein" (`oscB.detune`), Filter "Env Zeit" (`filterDecay`). Plugin knobs (`Knob skin="synth"`) have a tick ring,
a shaded cap, a glow on the value arc and a **white modulation ring** (`mod` prop, `modArc` in knobMath.ts; the sweep per knob is `modRings`: cutoff ±4 octaves, reso ±12 dB, wavetable
positions). The header (`skin.tsx` `Header`) is a green LCD preset display (◀ name ☰ ▶), a round play button (`onPlay`) and the level knob; on a narrow panel the LCD goes under the
mark. Scope frames are recessed displays with a faint grid. Checked in Chromium at 1440, 1100 and iPhone 13 widths; not touched on a phone.

**Section colours and live scope** (Karl: "now improve the synth design"): every section has its own colour like Serum / Vital (`ui/synth/tint.ts`: `SECTION` = OSC A lime,
OSC B cyan, SUB and FX RACK violet, FILTER orange, MODULATION / MATRIX pink). `Panel` provides it through the `Tint` context (LED, a 3 px bar and a faint wash on the header),
and `Knob`, the scopes (`Frame` gradients get an id per colour, SVG ids are global on the web), `Seg`, the wave shapes, "+ Ziel" and the matrix slider read it with `useTint()`,
so no control needs a colour prop; outside a panel everything stays lime. The phone tabs light in their section's colour; matrix sources keep one colour each (LFO 1 pink,
LFO 2 violet, ENV 2 cyan). The matrix lists up to four **Schnellwahl** routings (`QUICK_ROUTES`, only ones not routed yet, wavetable targets only with a wavetable) while it has
fewer than four rows. Phone: the header drops the LOOPVX mark, so the preset display, play and level share one row; scopes are 62 px high on the tabs, and OSC A + OSC B fit the
first screen of an iPhone 14 Pro Max. **Live oscilloscope** behind the preset name (`LiveScope.web.tsx`, a canvas at 30 fps, triggered on a rising zero crossing, auto-gain,
fades out; native `LiveScope.tsx` draws nothing): `engine.instrumentWave(trackId, out)` reads the louder of the track's output analyser (`MixGraph.meter`, song or controller)
and a tap on the bus `previewNote` now plays through (`noteBus` → master, `noteTap`). Checked in Chromium (desktop and iPhone 14 Pro Max viewport); not looked at on a phone.


**Serum 2 layout** (Karl, with a Serum 2 screenshot: "Serum is my favourite synth, mine should look about like that"; supersedes the per-section colours above): `ui/synth/tint.ts`
`SERUM` palette (blue-grey panels `#272c32` with lighter header strips, recessed displays `#12161a`, light-blue knob arcs and LEDs `#5cb8f0`, the wavetables in LOOPVX lime);
`SECTION` is one blue for every section and `Tint` defaults to it, so the sampler, drum and MIDI-effects panels share the look. `SynthPanel` = a dark frame with the top bar
(`Header`: LOOPVX mark, the page tabs **OSC / MATRIX / FX** with an LED over the open one, the preset display with the live scope behind it, play, **Main** level), the page, and
the keyboard at the bottom. OSC page (`SynthPage`): rack = **SUB | OSC A | OSC B | NOISE (Level, Grit) | FILTER**, then **ENV (ENV 1 / ENV 2 tabs) | LFO (LFO 1 / LFO 2 tabs) |
VOICING** (Legato tag, Porta = glide); each oscillator has Serum's header (LED, WAVETABLE / BASIC tag), a source bar (◀ name ▾ ▶, the list), the **3D wavetable view**
(`Wavetable3D` in Scopes.tsx: frames in perspective back to front with hidden lines, the frame at the position bright with a glow fill; a basic wave is extruded) and a row
of knobs and **number boxes** (`NumBox`: Unison, Oct, Fin; drag up/down or tap ‹ ›, double tap resets). MATRIX page = the mod matrix (source / target / amount columns,
quick routes); FX page = the track's FX rack plus a link to the device chain (the preset's own devices live there). Phone: one tab row OSC / FILTER / MOD / MATRIX / FX
(`section` prop of `SynthPage`, no second tab bar). The floating Sound window opens at 1140 × 820. Checked in Chromium (1440 × 900 and iPhone 14 Pro Max); not on a phone.

`InstrumentPanel` (panel `instrument`, also the floating window) is only a dispatcher by `instrumentKind(track.synth.wave)`: **`SynthPanel`** (oscillator synth), **`SamplerPanel`** (the sampler, its own panel: sample list with peaks,
Root / Tune, whole sample or note length, filter, amp envelope; a slicer shows its slice count) and **`DrumPanel`** (synth kick, noise, 909 pads). The synth page no longer carries "Instrument laden" tiles or SYNTH / FX tabs: **the instrument is chosen
in the track sheet** (TrackPanel → Sound: chips Synth / Sampler / Kick / Noise / 909 = `withInstrumentKind` in presets.ts, tested; it replaces the instrument and resets the track's sound effects, pan stays), and every panel ends with "Instrument wechseln …" which opens
the track sheet. A sample dropped on the window still turns the track into a sampler. All three panels wear the plugin skin from Karl's design boards (Barlow Condensed + JetBrains Mono, `#121215` panels with a LED title, skin knobs `Knob skin="synth"`): shared pieces
in `ui/synth/skin.tsx` (`Header` = LOOPVX mark + instrument name, preset switcher ‹ name › with a browser (synth only), Level knob = `synth.gainDb`; `PresetBrowser`, `FxRack` = Drive / Reverb / Delay / Pump of the track, `KeyboardPanel`), `ui/synth/useInstrument.ts` (the edit
functions, a knob drag is one undo step) and `SynthPage.tsx` (OSC A/B with wavetables, filter, amp, mod matrix; four tabs OSC / FILTER / AMP / MOD on a phone, everything at once from 620 px). The compact synth card in the device chain uses the same knobs (`synthFields.tsx`)
and is titled SYNTH / SAMPLER / DRUMS. Knob maths is pure (`lib/knobMath.ts`); the live scopes (`audio/scopes.ts`: wave, the real filter response, envelope, LFO) are unchanged. Not in the design boards' layout (they are only half-rendered templates): ENV 2 / LFO 1 / MACROS as
separate cards (they live in the MOD panel), the POLY readout. Checked in Chromium (desktop window and iPhone viewport); not heard or touched on a phone.

## Meter device (MiniMeters style)

Device type `meter` (group Werkzeuge, also on the master): passes the signal untouched (measured: -77 dB difference) and taps it twice (`buildMeter` in devicenodes.ts:
an analyser, and one behind the BS.1770 K-weighting = +4 dB high shelf at 1.68 kHz and a 38 Hz high-pass). `DeviceNode.probe` → `DeviceBay.probe` → `MixGraph.probe` →
`engine.meterProbe(deviceId)` (live mix only). Pure maths in `audio/meterMath.ts` (tested): `LoudnessMeter` (momentary 0.4 s, short-term 3 s, integrated with the -70 LUFS / -10 LU
gates of EBU R128), `logBands` (72 log bands, power average, +3 dB/oct tilt), `holdPeaks`, `bandShares`. `ui/synth/meterReader.ts` turns a frame into numbers; `MeterView.web.tsx` draws
it on a `<canvas>` at 30 fps (read-out short-term big + MOM / INT / PEAK / MAX / PLR / ZIEL, a bar against the target, the waveform coloured by bass red / mids lime / highs cyan,
the spectrum with a falling peak line), `MeterView.tsx` (native) shows the numbers only. Param `target` (-14 Streaming / -9 Club / -6 Hard Techno). The card is 380 px wide in the chain.
**Pitfalls**: react-native-audio-api's analyser fills only 2048 samples / 1024 bins whatever a bigger `fftSize` says (unfilled entries read as 0 dB: a "wall" in the treble); size
the arrays from `frequencyBinCount`. An analyser gives the mono downmix (L+R)/2, so the loudness is `stereoMs` = 2x its mean square (exact for correlated material, up to 3 dB
low for wide uncorrelated stereo; there is no channel splitter for a correlation meter). Calibrated in Chromium: a sine at 0.5 reads -6.1 LUFS at 100 Hz and -6.3 at 997 Hz (BS.1770: -6.0).

## Level audit of presets and devices

Every sound preset and every device (each factory preset, on 909 drums and on a pad) was rendered offline through the real engine (a temporary debug hook in the web build, not
committed). All sound, none NaN. Fixed from that: the older presets were 6..9 dB quieter and mono, so `LEVEL_TRIM` (presets.ts, the smaller of "peak to 0.45" and "RMS to
-21 dBFS", 0..9 dB on `synth.gainDb`) and `STEREO_WIDTH` (Lead 0.5, Pad 0.8, Pluck & Stab 0.45, only with unison, never bass) are applied in `polished()`; peaks now median 0.43
(was 0.24), 51 of 70 stereo (was 30). Saturator default output -6 dB (it was +6.5..8 dB louder; its presets' outputs trimmed too), compressor default makeup 4 dB and higher preset
makeups (they lost 3..7 dB), the filter's Band Wah wider (it lost 20 dB, now ~8), the transient presets trimmed under 0 dBFS. Devices keep `params: {}` for defaults, so a changed
default also changes existing default devices.

## Track types

`Track.kind` is `'audio' | 'midi'` (optional: old projects derive it via `trackKind()`: a synth or clips with
notes means MIDI). Audio tracks take samples (Drive, uploads, AI vocals) and never get MIDI clips; MIDI tracks
take only MIDI clips and carry the instrument (`canHoldClip` guards cross-track clip drags, `trackForSample`
only picks audio tracks, `createMidiClipOnTrack` refuses audio tracks, Session slots of MIDI tracks are
disabled). The type can only be changed on an empty track (`setTrackKind`, TrackPanel "Spurtyp"). The arrange
header marks MIDI tracks with a square colour dot (audio: round) and has an FX button (opens the device chain, shows the
device count); the add row has "+ Audio" and "+ MIDI".
Track order: `moveTrack(project, id, delta)` (pure, tested), buttons "▲ Nach oben" / "▼ Nach unten" in the TrackPanel (section "Position"); one undo step each, the panel stays open
(use the half-size sheet to watch the arrangement). **Drag to reorder** (issue #9): the grip "⋮⋮" at the left of a header (`TrackGrip` in ArrangeView, `useDrag('start')` so it claims the touch at once and the list does not scroll; `touchAction: none`) drags the header; `reorderTarget`/`insertionY` (`lib/trackReorder.ts`, tested; block heights include open automation lanes) pick the slot (a swap happens when the dragged centre passes the neighbour's centre), a lime line shows it, `moveTrackTo` applies it on release (one undo step). Checked in Chromium with the mouse (Kick + Bass dragged two slots down); touch uses the same responder, not tried on a phone.
**Duplicate a track**: `duplicateTrack` (project.ts, tested) puts a deep copy right below ("<Name> Kopie", solo off) with fresh ids for the track, clips and devices;
device automation lanes (`dev:<id>:<key>`) are remapped to the copy's devices. `duplicateSelectedTrack` selects the copy. Cmd/Ctrl+D = `duplicateSelection`: the
selected clips, or the selected track when no clip is selected (like Live); also "⧉ Duplizieren" in the TrackPanel, the copy button in the BottomBar's track group and
Erstellen → Spur duplizieren.
**Duplicate a project**: `copyProject` (project.ts, tested) + `duplicateProject` (actions.ts): a deep copy "<Name> (Kopie)" under a new id, saved and opened; the Projekte list has a copy button next to the backup arrow. Samples are shared through the library. (Opening a `.loopvx` backup of a project that already exists also makes a "(Kopie)".)

## Freezing a track (issue #9)

TrackPanel "Einfrieren" / "Auftauen" (❄ in the arrange header while frozen; command "Spur einfrieren / auftauen"): `freezeSelectedTrack` renders the track like Ableton's wet render (`wetProject`: clips, instrument, devices, DJ filter, drive, sends, pump and automation, **pan baked in**, fader
and master chain not) from bar 0 to its last clip plus 2 bars of tail into a stereo WAV sample "<name> (eingefroren)" in the library folder "Eingefroren" (id `freeze:<uid>`, `bpm = project bpm`) and sets `Track.frozen = { sampleId, bars }`. **The track keeps all its own data**; `frozen` only changes what plays:
`playProject` (project.ts, used by `engine.play/syncMixer/render`, so live, offline and the mixer all see it) switches a frozen track's devices, automation and `fx` (incl. pan) off, `playClips` makes `scheduleWindow` play one audio clip of the render instead of the track's clips (the original clips stay in the
view for other tracks' sidechain), `arrangementSampleIds` / backup / duplicate-cleanup list the render as used. Fader, mute and solo stay live. **Any edit of what the render was made from thaws the track**: `updateProject` runs `invalidateFrozen(before, after)` (clips, instrument, devices, arp/seq, automation, kind,
filter/drive/reverb/delay/pump/pumpFrom, **pan**, or the project tempo; volume, mute, solo, name, colour do not count) and toasts "… wurde aufgetaut". Exports (mixdown, stems, Ableton, consolidate) render `thawProject(project)`, so they never depend on a render another device may not have; the Ableton export
does not write the frozen state. `cleanupFrozenSamples` (after a freeze or unfreeze) deletes `freeze:` samples that no stored project and no track uses. Not frozen: groups (freeze the members), Session mode (its slots play live with their effects). A frozen render missing its audio on a device (not synced yet) makes
the track silent there until "Fehlende laden". Measured offline in Chromium (synth + EQ + reverb/delay/filter, pan 0.4): the frozen track renders at the same level (L 0.242 vs 0.246, R 0.476 vs 0.484) and correlates 0.984 / 0.988 with the live one (after the one-render-block offset audio clips have in the offline
render against MIDI voices, 129 samples ≈ 3 ms, existing behaviour); muted stays silent; an edit thaws. The CPU saving itself was not measured on a phone.

## Group tracks (issue #9)

`Track.kind = 'group'` (no clips, `canHoldClip` refuses everything, `setTrackKind` never makes or unmakes one) and `Track.groupId` on the tracks that play through it (one level, groups do
not nest). Pure functions in `project.ts` (tested): `groupTracks` (new group at the first member's place, Cmd/Ctrl+G = `groupSelectedTrack`), `setTrackGroup`, `ungroup` (Cmd/Ctrl+Shift+G,
`removeTrack` of a group does the same: members go back to the master), `groupMembers`, `groupOf` (a `groupId` only counts while that track exists and is a group; `repairProject` clears dead ones),
`audibleGains(project)` (replaces the per-track `audibleGain` in the mixer: a group is heard while it or one of its tracks is soloed, a track in a soloed group is heard, muting the group
silences only the group strip). **Routing** (`mixgraph.ts`): every `TrackChain` ends in a `router` gain after the fader (sends and meter tap the fader, so a member's sends stay its own);
`MixGraph.apply` points each member's router at its group's chain input, everything else at the master bus, so the group's devices, DJ filter, drive, pan, sends, fader and automation shape the sum;
live and offline render share it (so the mixdown has it; stems and Ableton audio are per track, without the group). Measured offline in Chromium: group fader 0.5 halves the peak, a muted group is
silent, a soloed member keeps the group audible and silences the rest. UI: the arrange header of a group has a diamond dot, members a coloured bar in the group's colour at the left; TrackPanel
section "Gruppe" (member: chips Keine / groups / ＋ Neue Gruppe; group: add/remove member chips, "Gruppe auflösen"); the device chain of a group has no source slot; session slots of a group are
disabled; `placeSample` refuses non-audio tracks. Ableton export: groups are listed with their tracks in `Projekt-Info.txt` (group effects are only in the reference mixdown), not written into the
`.als`. Nested groups and a "+ Gruppe" button in the add row are not done.

## Device chain (plugin slots)

`Track.devices` is the chain after the instrument/clips and before the DJ filter, drive, pan and fader:
`input -> devices -> hp -> lp -> drive -> pan -> pump -> fader`. Types: EQ, Compressor, Saturator, Echo, Reverb,
Chorus, Filter (with LFO), Limiter, Utility, Transient Shaper, Kickstart, ShaperBox. `devices.ts` is the registry (`DEVICE_DEFS`: key, range, default,
unit, how a knob shows it; `deviceParams` clamps/snaps and fills defaults, so projects stay safe), `devicemath.ts`
the pure maths (biquad responses incl. peaking/shelves = Chromium's `getFrequencyResponse` to 0.000 dB, compressor
gain computer, saturator curves, echo times), `devicenodes.ts` the Web Audio graph of each device, `devicebay.ts`
the per-track chain (`DeviceBay`: reuses nodes of unchanged devices by id so reverb tails survive adding another
device; each slot has an on/bypass crossfade). The chain is changed through `addDevice`/`removeDevice`/
`moveDevice`/`updateDevice` in `project.ts` with `updateProject(..., { reschedule: false })`; `syncMixer` applies
it to the running graph. Live and offline render use the same `MixGraph`, so exports contain the effects.
UI: `DevicePanel` (opened from TrackPanel "Geräte"): source slot (instrument for MIDI tracks, opens the Sound panel),
a card per device with live scope (`synth/DeviceScopes.tsx`) and knobs, `+ Gerät hinzufügen` browser. Each card has a preset switcher (◀ name ▶ and a list; factory presets in
`devicepresets.ts`, a preset lists only what differs from the defaults and replaces every parameter, `presetOf` recognises
the current one). Cards fold (tap the
title, "Alle einklappen"): a folded card shows `deviceSummary` in one line. The folded set is React state (a new Set per change)
with a module copy so the panel reopens as left; never mutate a module-level Set, the React compiler would not rerender.
Constraints learned the hard way:
- react-native-audio-api has **no DynamicsCompressor and no channel splitter/merger**, and `channelCount` is read-only:
  there is no true mono/width. The **compressor** is built from nodes: rectifier (WaveShaper |x|), a peak-hold loop
  through a DelayNode (128 samples, decay per pass = release), attack lowpass, WaveShaper gain curve driving a GainNode's
  `gain` param. Measured offline: gain reduction within 0.5 dB of the textbook computer, attack/release times near the
  knob values, no distortion on 55 Hz bass. A slow 1 Hz biquad as release follower does NOT work (32-bit coefficients).
- A WaveShaper's `curve` can be set **only once** in Chromium: a changed curve means a new node (`Kit.swappableShaper`).
- Filters parked "off" must be neutral: a lowpass above Nyquist is flat (`LP_OFF`), a highpass at 5 Hz.
- Not verified on a phone natively: feedback loops through DelayNodes (echo, compressor detector, chorus feedback) and
  4x oversampling on shapers are standard Web Audio; if a native build misbehaves, look there first.

## Transient Shaper, Kickstart, ShaperBox

Three more devices (pure maths in `audio/rhythmmath.ts`, tested; nodes in `devicenodes.ts`; factory presets).
- **Transient Shaper** (`transient`: Attack / Sustain −100..+100 %, Tempo, Output): a fast follower (rectifier → lowpass ~160 Hz) and a slow one (rectifier →
  `peakFollower` hold loop with ~300 ms release → lowpass ~12 Hz), both through a log waveshaper (`logCurve`), subtracted; `transientCurve` turns the dB difference
  into the VCA gain (`transientGainDb`: ±12 dB max). Two plain lowpasses fell together in the decay and saw no sustain: the slow side needs the hold. Measured
  offline on 909 kicks: Attack +100 lifts the hit 0.27 → 0.47, Sustain −100 drops the tail 0.008 → 0.002, +100 lifts it to 0.034, 0/0 is neutral.
- **Kickstart** (`kickstart`: Kurve 1 of 8, Rate, Mix) and **ShaperBox** (`shaper`: Ziel Volume / Filter / Pan, Shape incl. gates, Rate, Tiefe, Filter offen) are
  **tempo-synced**: a `DeviceNode` may have `rhythm(p, env)` / `resetRhythm()`. `MixGraph.schedulePump` calls `TrackChain.scheduleRhythm` (and the master bay) for every
  window, live and offline, also in session mode; each cycle on the bar grid (`cycleStarts`, `RATE_BARS`) gets one `setValueCurveAtTime` (98 % of the cycle so curves
  never overlap; cycles already begun are skipped); `resetPump` cancels them. Gates fade their edges over 3 % of a step (only after an off step: a fade between two on
  steps clicked). Measured offline: Kickstart Classic 1/4 at 100 % ducks the beat start to 22 %; the Trance-Gate follows its pattern; Filter Saw closes (0.054 → 0.018);
  Pan sine swings R ↔ L. Cards show `CycleScope` / `TransientScope` (`synth/DeviceScopes.tsx`).

## Live playback scheduling

`engine.play` does **not** schedule the whole arrangement: it queues pieces of `CHUNK_BARS` (4) bars (`queueSegment`), the next one when the last has less than
`LOOKAHEAD` (1.5 s) left (`tick`, one piece per tick), then loops back to the loop start or stops at `playEnd`. A piece schedules the clips and notes that **start** in it
(`scheduleWindow(..., toBar, cutBar, fresh)`: they ring on past the piece's end and are cut only at `cutBar`, the loop/arrangement end; `fresh` = the transport starts
here, so things already sounding at `fromBar` are included). Pump and automation are scheduled per piece like per loop pass. Reason: a 128-bar arrangement is ~3000 notes,
and creating all their voices at once blocked the main thread for 2.4 s on a fast machine (a phone froze or lost the sound); now play() blocks ~80 ms. Offline render
still schedules the region in one go (default `cutBar = toBar`, `fresh = true`). Checked live: drums sound across piece boundaries, a 12-bar note holds through them
and stops at its end, a loop wraps.

## Arrangement rendering (many clips)

`ClipView` (ArrangeView) is `memo` with stable handlers: the parent passes `tapClip` / `dragClip` (`useCallback`, empty deps) that look the clip and track up by
id in `latest` (a ref updated in a layout effect) and call the current `onClipTap` / `onClipDrag`. Without that every clip re-rendered on any selection change
(measured with a 136-bar built tune, ~470 clips: selecting a track took ~90 ms on a desktop CPU, 240 ms at 4x CPU throttle; now a few ms). Keep new `ClipView`
props primitive or stable, or the memo stops working. The empty project's hint is centred in the measured visible lane width (`viewportW`); it used to sit at 40 %
of the whole timeline width, off screen.

## Piano roll dragging

A selected note gets a move area and a length grip (`noteHitAreas`, `src/lib/noteDrag.ts`): the move area is
the note, the grip sits behind its end (inside for long notes and notes at the clip end) so even a single
16th (24 px) can be grabbed in its middle. Drags use the shared `useDrag` (`src/ui/drag.ts`, `touchAction:
none`); the grid's ScrollView is disabled only while a drag runs, so swiping empty cells still scrolls.
Every move is computed from the notes at gesture start (no accumulated error), and the whole drag is one undo
step: `recordHistory()` once, then `updateProject(..., { record: false })`; a drag that ends where it began
discards its step (`discardLastHistory`). Auto-scroll: while a drag runs, a 16 ms ticker scrolls the grid when
the finger is within `EDGE_ZONE` of the visible edge (`edgeScrollSpeed`, up to 900 px/s) and re-applies the
drag with the distance scrolled so far, so the note stays under the finger even when it holds still. The grid's
offset is tracked in a ref (`onScroll` is ignored mid-drag). react-native-web logs the dev-only warning
"ScrollView doesn't take rejection well" during drags; it is harmless (the responder refuses to hand over).

## Piano roll ideas and MIDI tools (Ableton 12 MIDI Tools style)

Karl: "upgrade the piano roll and MIDI generation to get better MIDIs and ideas". Pure `lib/noteTools.ts` (tested): scale helpers (`degreeOf`/`degreeToPitch`, `scaleStep`,
`nearestInScale`, `fitToScale`), transformations on the whole clip (`variation` = a share of notes a scale step up/down, a 16th later or repeated, downbeats kept as anchors,
seeded; `answer` = bars 2/4 answer 1/3 a scale step lower ending on the root; `fillEnding` = 16th burst on the last beat of every 4th bar; `reverseNotes`, `invertNotes` (mirror
in scale steps around the first note), `doubleTime`/`halfTime`, `grooveVelocity`, `legato`/`staccato`, `addOctave`, `chordify` (third + fifth in key)), and generators (`euclid`,
`euclidRiff`: root/octave/fifth cycles on a Euclid rhythm with a fill). Everything goes through `tidy` (inside the clip, no doubles). Piano roll (`PianoRollPanel`): toolbar
"✦ 4 Ideen" (the chosen style, four seeds), "✦ Varianten" (variations of the clip), "✦ Euclid" (melodic tracks): four idea cards with a note sketch (`sketch`); a tap puts the
idea on the clip (one undo step) and plays, "Original" restores the notes from before the first try, "Behalten"/"Schließen" closes. Section "MIDI-Werkzeuge" (pitch tools only on
melodic tracks, not on samplers/909). Melodic tracks show the project key in the grid like Live's scale mode (root row lit lime, out-of-key rows darker). Checked in Chromium
(1440 × 900): ideas, Spiegeln, Fill, Akkorde (48 → 147 notes), Euclid. **Not heard**.

## Automation

`Track.automation` holds at most one curve (`AutomationLane`: `param` filter / drive / reverb / delay / pan / volume, `points` of `{bar, value}` in the parameter's own
range, linear between points, held before the first and after the last). Pure maths in `lib/automation.ts` (`laneValue`, `sampleLane`, `withPoint`, `setLane`, shapes
`ramp`/`throwAt`, tested). The engine drives it from `MixGraph.scheduleAutomation`, called from `schedulePump` (so with every window: live arrangement and offline render;
session mode passes `automation=false`): the curve is sampled every 1/16 bar, a `setValueAtTime` first and `linearRampToValueAtTime` after. While a lane drives a
parameter, `TrackChain.apply` leaves that parameter alone (`automated`), and `resetPump`/`resetAutomation` cancels the events and re-applies the track's own values.
The filter lane goes through `djFilter`, so it keeps the DJ filter's curve. Measured offline: volume fade linear, a filter close halves the zero-crossing rate every
couple of bars, a reverb lane stays dry until its point. UI `AutomationPanel` (TrackPanel "Automation"): parameter chips, a graph of 16/32/64/128 bars (no scrolling:
the buttons move the window), tap = new point, drag = move (one undo step), buttons nudge/delete, shapes for the visible window. Same curve component (`AutomationCurve`) is used in the arrange view: the "A" button of a track header opens a lane under the track (`LaneRow`, `LANE_H`, all bars at the arrangement's zoom; tap the lane header to cycle the parameter), like Ableton.
**Copy automation** (AutomationPanel "Kopieren"): `copyRange(points, from, to, at)` repeats the visible window right after itself (edges interpolated, replaces what was there), `copyAutomation(from, to)` copies all lanes onto another track (device knob lanes go to the device of the same type in the target, others are skipped); `copyDevices` brings the knob lanes of the copied devices along. The `volume` lane is a multiplier of the track's fader (0..1), so the mixer fader keeps working under a fade.
**Automation mode and draw mode (Live's A and B)**: `state.autoMode` (key A, the curve icon in the BottomBar, Ansicht menu) draws each track's curve over its own clips
(`TrackCurve` in `ArrangeView`, `AutomationCurve overlay`): touches edit the curve instead of the clips, the parameter is the open lane's, else the first lane with points,
else volume; the header's "A" button (and the chip on wide screens) cycles it. `state.drawMode` (B or Cmd+B, pencil in the BottomBar, "✎ Zeichnen" in the sheet) makes a drag
draw the line freehand: pure `drawStroke` (automation.ts, tested) replaces the curve over the bars the finger crossed, one point per `drawStep(px per bar)` (1/16 bar zoomed in,
coarser zoomed out), fills gaps of a fast finger, keeps the old curve outside (anchor points right before/after) and drops collinear points (`simplifyLane`). One undo step
per stroke. A double tap on a point deletes it. On touch, automation mode takes the swipes over the tracks (scroll with the ruler/headers or leave the mode).
**Device knobs** are automatable too: lane `param` = `dev:<deviceId>:<paramKey>` (`deviceAutoParams`, `parseDeviceParam`, `paramDef` gives label/range/readout for
any param), values are the **knob position 0..1** (`knobPosition`/`knobValue` through `knobMath`, so frequency sweeps move like the log knob). `MixGraph.scheduleAutomation`
groups the lanes of one device and sends one `Slot.automate` per moment (otherwise lanes would overwrite each other); `setParam` in `devicenodes.ts` takes the env with
`at`/`ramp`/`touched` and schedules instead of gliding; an automated slot ignores `apply` updates until `resetAutomation` cancels the touched params. Measured offline: an EQ
high-cut lane closing over 8 bars cuts hats' zero crossings 13k → 0.8k, a second lane on the same EQ (low-cut opening) works at the same time. Switches and pickers are not
automatable. The arrange lane header cycles track params, then device knobs; the sheet lists device knobs as their own chips.

## Multi-selection and Consolidate (Cmd/Ctrl+J)

Clip selection is `selectedClipId` (primary) plus `extraClipIds` (valid only while `extraHead` is still the primary one, so stale extras never leak); read it through
`selectedClipIds()`, set it with `setClipSelection(primary, extras)`. **Never select the array itself in a hook** (`useStore(st => selectedClipIds(st))` returns a new array each time
and loops forever): select a joined string or a length. Add/remove: Shift/Cmd/Ctrl-click, or the check button in the bottom bar (`multiSelect` mode, for touch); Ctrl/Cmd+A selects all clips of the
track (`selectAllClipsOfTrack`); Delete removes all selected. Move (drag or arrow keys), edge trims, duplicate (copies as a block right after the selection) and split (every selected clip under the playhead) act on the whole selection through `lib/clipgroup.ts` (pure, tested: `groupEdit` + `applyGroupEdit`; the group changes tracks only if every clip fits a track of its kind, never moves before bar 1). The press that ends a drag is ignored for 350 ms (`dragEndedAt`), or it would shrink the selection to the dragged clip. `consolidateSelectedClip` (`actions.ts`, pure parts in `lib/consolidate.ts`: `consolidateGroups`, `contiguousRun`, `mergeMidiClips`):
one selected clip = it plus the clips touching it; several = per track the range from the first to the last selected clip with everything in between (gaps = silence).
MIDI: notes merged (each cut at its own clip's end). Audio: rendered with `renderWav` on a bare copy of the track (no fx/devices/automation, volume 1; clip gain, fades and
looping included) into a new sample `cons:<id>` (bpm = project bpm, folder "Konsolidiert"); one undo step. Shortcut in `useShortcuts` (App.tsx), button in the clip sheet.

**Clip mute** (Live's "Deactivate clip"): `Clip.muted`, toggled by key 0, the speaker button in the BottomBar or the clip sheet, for the whole selection
(`toggleClipsMuted` in project.ts, tested: a mixed selection is muted, an all-muted one unmuted). `scheduleWindow` skips muted clips (live and export), the sidechain ignores
them, consolidate drops their notes. Shown grey with "⊘". Measured offline: the export of a muted clip is silent.

## Markers, clipboard, rubber band, master bus, meters

- **Playhead taps** (issue #12): a tap on the ruler, a lane or a clip sets the playhead to the nearest `cursorGrid(zoom)` step (`timing.ts`, tested; 1 bar zoomed out, down to 1/16 bar zoomed in) via `snapBars`, not `Math.floor` to the bar line on the tap's left, so the lime line sits under the finger.
- **Markers** (`project.markers`, pure `lib/markers.ts`): a strip under the ruler (`MARKER_H`); tap = jump, double tap / long press on a marker, the "✎" button next to "+ Marker" or Bearbeiten → "Marker umbenennen / löschen …" = `MarkersPanel` (rename/nudge/delete),
  long press on the empty strip or "+ Marker" in the corner = new marker. The arranger names its sections as markers (`withMarkers`).
- **Clipboard** (`clipgroup.ts`: `copyClips`/`pasteClips`/`clipsSpan`/`clipsInRange`): Ctrl/Cmd+C/V paste at the playhead, the block's top on the selected track if every
  clip fits; Ctrl/Cmd+L or a quick double tap on a clip = loop region on the selection (`loopSelection`). Buttons for touch in the clip sheet.
- **Rubber band** in `ArrangeView`: a `PanResponder` on the timeline content (bubbling `onMoveShouldSetPanResponder`, so clips and their drags win), on with a mouse
  (`FINE_POINTER`) or in multi-select mode (on touch it would block scrolling otherwise); rows are mapped with the open automation lanes counted (`rowAt`).
- **Copy a device chain**: `copyDevices(project, fromId, toId, 'append' | 'replace')` (project.ts, tested; track or `MASTER_ID` on either side, fresh device ids, settings and on/off kept, capped at MAX_DEVICES, the devices' knob automation lanes come along). UI: `DevicePanel` chip "Kette kopieren auf …" with Anhängen/Ersetzen and one chip per other track (and Master); one undo step.
- **Master bus**: `project.master.devices`, `MixGraph` routes every chain and return into `bus` → `masterBay` (a `DeviceBay`) → the limiter; the device functions in
  `project.ts` take `MASTER_ID`, `DevicePanel` shows the master when `devicesFor === 'master'` (no source slot, no Splice). Measured: a master EQ lowpass at 400 Hz cuts
  hats' zero crossings 15x, bypassed it is transparent.
- **Track meters**: `MixGraph.meter(trackId)` (an analyser after the fader, live context only, made on first use), `engine.trackPeak`, `StripMeter` in the mixer.
- **Sidechain**: `fx.pumpFrom` (a track id) makes the pump duck on that track's kick hits instead of every beat (`lib/sidechain.ts`: `pumpHits` = the 909 kit's
  C1 notes, or every note of a kick/sample instrument; falls back to every beat when the source is gone; `sidechainSources` for the TrackPanel chips "Pumpt auf").
  The arranger points the bass/lead/pad pump at its 909 drums. Measured offline: with kicks on beats 1 and 3 only those beats duck.
- **Export for Ableton Live** (Karl: import the project into Ableton "and use Ableton plugins instead of mine"; he has Live 12): Datei → "Für Ableton exportieren" / ExportPanel "Für Ableton Live" = `exportForAbleton` (actions.ts) + pure `lib/abletonExport.ts` + `lib/als/` (all tested). One ZIP with a **Live project folder** "<name> Project": the Live set `<name>.als`, `Samples/Imported/NN <track>.wav` (the audio of each audio track as **one dry WAV** from bar 1 to the end: `fx`, devices, automation, fader and the master chain stripped; clip gain, fades, looping and the warp to the project tempo stay), one `.mid` per MIDI track in `MIDI/` (`midiTrackNotes`), **every MIDI track also as an audio track "<name> (Audio)"** (a dry render of its LOOPVX instrument, so the set sounds like the song before an instrument is chosen; `renderDry`), **the samples of samplers** in `Samples/Sampler/` (Karl's sampler tracks with an industrial kick, hihat, snare; a plain sampler (not a slicer) is written into the set as a **Simpler** playing that file, see "Live devices" below), `Referenz Mixdown.wav` (with all effects, to compare), `Projekt-Info.txt` (tempo, key, markers, fader dB, pan, instrument, track effects/devices with the closest Live device, `LIVE_DEVICE`) and `LIES MICH.txt`. Whole arrangement, not the loop. **The .als** (`als/liveSet.ts`, gzip + XML): built by filling **templates cut from a real Live 12.3.7 set of Karl's** (`als/templates.ts`, generated once from his MELOS.als with devices, clips, plugins and personal values stripped: skeleton, the two return tracks A-Reverb / B-Delay, an audio track, a MIDI track, an audio clip, a MIDI clip; `{{PLACEHOLDERS}}`), so the structure is Live's own (checked: same element tree as his file, only `Locator` is written from memory). Unique ids: every automation/modulation target and pointee gets a fresh id from `ALS_BASE_POINTEE` (31576) upward, `NextPointeeId` is set above them. Time is in **beats** (bars x 4). Audio clips are **pieces of the one WAV** (`audioRegions`: clip `LoopStart/LoopEnd` = its place in the file because the file starts on bar 1, `OutMarker` = file length, `LoopOn` false; Live allows no overlap, so an earlier clip ends where the next starts), warped with `WarpMode` 3 (Re-Pitch) and two warp markers at the project tempo, so it plays 1:1. MIDI clips (`midiRegions`) carry their notes per pitch (`keyTracksXml`, beats relative to the clip); MIDI tracks have **no instrument** (his plugins were stripped). Mixer: volume = track volume (linear gain, same scale as Live's), pan = `fx.pan`, sends = `fx.reverb` / `fx.delay` into the two returns; colours from `liveColor`. **Live devices** (issue #14): `als/devices.ts` (tested) writes LOOPVX devices as Live's own: EQ → EQ Eight (low cut 12 dB, low shelf, two bells, high shelf, high cut 12 dB on bands 1-6, a band only on when it does something), Compressor → Compressor (threshold as a linear level, range 0..-30 dB; makeup = Live's auto makeup switch, the output gain's unit in the file is unclear), Saturator → Saturator (drive, output ≤ 0 dB, mix; the type stays Live's default, colour off), Echo → Echo (a **free time** in seconds at the project tempo: the file's sync-mode values are ambiguous; feedback, filter, mix; ping-pong not set), Reverb → Reverb (decay = size, predelay, the low/high cut as Live's input band, dry/wet), Filter → Auto Filter (type, cutoff, resonance, LFO amount/rate), Utility → Utility (gain, balance, phase); `liveChain` numbers the device ids per chain and returns what it skipped (Transient, Kickstart, ShaperBox, Chorus, Limiter: no template in Karl's sets; Meter, Splice: nothing to carry). `simplerXml`: root key, tune (semitones + cents), level, One-Shot (`PlaybackMode` 1) or note length (0), amp ADSR, the filter only when the cutoff is below 15 kHz; frames/rate of the file from `audioFileInfo` (WAV chunks read, others estimated from the duration). Templates in `als/deviceTemplates.ts` were **cut by a script from Karl's "Gabber Sep" set (Live 12.3.7)**: whitespace removed, his MIDI mappings (`KeyMidi`), preset references and browser paths stripped, sample path and ids made placeholders; the filled devices have the same element tree as the originals (checked in Python, the return Reverb from MELOS too). Placement: an audio track carries its chain on the dry track; a sampler MIDI track carries Simpler + chain and its "(Audio)" render is switched off; other MIDI tracks (synth, drums) keep no instrument and the chain goes on their "(Audio)" track; the master chain goes on Live's main track (`masterDevices`, skeleton placeholder `{{MASTERDEVICES}}`); wet tracks get none. Device ids inside are renumbered with the rest of the set (`Ids.renumber`). `Projekt-Info.txt` says per device "im Set als …, Regler übernommen" or "nicht übersetzt, selbst einsetzen: …" (`deviceHint`). Enum values written (EQ Eight Mode 1/2/3/5/6, Auto Filter type 0-2, Simpler filter type, PlaybackMode) follow the values in his files, not a documentation. **Never opened in Live.** Sample references use `RelativePathType` 3 with the relative path also as `Path` and `OriginalCrc` 0. **Robust and light** (Karl: "Dance With Me, Move With Me #3 AI (Kopie)" would not export, most likely a clip whose sample audio was missing on this device or too much memory): each track is rendered in its own try/catch, a track that fails (e.g. "Sample nicht in der Library") is left out and listed under "NICHT EXPORTIERT / PROBLEME" in `Projekt-Info.txt` and the toast instead of stopping the export; the WAVs are written **once** (the earlier duplicate `Audio/` copies were dropped) and the ZIP is built in chunks without compression (`ZipParts`, `saveParts`: the browser makes a Blob from the chunks). **Wet and dry** (Karl: "all tracks as wet and dry export if plugins were used"): the audio in `Samples/Imported` is the **dry** render. A track with LOOPVX effects (`hasEffects`: a device that is on, DJ filter, drive, reverb/delay send, pump, automation; a pan alone does not count) gets a second **wet** file "NN <name> wet.wav" (MIDI tracks: "NN <name> Audio wet.wav") rendered by `wetProject`: effects, sends, pump and automation stay, **fader and pan are stripped** (Live's mixer carries them), and a sidechain source (`fx.pumpFrom`) is kept in the render at volume 0 so the pump ducks on its hits instead of every beat. In the set the wet track "<name> (wet)" sits behind the dry one, **switched off** (`AlsTrack.muted` → the mixer's `On` = false), pan 0 and no sends (they are in the audio); `Projekt-Info.txt` names the wet file. The master chain is not in either file (it is in the reference mixdown). Checked in Chromium: 3 tracks, only the track with reverb/EQ/pump got a wet file and a switched-off wet track in the .als. **Progress card** (Karl: "a progress bar like in Ableton, 0 to 100 %"): `startProgress` (lib/exportProgressRun.ts; the pure math `progressValue`/`percentText` is in lib/exportProgress.ts, tested, kept free of the store so jest can load it) fills `state.exportProgress`, `ExportProgressCard` (mounted in `App.tsx` above the bottom bar) shows the job, the step ("Spur 3 von 6: Loop 1"), a lime bar and the percent; `step()` names the work that starts and yields once so the screen repaints before the heavy render, `advance(weight)` counts it (one per track, the reference mixdown ~0.6 per track, writing 0.5), `finish()` shows 100 % "Fertig" for 4 s (tap closes), `fail()` hides it. Used by the Ableton export and the stems export. Checked in Chromium: 0, 9, 19, 29, 39, 49, 59, 100 % for six tracks. **Never opened in Ableton** (only checked in Chromium and with Python's XML parser): if Live refuses the set or reports missing files, send the message and look at `Locator`, the `FileRef` and the clip loop values first.
- **Share the mixdown** (ExportPanel "Teilen"): `renderMixdown` then `shareMixdown` (Web Share API with files; native: the share sheet of `saveFile`). Browsers only open the
  sheet inside a fresh tap, so on web the render runs on the first tap and "Jetzt teilen" shares on the second; without file sharing it downloads instead.

## Arranger

`lib/arranger.ts` (pure, tested) lays out a whole track on the project: `sectionsFor(64|128)` = intro, build-up, drop, break, build-up 2, drop 2, outro; `roleOf(track)` reads
drums (kit909) / bass / lead / pad (MIDI, from the preset category or the name) and kickLoop / topLoop / synthLoop / vocal (audio, from the category); `SPANS` says in which
fraction of which section a role plays; MIDI roles get `generatePattern` clips (project key, scale and progression, so everything fits; the drums a snare roll in the last
bar of a build and a crash on each drop; no 909 kick when a kick loop carries it), audio roles the best library sample (`candidates`: category, ±8 BPM, `keysFit`, nearest
tempo first, one of the best three picked by the seed) looped over the whole span. `automationFor` adds filter openings, a reverb throw before each drop, drive build-ups on the
bass and a fade-out; bass/lead/pad get a pump when they have none. Missing roles are added as MIDI tracks (909 Drums, Rumble Bass, Lead, Pad with tuned faders). It **replaces** the
clips (undoable). Rule based with seeded randomness. **AI plan (Gemini)**: the sheet's text field sends the text, tempo, key, track roles and fitting
library counts to `api/arrange.ts` (`GEMINI_API_KEY`, model `GEMINI_MODEL` or `gemini-3.6-flash`, on 429/5xx one retry and a lighter `GEMINI_FALLBACK_MODEL` (`gemini-3.5-flash-lite`), JSON answer, `extractJson`); the model only picks the structure
(sections with bars and `mute` roles, names = markers), styles (bass/lead/drop drums), roles to add, automation on/off, optional tempo/key and a German summary.
`lib/arrangePlan.ts` (`parsePlan`, tested) checks every field (bars snap to 4, 4..64, total <= 256, needs a drop, keys normalised) and `planSections` turns it into
`ArrangeOptions.sections` (a second drop/build plays as drop2/build2); the notes and clips are still built by the rules. Never tested against the real Gemini API
(no key in the sandbox; tests and the browser check use mocks). **Effect sounds** (`plan.fx`, `FxHit` in arranger.ts): a one-off sound (impact, riser, downlifter, crash, other) from the library on its **own audio track** at one bar
("Impact FX bei Takt 65"). The plan holds `bar` as the 1-based ruler number (`parseFx` makes it 0-based), a track name, `search` words and optionally a library sample name.
`findFxSample` (tested) takes a named sample (loose name match; `keepNamedSamples` drops any name the user did not type himself, models invent names), else scores the **user's search words** (the first counts most; the kind's own `FX_WORDS` only when there are no search words, so nothing unrelated is ever picked, no match = not found) as whole words against name and folder ("impact" finds "SSE Impact Shot 3" in "06 Impact Shots"), prefers short
one-shots for hits, vocals only left out of the fallback by the kind's words (the import's category is a guess: Karl's "Impact Shots" came in as vocals, so **the user's words search all categories**), picks among equally good matches with the seed. `withUserWords` puts the words of the user's own sentence that occur in sample names/folders (`userSearchWords`, rarest first, stop words and 2-letter words out) in front of the model's search words, because a lite model returns useless search words; for single additions the panel shows only what the app really did (the model's summary may promise more). The clip is as long as the sample (`sampleLengthBars`), an existing track of the same name is
reused and re-rolling replaces only the clip at that bar. No match = `fxMissing`, shown in red with the hint to name the sample in the text. **Key and loop length for effects** (`FxHit.key`, `FxHit.length` up to 128 bars): "Screech Synth in key Fmin bei Takt 97 und loope 32 Takte" is an audio sample from the library (not a MIDI synth: Karl wants his own sample), looped over `length` bars; `keyFromPrompt`/`withPromptKey` read the key from the text, `isKeyWord` keeps key names ("fmin") out of the search words (a vocal named "..._Fmin" was picked because only the key matched), and `findFxSample` drops samples known to be in another key (`keyPitch`), prefers the key, and matches the category word too ("synth"). **Drive fallback** (`lib/fxDrive.ts` + pure `fxPick.ts`, tested with Karl's real file names): whole-Drive search needed `drive.readonly` and is gone. `pickDriveFile` (pure, tested) still holds the name-matching rules. **Sources** (chips "Sounds aus: Library / Google Drive / Splice" in `ArrangerPanel`, `FxSources`, kept while the app runs, default Library only; the Drive chip is off and, when switched on, only explains that Drive is not searched; Splice web only and off by default): `fetchMissingFx` serves each effect from the library, then Splice (search, `pickSpliceResult`, **confirm before the credit is spent**, `downloadFromSplice`). With the library off only what Splice supplied this run is offered to `arrange`. Splice not connected, or the Drive chip left on, shows a note under the result. `parseSampleName` reads keys in brackets ("(F)", "(C#)"). `plan.notes` = what the text asked
for that the plan cannot express ("Nicht umgesetzt" in the panel), so the model cannot pretend; `requestPlan` also sends up to 120 sample names (effect-like first) and the
server prompt demands German texts (`summary`, `notes`) and low temperature; the model that answered is shown (the lite fallback gives noticeably worse plans). UI `ArrangerPanel` (FAB
"Arrangement" next to "AI Vocals") is **AI only**: the plan-less default (fixed 64/128 shape, "Arrangement erzeugen" without a text) was removed from the UI at Karl's request;
**One step** at Karl's request: the text goes to Gemini and the plan is applied at once ("Ausführen"; no separate "plan" step, no plan list, no option chips). The plan has a `scope`:
`fx_only` (single additions such as "Impact FX bei Takt 65 auf neuer Spur": only `placeFx` runs via `ArrangeOptions.fxOnly`, nothing else of the project is touched: no clips replaced,
no tracks added, no markers/loop/tempo change, no confirm) or `full` (a whole arrangement; if clips exist the app first asks "Vorhandene Clips ersetzen?" with the AI's summary).
The prompt says "when in doubt fx_only"; `parsePlan` turns an `fx_only` answer into a plan without structure (and rejects it when it has no usable effect). In `full` plans new
tracks come only from `addRoles` and automation only when `plan.automation` is true: **what the plan does not mention is not done**. After a run the panel offers "Anderes Ergebnis"
(`Anderes Sample` for fx_only; same plan, new seed, no AI call) and "Anhören"; everything is one undo step. **Own material** (Karl: "momentan nicht brauchbar": the arranger threw his loops away and put random library samples / generated patterns on his tracks): a track's
first playing clip (`ownMaterial`) is now repeated (`tile`, copies at its own length, offset/gain kept) over the sections its role plays in; only empty tracks get a library sample
or a generated pattern. Tracks without a category are read from their name; sampler / synth-kick / noise MIDI tracks with notes play as kickLoop or topLoop. The request tells
Gemini what is on each track ("own loop \"<name>\"", "own MIDI pattern", "empty") and the prompt makes the plan about **when** each loop plays (mute per section, no extra
roles the loops already cover). The confirm reads "Arrangement neu verteilen?". **One-shots and key** (Karl, with a screenshot: "the kick does not hit on the one, it runs like 16ths, it plays a clap instead of a hat, the MIDI melody is
not in key"): an audio clip loops its sample over its whole length, so a one-shot (a "PUNCH" kick, a "CLAP_SHOT") on a 32-bar clip repeated at its own off-grid length. `lib/oneShots.ts`
(tested): `isOneShot` (name: shot / one shot / hit / single, "loop" wins; else shorter than 3/4 bar), `drumHitOf` (kick / clap / hat from the name, else the track), `hitClips` = one clip per
hit on `HIT_GRID` (kick every beat from the one, clap on 2 and 4, hat on the off-beats), each as long as the sample and never past the next hit. The arranger uses it for kickLoop/topLoop
tracks (own material and library picks); library picks take loops first, a top track takes a hat one-shot before a clap. `prepareArrange` (`lib/arrangePrep.ts`, runs before the pure
`arrange` in `ArrangerPanel`) decodes the own and candidate samples for their `duration`, and when the plan names no key it takes the key of the user's synth loop
(`materialKey`: from its name; else `detectKey`, `audio/keyDetect.ts`, tested on synthetic chords: chromagram 60 Hz–2 kHz + Krumhansl-Kessler profiles, null for drums/noise or a tie)
and sets the project key, so the generated MIDI parts play in it (the toast says where the key came from). Not run on Karl's real PYREZ samples (not in the sandbox). `arrange()` itself still works without `sections` (default `sectionsFor(128)`), tests rely on it. Offline renders: the three added tracks come out at peaks 0.5 / 0.2 / 0.3 and the drop at 0.55 on the master.

**"No kick and nothing in key"** (Karl, screenshot of "Ai tune #1", F minor: "Kick + Bass" played "Aufnahme 18.10. 22:36", the synth loop was "…_AMin", the vocal
"…_D#Min"). Causes and fixes: (1) `parseKey` (timing.ts) only knew a lower-case quality, so PYREZ names ("AMin", "D#Min", "FMAJ") had **no key** and `keysFit` let them
through as "fits everything"; the quality is now read in any case (a lone capital "M" stays unread: major or minor is unclear), and `boot` fills the key of stored samples
that lack one from their name once (`withNameKeys`, libraryFilter.ts, stored with `updatedAt` so the sync carries it). (2) A take recorded onto a track gets that track's
category and the project tempo, so a take on "Kick + Bass" was a "kick loop": recordings (`isRecording`: `rec:` id or folder "Aufnahmen") are never `candidates`, and
`ownMaterial` of an audio kick/top track ignores take clips (the track gets a library kick; the builder replaces such a track in place). (3) `requestPlan` drops the
plan's `key`/`bpm` unless the text asks for one (`keyFromPrompt`, "tonart"/"key", "bpm"/"tempo"): the model's own suggestion beat the key of the user's loops.
`prepareArrange` measures the key (`detectKey`) of the first melodic candidates (synth, vocal) whose name gives none, for that run. Own loops in another key stay (the
user's choice) but are named: `offKeyLoops` → `ArrangeResult.offKey`, red line in the panel and the toast. Checked in Chromium with Karl's file names (no audio): keys filled
at boot, Kick + Bass got the PYREZ kick loop instead of the take, synth FMin (not AMin), vocal CMin (not D#Min), the model's "150 BPM" ignored.

**Sound kit first** (Karl's "Projekt 13": "you took some stem kick but its many parts empty, and its hardtekk not techno, for the fx you took two vocals, nothing is in
tune, the synth is also some part empty"): the arranger used to pick every part on its own from the whole library. Now `lib/kit.ts` (pure, tested) + `kitRun.ts` choose **one
kit** before anything is laid out (`ArrangerPanel.apply`, and top loop + vocal + key in `buildTune`):
- **Only material** (`isMaterial`): never stems/splits (folder "Stems Export", " - Drums." names, `split*:`/`kickedit:`), AI vocals and spoken voices (`vocal:`, "AI Vocals", "Stimme …"),
  takes, frozen/consolidated renders, shared copies, names with tutorial / full mix / original mix / mixdown. `candidates` and `findFxSample` use it too (the riser and impact were AI vocals).
- **Real loops**: ≤ 16 bars (`MAX_LOOP_BARS`, a longer file is a song part with its own empty bars), ±6 BPM, and on the decoded audio no empty bars (`hasEmptyBars`: a quarter or more of
  the bars under 15 % of the loop's loud level); a part that fails is skipped and the kit chosen again (`prepareKit`, up to 6 rounds, the result lists "Aussortiert: …").
- **One key**: every synth loop near the tempo is tried as the centre; its key (or the key the text asks for / the user's own loops have) is the kit's key, the vocal must fit it
  (`keysFit`), keys missing in the name are measured; the project key becomes the kit's (`kitKey`), so generated MIDI parts play in it too.
- **One pack**: parts from the synth's pack (`packOf` = top folder) score higher, style words of the text count, other genres (hardtekk, hardstyle, psy, house …) lose.
- **Swap a part** ("Kick / Top Loop / Synth / Vocal tauschen" under the result): same plan, the other parts **and the key** kept (`swapOptions`); no alternative = a toast, a swap that
  only finds rejected loops keeps the old part. With a kit the arranger takes **only** the kit's sample for an empty audio track (no fallback to unchecked candidates).
- **Another result / swap start from the project before the AI laid it out** (`base` ref in ArrangerPanel): from the arranged project the last picks counted as own material and were
  only repeated.
- `FX_SYNONYMS` (arranger.ts): the user's words are searched together with the pack names of the same sound (riser ↔ uplifter, impact ↔ boom/downhit/slam), so "riser" finds
  "SMPL_HBVC_160_FX_Uplifter". Checked in Chromium with uploaded synthetic files named like Karl's (a 64-bar "Hardtekk Tutorial - Drums" stem with empty parts, an AI vocal "Stimme
  PSP Money – Fierce female rave impact", PYREZ synth loops in CMaj / CMin with empty bars / CMin, a CMin vocal, a kick loop, a percussion loop, an impact, an uplifter): kit = PYREZ
  kick, percussion, the full CMin synth, the CMin vocal, project key C minor, the gappy loop listed as left out, riser = the uplifter, impact = the RY impact; swapping synth or vocal says
  there is no other one in C minor. **Not heard**: the app cannot listen; it measures.

**Arrangement moves like Karl's sets** (`playRanges` in arranger.ts, tested): kick loop and bass stop **one bar before every drop** (the pre-drop gap), and a vocal in a drop
plays as **4-bar chops at the start of every 8-bar phrase** (his vocal hook chops) instead of one loop running through; the break keeps the whole phrase. "Ausführen" now also
gets the transitions of "Track bauen" (`transitionFx` in trackBuildRun.ts: impact on each drop, uplifter + snare build ending on it, from the library's material by name), except
kinds the AI plan already places. Checked in Chromium with the Projekt-13 files: kick 1+16, 17+15 (gap at bar 32), 33+32 …; vocal 41+4, 49+4 in drop 1, 69+12 in the break.

## Karl's rules for the arranger (kick, bass, automation, melody)

Karl: "for the kick take only finished kick samples, I need no bass or rumble track, it is all in my kick samples; the MIDI melody and arp must be better; do no automation yourself, you can't do that well."
- **No bass or rumble track**: `MISSING` (arranger.ts) has no bass, `ADDABLE` (arrangePlan.ts) no `bass`, "Track bauen" has no Low End chip and `buildSkeleton` makes no `low` slot (a bass the user made himself is still kept and arranged, `ownBass`). The server prompt (`api/arrange.ts`) says so too.
- **Kick = a finished kick sample**: the "Kick" track of the skeleton is an empty audio track; the arranger fills it with the kit's kick (`kit.ts`: a kick **loop** scores +3 over a one-shot, so Karl's kick + rumble + bass loops win) or the best library kick; with no kick sample it stays empty and says "Keine Kick in der Library" (no synthetic or 909 kick any more).
- **No automation**: `arrange()` has no `automation` option and `automationFor` is gone; `parsePlan` always gives `automation: false`. Mix & Master only sets faders and the master chain, no lanes. Existing lanes the user draws are untouched.
- **Melody** (`melody.ts`, tested for key, range, repetition): **`raveHook`** (style `hook`, "Rave-Hook", the default lead) is modelled on **Karl's own example loops** (Drive folder with 100 MIDI files of a 160 BPM pack, `SMPL_HBVC_160_Music_Loop_*.mid`; 13 read in detail with a small Python parser): a hard techno hook is a **riff**, not a melody: one to three pitches, mostly the root, a rhythm that repeats every bar, a 4-bar phrase that repeats, and a fill (a burst of 16ths) in the last bar. Shapes (`hookBars`, now eleven): `pedal` (a root hit or two per bar, a colour tone in bar 3, a burst in bar 4: Bounce_Em, Violent_Am, NFS_F, Rave_Whistle), `gallop` (high octave 0-2-3 then low 8-10-11: Stradalox_F), `pairs` (16th pairs on 1-2, 5-6, 8-9 over third, root, fifth, then flat sixth and a held root, bar 2 an octave up: Macanvil_Gm), `descend` (third-second-root, then root bursts: Missed_Call_F#m), `acid` (root and third/fourth on 0-2-6-8-9-10-12: Acid_Rave_Em). The colour accent is the flat second **only in the Phrygian scale** (Karl's Namel_Am, Bounce_Em use it: set the project scale to "Phrygisch"), else the flat seventh/sixth; from bar 5 the riff may sit an octave higher (Namel_Am). **`rollArp`** (style `rollarp`, "Rolling Arp", used in builds): 16ths with the root bouncing against octave and fifth, accents on 3+3+2, a few gated steps, a run up in the last beat of every fourth bar (not from his files). The arranger gives a hook/rollarp lead the **same seed in every section**, so the drops all play the same hook (`hookSeed` in `clipsFor`); `styleFor` plays `rollarp` in builds and `hook` elsewhere; `leadStyleFor` = hook (rave for stab sounds). Presets: hook → `ht-rave-lead`, rollarp → `arp-pluck`. **Not heard**: by his examples, rules and tests, not by ear. Later folders of Karl's: **EvoSounds Hard Dance MIDI** (146-150 BPM, 4 files) gave `tresillo` (root low and high, third, second on 0-3-6-9-10-13-14), `step` (root, root, second, third, root + a tail note) and `anthem` (root, fifth, flat sixth, fourth, fifth, fourth, bar 2 climbs to the seventh); **PSP Signature synth loops** (011, 024) gave `pulse` (one pitch gated in 16ths, the second four bars an octave **down**, `half: -12`); **PSP Signature Screech Loops** (5 files) gave **`screechLine`** (style `screech`, "Screech-Linie"): ONE long root note, starting at step 6 or 8, holding 8-28 steps, back every two bars, high (root +12), with an octave pickup, or low (root -24); `leadStyleFor` gives it to every `*screech*` sound. **Popular tunes' leads** (Ferry Corsten, Mauro Picotto, Alice DJ, DJ Jean: "don't copy, inspiration only") were read for **statistics only** (onset steps, interval sizes, repeated notes, note lengths), never reproduced: `offbeat` (repeated pitch on the offbeat 8ths 2-6-10-14, a slow step every bar), `leap` (8th-grid zigzag root/octave/third) and `walk` (stepwise 8ths around the fifth, a long note at every phrase end) are original. More shapes can be added from the other ~85 files of the first folder.

## Schranz (Karl's playlist "Best Schranz 2026")

Karl: "check my playlist and train the MIDI generator so I get such melodies, the arranger should build such tunes, and the vocals too (ElevenLabs)". The playlist (Vlace, KSN, Skryption,
BLACKWORKS, HELLBOUND!, YITRAX, TRIPTYKH, DREY, AKREP6 …: neo-Schranz, many reworks of trance/pop classics, Baile influences) could not be fetched (open.spotify.com blocked, the
Spotify tool has no playlist read); it came as screenshots. Nothing was listened to or copied: the style was turned into rules. Melody (`melody.ts`, tested in `schranz.test.ts`):
`schranzRiff` (style `schranz`, "Schranz-Riff": a one-bar riff on the off-16ths, never on the beat, mostly the root with one octave hit, the tension tone (b2 in Phrygian, else the
fourth) on the last hit of bars 2 and 4, bar 4 an octave down; preset `ht-rave-stab`) and `reworkAnthem` (style `rework`, "Rework-Hymne": long notes leaping through the chord
tones, rising call and falling answer ending on the root; `supersaw`). Drums (`patterns.ts`): `kit-schranz` (kick every beat, off-beat open hat, 16th hats, "tok" rims on syncopated
16ths, clap only on beat 4 of every second bar) and `kit-baile` (tamborzão toms 0-3-6-10-12 over the four-on-the-floor). Genre **Schranz** for "Track bauen" (`genre.ts`: lead
`schranz`, drums `kit-schranz`, sound `ht-rave-stab`, words schranz/raw/hardgroove/industrial/tok; `GENRE_TEXT` in api/arrange.ts); with lead `schranz` the arranger plays `rework`
in the break (`styleFor`). The AI plan may name both styles and drums (`arrangePlan.ts` LEAD/DRUMS, the server prompt). Vocals: genre chip "Schranz" for Text-Ideen (short chanted
hooks) and three factory presets Vex (Schranz Shout), Mira (Dark Schranz Chant), Bia (Baile Rave MC): style prompts only, no imitation of a real artist's voice. **Not heard.**

## Track bauen (a whole tune from the AI) and Mix & Master

Karl: "tell Gemini to build me a track: kick + rumble or kick + bass 4/4, offbeat hihat, top loop, synth (MIDI rave melody, synth or sampler), vocal AI or
library, 3-4 minutes, mix and master, so a usable tune comes out, like the Beatport top 100". Arrangement panel → section **"Track bauen"** (`TrackBuilder.tsx`):
chips Low End (Kick + Rumble / Kick + Bass), Melodie (Synth / Sampler), Vocal (AI-Vocal / Library / Keins), Länge (3 / 3,5 / 4 min, shown as bars and m:ss), Master
(Club -8 / Hard Techno -6,5 LUFS); the text field below is the style. The chips go to Gemini as fixed choices (`build` in the request, `buildText` in api/arrange.ts) and
also win over the model's answer (`requestPlan` with `build`); the model plans scope **`track`**: sections (club shape: drums-only intro/outro to mix, two drops, a break
without kick/bass), styles, the synth preset (`BUILD_SOUNDS`, mirrored in api/arrange.ts, tested) and for an AI vocal a voice prompt + 2-6 hook lines. A free text like
"bau mir einen Track …" can also come back as `track` (then `plan.build` from the model). Pure part `lib/trackBuild.ts` (tested), run in `lib/trackBuildRun.ts`:
- **Skeleton** (`buildSkeleton`): one track per slot, Kick / Rumble or Bass / Offbeat Hat / Top Loop / Synth / Vocals. Kick and hat = a library one-shot by name
  (`pickDrumShot`: never a loop, open hat first) as the track's material, so the arranger puts it hit by hit on the grid (`hitClips`); without one a synth kick / noise hat.
  Top loop = a library top loop (the arranger picks it), else a 909 groove without kick and open hat ("Top Loop 909", `roleOf` reads it as topLoop). Rumble/bass and
  synth stay empty and get generated parts per section (bass style: rumble for Kick + Rumble, else the plan's offbeat/reese/acid; lead style from the plan or
  `leadStyleFor(sound)`: stab → rave chords, screech → hypnotic, else trance). Sampler = `withSamplerSample` with a library synth one-shot (`pickSynthShot`); an empty
  sampler named Synth/Lead/Stab is arranged as the lead. Empty default tracks of a slot are replaced in place; tracks the user filled are kept. Tracks made by the
  builder carry `Track.built = slot`: building again **rebuilds** them (otherwise their generated clips would count as own material and be tiled); the vocal track is
  never flagged (it may hold a paid AI vocal: building again reuses it instead of asking ElevenLabs again).
- **Length**: `barsForMinutes` (whole 8-bar phrases, 64..256), `fitSections` grows drops/breaks first and shrinks builds/intro/outro first.
- **Arrangement**: the normal `arrange` (automation on, the plan's mutes), then `withMixRules`: low cut on hat 300 / top 180 / synth 150 / vocal 160 Hz (an EQ a sound
  preset brought gets its low cut raised), reverb/delay sends on synth, vocal, hat, pump on bass/synth/vocal (on the kick's hits when the kick is MIDI), and the master
  chain `masterChain`: EQ low cut 25 Hz, soft Saturator (3 dB), Limiter (ceiling -1 dB, under the safety limiter's 0.8 knee), Meter on the target. One undo step.
- **AI vocal** (after a confirm about ElevenLabs credits): `generateVocal` on the vocal track at the break, a copy at the start of drop 2.
- **Mix & Master** (`mixAndMaster`, also its own button for any project): every playing track is rendered **alone** for 4 bars (`MEASURE_BARS`) in the busiest part
  (`busiestWindow`: most tracks playing, a "Drop" marker preferred, no closed filter or fade: a build-up has everything playing behind a closed filter) and measured in
  LUFS (`audio/lufs.ts`, BS.1770 K-weighting + gating, tested against the reference tone); `autoFaders` sets each fader to its level against the kick (`MIX_LEVEL`: bass -3,
  synth -6, vocal -5, top -9, hat -13, pad -10 LU), the kick peaking at -6 dBFS, no fader above 1.2. Then the mix is rendered **once in front of the limiter** (12 dB down
  so the safety limiter never touches it) and `findLimiterGain` computes the limiter curve + safety limiter on it (bisection, 0.5 dB steps). Checked in Chromium: the
  computed loudness equals a real render through the chain (-6.558 vs -6.558 LUFS, peak within 0.05 dB). Devices after the limiter (other than a meter) fall back to
  full renders per try. One undo step; the progress card shows each track.
Checked in Chromium with a mocked Gemini and ElevenLabs (no library samples, so synth kick/hat and the 909 top): 136 bars = 3:31, master -6.6 LUFS (target -6.5), peak
-1.1 dBFS, ~30 s in the sandbox; a second build with Kick + Bass, AI vocal, 4 min, Club gave 152 bars, a Bass track in place of Rumble, the vocal in the break and drop 2,
-7.9 LUFS (target -8). **Not heard by anyone; never run against the real Gemini/ElevenLabs; not run with Karl's real samples.** Heavy synth presets (7-voice screeches)
render slower than real time in the sandbox (the measurement uses 4 bars for that reason).

**Reference tunes** (Karl, with an Ableton screenshot: "that's how I build my tunes: find 2-3 ref tunes, take them as inspiration how to structure the tune and
what sounds go where, then start my tune"; his set: the refs on top at -8 dB, then kicks, a hihat group, synth leads, vocal chops, an impact on every drop, uplifter
and snare build into it). "Track bauen" → **Referenz-Tunes** (1-3, `TrackBuilder.tsx`, `SamplePicker` over the Library): `analyzeReference` (`lib/refRun.ts`, cached per
sample) reads a **finished mix, no stems**: tempo (the sample's, else `detectTempo` after the first 20 s), the grid and bar 1 + the hats from `transcribeDrums`, and per bar
from the low band (`lowBand`, refTunes.ts): the **kick** = a jump at the beat line (peak up to 60 ms after it ≥ 30 % above the level just before; a transcript's kick onsets
missed the kicks of a drop with rumble: the rumble left only ~1.4x peak over median) and the **fill** = the bar's median low level (a kick alone decays, a rumble keeps it up).
`mixBars` + `structureFromMix` (8-bar phrases, majority, merged): kick + full (fill ≥ 40 % of its 90th percentile, or the level ≥ 85 % of its loudest) = drop, no kick = break
(intro/outro at the ends), kick without full = build before a drop, else intro/outro; mutes from what is missing (no kick: kick/drums/bass, no hats: topLoop, kick without fill:
bass, intro/outro: lead/vocal). The measured tempo is stored on the sample with `warp: 'stretch'`. The panel shows each reference as a strip (sections as wide as their bars)
and `refStructureText` ("Intro 16 (Kick + Hats) · Drop 24 (Kick + Bass + Hats + Synth) …"); "Aufbau genau so" follows one reference, otherwise Gemini gets the structures
(`references` in the request, `referencesText` in api/arrange.ts: same order and shape, averaged) and blends them. With references `scaleSections` keeps the proportions at
the chosen length. The references are put **muted on top** of the project (`referenceTrack`/`withReferenceTracks`: "Ref: <name>", `Track.reference`, volume 0.45, clip
from its bar 1 with `offset` = bar 1 in the file), like his Ableton set: unmute to compare. Reference tracks are never arranged (`roleOf` undefined), never counted by the
builder, Mix & Master, `projectEndBars`, mixdown, stems or the Ableton export (`withoutReferences`). **Transitions** (`TRANSITIONS`, `pickTransition` by name or folder, not by
category: his impacts were imported as vocals; `transitionHits`): an impact on the first bar of every drop that follows a section, an uplifter and a snare build that end exactly on
the drop (sample length, at most 8 bars and the section before it), on tracks "Impact FX" / "Uplifter FX" / "Snare Build" marked `built: 'fx'` (rebuilt next time).
Checked in Chromium with uploaded synthetic WAVs (a 104-bar 150 BPM tune Intro 16 · Drop 24 · Break 16 · Build 8 · Drop 24 · Outro 16 with 0.5 s lead-in, an impact, an
uplifter, a snare build): read exactly, scaled to 136 bars (Intro 20 · Drop 32 · Break 20 · Build 12 · Drop 32 · Outro 20), rumble only in the drops, impacts on bars 21/85,
uplifter + snare build from 17/81, the reference muted on top, master -6.3 LUFS. **Never run on a real tune** (Karl's YUNTERÍA / Mr. Polska references are not in the sandbox).

## Melody, tempo, genre, everything in key, snare build (Karl: "Auswahl Synth, Sample-Loop oder Sampler, Tempo 135-160, Genre, alle Spuren in Key, sonst pitchen, Snare-Build")

**Choices** (Arrangement panel → "Track bauen", `TrackBuilder.tsx`, kept while the app runs): **Melodie** Synth / Sample-Loop / Sampler (`BuildRecipe.synth` = `'synth' | 'loop' | 'sampler'`; **loop** = an audio track "Synth Loop" that the kit's synth loop fills (`buildSkeleton`, `kitCandidates`; the user's own synth loop is kept; no loop in the library = a synth plays and the result says so), **Tempo** a slider from 150 to 160 BPM (Karl: "nur 150-160, kein anderes Tempo"; `genre.ts` `TEMPO`, starts at the project tempo brought into the range; `buildTempo` = the chosen tempo, else the plan's, else the project's, always clamped to 150..160, so a tune is never built at another tempo, also from a free-text request; `requestPlan` makes it `plan.bpm`, it wins over the text and the model, and the bars for the length use it). Loops may be up to 10 BPM away from that tempo (`TEMPO_WINDOW` in kit.ts, kit and `candidates`; the nearest still scores best), so every pack between 150 and 160 BPM fits at every tempo of the slider, **Genre** Hard Techno / Techno / Melodic Techno / Trance / Tech House (`genre.ts` `GENRES`, `BuildRecipe.genre`): style words and the techno flag for the kit (`prepareKit`), the synth sound when the plan names none, the melody style (`lead`: hook / hypnotic / prog / trance / stabs; a screech or stab sound keeps its own) and the drum style; `api/arrange.ts` `GENRE_TEXT` tells Gemini.

**The whole library, not one pack** (Karl: "use my whole library, not just PSP PYREZ"): nearly every pick sorted equal candidates **by name** and took the first three (five for transitions), so packs whose files start with a number (`001_PSP_PYREZ_…`) won everything. Now ties are broken by the seed over **all** equally good candidates: `chooseKit` shuffles synths and every role's candidates with the seed, keeps the kits within 1 point of the best (up to 8) and picks one; the library pick in `clipsFor` takes any loop within 3 BPM of the nearest one; `pickDrumShot` / `pickSynthShot` / `pickSnareShot` / `pickTransition` and `findFxSample` choose among all that score the same. A genre's words only add at most +1 and no longer include "hard" / "techno" (every PYREZ file name has them). Tested with four packs, one with number-first names: each is picked, none dominates, and the tests fail on the old code.

**Everything in key** (`keyFit.ts`, tested): `pitchToKey(sampleKey, projectKey)` = the fewest semitones (-6..+6, a tie goes up) that bring a sample to the project key or its relative key; `clipPitchFor` also covers the tempo: a **re-pitch warp drifts the key** by `12*log2(projectBpm/sampleBpm)` semitones (150 -> 138 BPM = -1.4), so a key-known loop that would drift more than 15 cents gets `pitch: 0`. `Clip.pitch` (semitones, optional): **a clip with `pitch` set, also 0, is time-stretched** (`startVoice` in engine.ts: `pitchCorrection` on, `detune` = cents) so the key holds at any tempo. Measured offline in Chromium with a 440 Hz sine loop: +3 -> 524.3 Hz (523.3), -2 at 138 BPM -> 392.4 Hz (392.0), pitch 0 at 138 BPM -> 440.4 Hz, no pitch at 138 BPM -> 404.9 Hz (the drift). `arrange()` runs `fitToKey` after the clips are laid out: every audio role track (own loops too, kick/top loops with a known key, effects through `placeFx`), not drum one-shots; a pitch from an earlier run that is not needed any more is removed; `mergeRuns` joins the loop repeats of a pitched part into one long clip (one stretcher voice per run, not one per loop). The result says it (`ArrangeResult.pitched`: "Vocals (D minor +3)", in the toast and the build report); `offKeyLoops` only names a loop whose pitch is not what it needs. ClipPanel → "Lautstärke & Fades" has "Tonhöhe" (-1 / +1 / Aus) to correct it by hand. **Native (iPhone app) pitch is untested**: the web stretcher maps `detune` to semitones; the native `pitchCorrection` + `detune` was not tried.

**Snare build** (`snareRoll.ts`, tested): `transitionFx` first looks for a ready-made snare build/roll sample by name (`TRANSITIONS.snare`, ends exactly at the drop); with none it takes a single snare hit (`pickSnareShot`: named snare, one-shot, never a loop/clap/vocal) and builds the roll: the last 4 bars before every drop (shorter if the section before is), in four quarters of 1/2, 1/4, 1/8 and 1/16 notes, 2 + 4 + 8 + 16 hits, getting louder (clip gain -18 dB to about 0), one short clip per hit that never rings into the next (`rollHits`, `rollClips`, `snareRolls`; `ArrangeOptions.rolls`, `placeRolls` on the audio track "Snare Build", replaces a roll at the same place). Used by "Ausführen" and "Track bauen". Without any snare sample nothing is built. **Fix on the way**: a track named "Snare Build" (or marked `built: 'fx'`) with clips was read as a synth loop by `roleOf` and repeated over the sections on the next arrangement; effect tracks are no roles now.

**Reference tunes: stems first, signal processing otherwise, and the synth that fits** (Karl: "use ElevenLabs stem separation if possible and credits, otherwise signal processing; find out which synth and melody fit the style"): `readReference` (refRun.ts, used by "＋ Referenz-Tune") reads a reference in this order: (1) its **stems are in the library** (`stemsOf`: folder "Stems Export/<tune>" with a drums stem) = free, no question; (2) none, but signed in with Drive: **asks first** (the credits, `askSeparate` = a confirm) and runs `separateTune` (the existing ElevenLabs flow: upload to Drive, `api/stems.ts`, stems back into the library), then reads them; (3) otherwise the finished mix by signal processing as before (`analyzeReference`). Declining, no sign-in, no Drive, a failing separation (no credits, a key without permission, a timeout) or unreadable stems all end in (3) with a German `note` saying why (shown as a toast). `RefAnalysis.source` is `'stems' | 'signal'` and the card says which: from stems **kick, bass, hats, synth and vocal are measured** (`readStemSignals` in refStems.ts, pure, tested on synthetic stems: the tempo from the sample/stems or the drums, bar 1 and the grid from the drums (`transcribeDrums`), the RMS of every stem per bar through the existing `structureFromStems`, keys/guitar count with the synth stem; `refStructureText(..., withVocal)` lists the vocal then), from the mix only kick, bass and hats are measured and **synth and vocal are assumed** (the old behaviour; the text said "Synth" in every section whatever the tune did). Stems are decoded one at a time **without the engine's buffer cache** (`engine.decodePreview(sampleSource)`, only a mono copy at <= 24 kHz is kept): six stereo stems of a 5-minute tune are ~600 MB. **Synth and melody** (`audio/styleFeatures.ts`, pure, tested on synthetic lines): on the loudest synth-kind stem `styleFeatures` measures notes per bar (median over up to 24 playing bars; an own start counter with 48 ms windows: the slicer's 10 ms onset detector counted a held chord of low notes as a new note every 100 ms), how long the notes are held (share of 10 ms frames within 20 dB of the peak), brightness (energy above 3 kHz), the pitch classes at >= 60 % of the strongest (chords vs a line) and the key; `styleHint` maps it: one held bright note every bar or two = **Screech-Linie on Raveyard Screech**, held and dull with 4+ pitches = **Akkord-Folge on Supersaw**, held dull single note = **hypnotische Linie on Hoover**, 11+ notes a bar = **Rolling Arp on Pluck**, short chords 1.5-6 a bar = **Rave-Akkorde on Neo Rave Stab**, 6-11 notes on <= 3 pitches = **Rave-Hook on Raveyard Lead**, else the hook marked "grobe Schätzung". The card shows the suggestion with its measurement and the chip "Synth und Melodie der Referenz verwenden" (default on; `chosenUseStyle`): `withReferenceStyle` (refStems.ts) then puts the sound into `plan.build.sound` and the melody style into `plan.styles.lead` before the build (the followed reference's, else the first with a style; the result says "Synth und Melodie nach …"); it only changes the synth preset and the melody style, not Melodie Synth / Sample-Loop / Sampler, the tempo or the key. **The thresholds are guesses from Karl\'s example loops and synthetic signals, never checked against real stems**; so is the whole stem path (mocks only: no ElevenLabs, no Drive, no real tune in the sandbox). The mix reading of Karl\'s "Kirk - The Clock (Original Mix)" gave Intro 8 · Drop 24 · Drop 16 · Break 16 · Drop 8 · Drop 32 · Break 16 · Build 8 · Drop 56 · Outro 8 (192 bars at 155 BPM = 4:57, which matches the file): every 8-bar block where kick, bass or hats change becomes its own section, so one real drop can show as several drops.

## Rebuild a tune's structure from its stems

Arrangement panel → "Aufbau von einem Tune nachbauen" (`ReferenceRebuild.tsx`): one chip per tune with stems in the library (`stemTunes`: folders "Stems Export/<tune>",
stem files by name `stemKindOf`). `rebuildFromStems` (`referenceRun.ts`) decodes each stem (`engine.loadBuffer`), measures the RMS of every bar at the tune's tempo
(`barLevels`; the stems' `bpm`, required), and `structureFromStems` (pure, `referenceArrange.ts`, tested) builds the sections: phrases of 8 bars, a stem plays in a phrase
when it is louder than 25 % of its own 90th percentile in at least half the bars, equal neighbours merge, then drums + bass = drop, no drums = break (intro/outro at the
ends), drums without bass = build-up before a drop; silent stems become the section's `mute` roles; > 64 bars split. Then the normal `arrange` with `planSections`
(markers named after the sections), automation on, new tracks only for roles the tune has, and **never the tune's own stems** as library material (only the project's
tracks and the user's samples). Confirm before replacing clips; one undo step. The tune's tempo is not taken over. Tested on synthetic levels only (no real tune in the sandbox).

**"Aufbau nachbauen" = the original stems** (Karl: "simple first"): `rebuildWithOriginalStems` puts each stem of the tune on its own audio track "Stem Drums / Stem Bass /
Stem Synth + FX …" (stems silent all through are left out), with clips only in the sections where that stem plays (`stemClipRanges`, tested: a section gets the stem when it
plays in at least half its bars, neighbours merge, clip offset = its start, so it is exactly that part of the original), the sections as markers and **the project tempo set to
the tune's**. A second run replaces the clips of the "Stem …" tracks; other tracks are untouched. The MIDI-based chips ("Aufbau mit eigenen Sounds", "Drums → MIDI") were removed from the UI at Karl's request ("funktioniert nicht"); `rebuildFromStems`/`drumsToMidi` stay in referenceRun.ts, unused. Checked in Chromium with synthetic WAV stems in IndexedDB: 3 tracks, "Intro 16 · Drop 32 · Outro 16".

**Separate drums in the rebuild** (Karl: "use the separated drums for the rebuild, not only the full drums"): `rebuildWithOriginalStems` looks for drum part files in the
tune's library folder (`drumPartLabel`: the app's own split "<tune> - Kick / Clap + Snare / HiHats", or files from another tool such as Moises named kick / snare / clap /
hi-hat / toms / cymbal); with parts present the full drums stem gets **no track of its own** (it still tells where the drums play, for the sections) and each part gets "Stem Kick",
"Stem Clap + Snare", "Stem HiHats" … with clips only where that part plays; without parts and with a drums stem it runs `splitDrumsAudio` first (the result says so). Checked in
Chromium with synthetic kick + hat drums: tracks Stem Kick, Stem Clap + Snare, Stem HiHats, Stem Bass, Stem Synth + FX.

**Kick + Top Loop (current drum split; the older text below about three bands is superseded)**: Karl: a kick is rumble + body + click, split the drums only into kick and top loop. `makeDrumSplitter` returns `kick` = lows < 150 Hz all the time + the 150-600 Hz body for 140 ms (15 ms fade) after each kick on the beat + the highs > 600 Hz for 6 ms (click), and `top` = drums − kick, so kick + top loop add up to the original exactly (`low + body*mid + click*high`, mid = x − low − high). Onsets are held to the beat grid (`onBeat`). Ids `split3:` (`split:`/`split2:` are stale and re-split), names "<tune> - Kick" / "<tune> - Top Loop" (`drumPartLabel` knows 'Top Loop'). The band split `splitBands`/`transcribeDrums` stay for the MIDI transcription only.

**Kick / Clap / HiHats / Perc** (Karl: keep ElevenLabs for the stems, "split the drums more"; the default split now, chip "Drums → Kick / Clap / HiHats / Perc", also what the rebuild runs when no parts exist; "Drums → Kick / Top Loop" stays as the two-part option, `splitDrumsAudio(folder, 'fine' | 'kick-top')`, either replaces the other): `makeFineSplitter` (drumSplit.ts, tested) takes the kick as above and splits the top loop into zero-phase bands (lows < 250 Hz, mids, hat mids 2–4.5 kHz, highs > 4.5 kHz) handed out over time by the hits `transcribeDrums` finds on the grid (`hitsOf`, moved to the real rise and given a measured length by `refineHits`, `hitWindow`): **Clap + Snare** = mids + highs while a clap rings (40–250 ms, highs only where no hat hits at the same moment), **HiHats** = the highs the rest of the time + the hat mids while a hat rings, **Perc** = the rest (lows, mids between claps: percussion, toms, tails). Every band's shares sum to 1, so the four parts add up to the drums exactly. Needs the tune's tempo. Limits: a 180 Hz tom right after a kick goes with the kick's rumble/body; a mid perc hit in a tune without claps counts as its snare (the transcriber measures mid hits against the tune's own); a clap and a hat at the same moment share the highs. `drumPartLabel` knows "Perc". Tested on synthetic drums only, not on a real tune or in the browser.

**Kick designer** ("Kick bearbeiten" chip per tune in `ReferenceRebuild.tsx`, no AI): five knobs (`KickDesign`: rumble/body/click level in dB, body and click length in ms; `DEFAULT_KICK` = the split's values) and "Kick bauen" = `buildKick` (referenceRun.ts) → `makeDrumSplitter(...).kick(design)` combines the three bands into a new sample "<tune> - Kick (Edit)" (id `kickedit:`, replaced on each build, not a drum part for the rebuild), full length of the drums stem so it stays in sync; the split's Kick and Top Loop stay untouched. The bands are cut **zero-phase** (`chainZeroPhase`, forward + backward): with the normal filters a 55 Hz rumble left a big phase-shifted copy in the "body" (x − low − high), so the rumble knob did not control the rumble. Tested on synthetic kicks only.

**Kick click without phasing** (Karl: "the kick lacks the click, the hihats must lose the short click, because of phasing"): the drums split is **complementary**
(`makeDrumSplitter` in drumSplit.ts): kick onsets are found on the kick band (`kickOnsetsMs`), and in a window of 0.5 ms before to 6 ms after each onset (`clickWindow`, 1 ms fades)
the kick part gets everything the original has above its 150 Hz body (`band += w * (x - band)`) while the hats part is multiplied by `1 - w`, so the click lives only in the kick
stem and nothing is doubled when the stems play together. The onsets are held to the tune's beat grid (`onBeat`, ±25 ms, grid from `transcribeDrums` in `splitDrumsAudio`), otherwise bass notes or rolls between the beats got a click window too ("flickers like 16ths"). Claps are not ducked (a clap on a kick keeps its attack; its mid band may still hold a little kick click). New splits use
the id prefix `split2:`; an older split (`split:`, without the click) is replaced on the next split and counts as missing in the rebuild, so it is re-split automatically.
Tested on synthetic kicks with a 3 kHz click: the plain low band has < 5 % of the click energy, the new kick part > 60 %, the hats part < 10 % of the old hats band in the window, hats
between the kicks unchanged.

**Bar 1 and exact tempo** (`tuneGrid` in referenceRun.ts, used by all three: original stems, own sounds, drums → MIDI): measured on the drums stem with `transcribeDrums`:
the grid's tempo (kept as named when within 0.015 BPM) and `downbeatMs` = the first kick on a beat (tunes start on a downbeat), kept on the bar grid, so a pickup or silence
before it is cut; `barLevels(…, offsetSec)` starts bar 1 there, the stem clips get `offset = start + offsetBars`, the MIDI notes start at that bar, and when the measured tempo
differs the stems' `bpm` and the project tempo are set to it. Envelope ticks are exactly 1 ms (fractional hop): a whole-sample hop of 22 at 22.05 kHz had put the tempo 0.3 BPM
off (found in the browser check). Checked in Chromium with stems starting after 0.5 s of silence: "150 BPM, Takt 1 beginnt bei 0,50 s", same sections as without the lead.

**Drums of a stemmed tune** (same section, per tune): `drumSplit.ts` (pure, tested on synthetic drums incl. a late start, a 0.2 BPM wrong tempo and a tune without
claps). "Drums → MIDI" = `drumsToMidi` (referenceRun.ts): the drums stem mono at ≤ 24 kHz (`monoForAnalysis`), band filters (RBJ biquads, 24 dB/oct: kick < 150 Hz, clap
500–5000 Hz, hats > 7 kHz), 1 ms peak envelopes, the grid fitted to the kicks (`fitGrid`: tempo ±0.25 BPM and the first beat's phase), then per 16th step and band the jump
from before to after the step against the band's 95th percentile; bleed rules: a clap on a kick step must beat 1.6x the quieter kick steps' mid jump, on a hat-ish step 2.5x
the hats' mid jump; a hat on a clap/kick step likewise. Notes on the 909 pads (kick 36, clap 39, closed hat 42) in one clip over the whole tune on a new track "<tune> Drums"
(kit-909). "Drums → Kick / Clap / HiHats" = `splitDrumsAudio`: the same band filters per channel, one band at a time, as WAV samples "<tune> - Kick / Clap + Snare / HiHats"
in the tune's folder (`split:<id>`, not AI: bleed stays audible). Never run on a real tune.

## 909 drum machine (issue #4)

`wave: 'kit909'` is a whole drum kit as one instrument (`src/audio/drum909.ts`, pure): 12 pads on drum-rack/GM notes (kick C1 = 36, rim 37, snare 38,
clap 39, toms 41/45/48, closed hat 42, open hat 46, crash 49, ride 51, cowbell 56), each a recipe of parts (`osc` with a pitch drop, filtered `noise`, `metal` =
six squares through a highpass) with an exponential decay (`planHit`; `tune` in cents and `kitDecay` scale the whole kit). `startKitVoice` in `engine.ts` builds
it live and offline; a closed hat cuts the open hat before it (`scheduleNotes`, `chokes`). A note without a pad is silent, so a drum `.mid` plays as it is.
Levels were balanced by offline renders (peaks 0.3-0.7). UI: the "909" tile in `InstrumentPanel` (pad grid `synth/Pads.tsx`, responder grant like the keyboard,
Tune/Decay/Gain), preset `kit-909`, piano roll rows labelled with pad names, grooves `kit-techno`/`kit-rolling`/`kit-minimal` (`KIT_STYLES`, 2-bar phrases, fill in the
last beat). **Never heard on a phone**; the sounds are synthesized approximations of a 909, not samples.

## Slicing a loop (issue #9)

Clip sheet "✂ Slicen …" (or Bearbeiten → "Clip slicen …", panel `slice`, `state.sliceSampleId`) → `SlicePanel`: the waveform with the cut lines, "Schneiden nach" Transienten (+ sensitivity) or a beat grid
1/4, 1/8, 1/16 (needs the sample's tempo), a pad per slice (tap = audition through the real instrument), "Auf Pads legen" and "In MIDI umwandeln" (`sliceSampleToTrack`, one undo step, new track at the end).
Pure `audio/slicing.ts` (tested on synthetic kicks, hats, a steady bass bed): `detectOnsets` (5 ms energy steps in dB, a rise of 14 dB at sensitivity 0 down to 4 dB at 1, strongest hit per `minGapMs`,
refined to the sample where the sound really starts, `exactStart`; 0 is always a start; at most `MAX_SLICES` = 32), `gridOnsets`, `toSlices` (tile 0..duration, no slice under 20 ms), `sliceBars`
(where a slice sits in the project, warped like a clip). **The instrument is a sampler with `synth.slices`** (start times in seconds) and `synth.sliceBpm` (the loop's tempo), no new wave, so
`usedSampleIds`, backup, Drive sync and the Ableton export's sampler files treat it as the sample instrument it is: note 36 + i (C1 up, the Drum Rack layout, `SLICE_ROOT`) plays slice i to the
next start, re-pitched to the project tempo like a clip (`slicePlan` in synth.ts, tested; `startSynthVoice` starts the source with offset and duration, `SLICER_PRESET` has a 4 ms release and the
hold ends that much before the piece, so the cut never clicks); a note without a slice is silent. `slicerTrack` (`lib/sliceTrack.ts`, tested) builds the MIDI track "<name> Slices"; mode 'midi' adds
one clip with a note per slice in the original order (positions from `sliceBars`, clip length in whole bars) at the playhead. Dropping another sample on the track (`withSamplerSample`) clears the slices.
The piano roll labels the slicer's keys S1, S2 …. Measured offline in Chromium: a 2-bar loop of 8 kicks and 8 hats gives 16 slices and the MIDI version correlates 0.999 with the audio clip, at 150 and at
160 BPM project tempo. Not done: slicing by hand (moving or adding cut lines), a Drum-Rack view with one device per pad, slicing a stem or a loop longer than 32 pieces into several tracks.

## Drag samples into the sampler

`src/ui/dnd.tsx` (web only): a module store for one carried sample, `useSampleDragSource` (Library rows: mouse after 6 px; touch after a 350 ms hold, then
`touchmove` is `preventDefault`ed so the list does not scroll; a swipe before that scrolls as usual), `useSampleDropTarget(id, drop)` (registers the element; the hit
test reads `getBoundingClientRect`, the smallest target under the pointer wins), `SampleDragGhost` (in `Shell`). Audio clips in the arrangement are sources too: their move
drag (`useDrag` passes the page point) shows the ghost while over a target, and a release there hands the sample over instead of moving the clip. Targets: the Sound panel
(`InstrumentPanel`), the device chain's source card and the headers of MIDI tracks (`HeaderDrop`). The drop is `loadSampleIntoSampler` (actions.ts) → pure
`withSamplerSample` (presets.ts, tested: a sampler keeps its settings, any other instrument becomes a fresh sampler), one undo step, plays the root note.
On a phone the Library is a panel, so drop on a track header with the Library at half size. Checked with mouse and emulated touch in Chromium; not on a real iPhone.

## Recording onto a track (issue #9)

● in the TopBar transport (`RecBtn`; long press, Optionen → "Aufnahme-Einstellungen …" or the command "Aufnehmen auf Spur", Alt+R, open `RecordPanel`): `startTrackRecording` / `stopTrackRecording` (`lib/trackRecording.ts`, one `toggleTrackRecording`; Space / Stop
(`togglePlay`) end a running take too). Flow: `engine.unlock()` first (the context may only start inside the tap), then the microphone (`startRecording`, the same platform pair as the library recorder: MediaRecorder on web, AudioRecorder native, both now also return
the mono samples as `Take.pcm`), then `engine.play(project, startBar, { countIn, recording: true })` which returns the context time at which the start bar sounds. `countIn` bars of clicks (`scheduleCountIn`, always audible, the position waits at the
start bar); `recording` makes the transport run on (`RECORD_MAX_BARS`) and ignores the loop (`playOpts`, kept for `refresh`). The other tracks play, the metronome clicks if it is on. On stop the take is cut by `trimTake`: the time between the recorder's start and the
start bar (count-in, the transport's start delay, measured on the audio clock, not guessed) plus the user's latency offset (`state.recSettings` `{countIn 0|1|2, latencyMs 0..400}`, kv `recSettings`, `clampRecSettings` in recordingMath.ts, tested). It is stored as a mono WAV
in the folder "Aufnahmen" with `bpm = project.bpm` (so it follows later tempo changes like a loop) and becomes a clip at the start bar, one undo step. **Target** (`recordTarget`, takes.ts): the selected audio track, else the first audio track of category vocal,
else a new track "Aufnahme". **Takes** (`placeTake`, pure, tested): a free spot takes the clip as it is; a clip landing on clips already there goes onto a new track right below the track and its earlier takes ("<name> Take 2", "Take 3" …, same colour,
volume and group) and the clips it covers are muted, so the newest take plays and older ones are one tap (key 0) away. Checked in Chromium with Chrome's fake microphone: count-in phase, take length matches the time after the bar line, second take on the same
spot makes "Vocals Take 2" and mutes the first clip. **Not checked:** the real alignment against a click on a real microphone (the latency offset is a manual setting, 0 by default), the native path (iOS audio session while playing and recording), Safari.
While a take runs, project edits do not restart the transport (`engine.refresh` only updates the mixer; the rest applies after the take), so the backing stays where the take is cut; the clip is the take's exact length, not rounded to a beat. No overdub into the same clip, no punch in/out, no monitoring of the microphone (use headphones).

## MIDI controller (Web MIDI, issue #9)

Optionen → "MIDI-Controller …" (panel `midi`, `MidiPanel`): switch the input on (`enableMidi`, asks the browser; remembered in kv `midiEnabled`, reconnected by `bootMidi` at start). Platform pair `midiAccess.ts` (native: unsupported, throws) /
`midiAccess.web.ts` (`navigator.requestMIDIAccess`, listens to every input, `onstatechange` re-attaches): **Chrome / Edge / Opera on desktop and Android only; Safari and everything on iOS have no Web MIDI**, so Karl's iPhone cannot use it until a native MIDI module exists.
Pure `lib/midiIn.ts` (tested): `parseMidiMessage` (note on/off, velocity-0 note on = off, CC), `NoteRecorder`, `placeMidiTake`, the CC map (`CcMap`, `DEFAULT_CC_MAP`: 7 volume, 10 pan, 74 filter, 71 drive, 91 reverb, 93 delay, 75 pump; `learnCc` keeps it one-to-one,
`cleanCcMap`, `applyCc` maps 0..1 onto the parameter's range with a dead zone for filter and pan; kv `ccMap`, `state.ccMap`). `lib/midiControl.ts` wires it: **notes** play the selected MIDI track through `engine.liveNoteOn/Off` (its instrument and its whole effect strip; synths and sustained
samples are held until the key goes up with a short fade, drums, one-shot samples and slicer pads play out and ignore the note off; silent until the page was tapped once, the browser does not let a MIDI message start audio); **knobs** move the selected track's parameter
(`updateProject` with `reschedule: false, merge: true`, one undo step per burst), "Lernen" on a row assigns the next CC that arrives. **Recording**: with a MIDI track selected the ● button records the played notes (`startMidiTake` in trackRecording.ts: the same count-in and
`recording` transport as an audio take, notes before the start bar and the count-in are ignored, positions come from `engine.position()` minus the latency offset, `quantize` in `recSettings` snaps to 1/16); `placeMidiTake` makes a clip of whole bars or, when a clip starts at the same bar,
overdubs into it. Checked in Chromium with a fake `requestMIDIAccess` keyboard: a held key sounds (peak 0.17) and is silent after the note off, CC 74/7 set filter -1 / volume 1.5, learning CC 21 for Reverb works, a take with count-in gives notes at 0.0625 and 0.5625 in a 2-bar clip.
**Not checked with real hardware** (Push, Launchpad, a USB keyboard), no sustain pedal (CC 64), pitch bend, aftertouch, no pad lights, no clock sync. MIDI output to a synth: see "MIDI output" below.

## MIDI output: external instruments (M-VAVE FM-1)

Karl: "fix my midi generation so my external M-VAVE FM-1 gets triggered via MIDI, in Chrome and the iPhone app". Until then MIDI was input only. `Track.midiOut` = `{ on, channel 1..16, internal? }` (TrackPanel section
"Externes Gerät (MIDI Out)": Aus/An, Kanal, Testton, "Sound der Spur: Stumm / Spielt mit"; set through `setTrackMidiOut`, which also switches MIDI on inside the tap): the track's notes, **after arpeggiator / sequencer**, go to
a hardware synth in time with the song, like Live's External Instrument. Default `internal` off: the track's own instrument is silent **live and in every export** (`internalSilent` in `scheduleWindow`); the synth's sound comes
out of the synth, it is only in a mixdown when recorded as audio. Pure part `audio/midiOutMath.ts` (tested): `outNotes` (the same which-note-starts-in-this-piece rule as `scheduleNotes`, cut at clip / loop end, `fresh`; muted
clips send nothing, a frozen track still sends), `outEvents` (bars → audio clock, the note off 3 ms before the note's end so a repeated pitch retriggers), `OutQueue`, `pickOutput`. Runtime `audio/midiOut.ts` (`midiOut` bus):
`engine.queueSegment` queues each piece's events, a 25 ms timer hands a message to the port only ~150 ms before it is due (1.6 s while the tab is hidden) **because a MIDI port cannot take a message back** (Chrome has no
`MIDIOutput.clear()`): `stopAll` → `midiOut.stop()` drops the rest and ends exactly the notes that were started (a note on still ahead in the port gets its off 2 ms behind it). Right before sending, `engine.sendsMidi` asks
whether the track still sends (switched off, muted, silenced by a solo, fader at 0 = nothing). Timing: `engine.msUntil(contextTime)` uses `getOutputTimestamp()` on the web (which context sample is heard at which
`performance.now()`), else `outputLatency`; the port gets an exact timestamp. `state.midi.outOffsetMs` (kv `midiOutOffsetMs`, ±200 ms, MIDI panel "Versatz zum Ton") shifts all sent notes (reviews say the FM-1 answers late on
every input). Output port: `state.midi.outputs` / `out` / `outPref` (kv `midiOutPort`); automatic = a name like FM-1 / M-VAVE / SINCO, else the first real device, **never a software port by itself** (Microsoft GS Wavetable
Synth, Midi Through, IAC), those only when chosen. Also: a controller's keys are passed on to the external synth (`thru` in midiControl.ts), piano roll taps go there (`hearTrackNote`), "Alle Noten aus" (CC 123 + 120 on 16
channels), a one-time toast at play when a sending track has no output (`warnMidiOutMissing`). Platform pair `midiAccess(.web).ts`: `MidiHandle.outputs()` / `send(outputId, bytes, delayMs)`.
Checked in Chromium with a fake `requestMIDIAccess`: 32 sixteenths on a 100 ms grid (99.84..100.15), the first note 0.1 ms from the audio's time, a 1-bar loop wraps on the grid, stop ends the held note, mute sends nothing,
offset -20 ms = -19.99, external-only track peak 0 vs 0.216 with "Spielt mit". **Not tried with the real FM-1** (its port name, whether it reacts on channel 1 by default, its latency).
**iPhone**: no browser on iOS has Web MIDI (WebKit), so the web app there can never send MIDI; the UI says so. For the native build there is the local Expo module `modules/loopvx-midi` (iOS only, autolinked from
`modules/`; `ios/LoopvxMidiModule.swift`, CoreMIDI: `outputs()`, `send(outputId, bytes, delayMs)` with a host-time stamp, `showBluetooth()` = Apple's `CABTMIDICentralViewController` for BLE MIDI, event `onChange`;
`NSBluetoothAlwaysUsageDescription` in app.json). Native MIDI input: see "MIDI remote control (Deskimon)". The Swift code **compiles** (simulator build in GitHub Actions, see "iPhone app build") but has **never run on a device**: sending to a real synth and the Bluetooth picker are untried. Not done: MIDI clock / start / stop, program change, CC automation to the synth, Android native, recording the synth's audio back in one step.

## MIDI remote control (Deskimon)

Karl: "prepare my app so my Deskimon (an ESP32-S3 desk robot) makes music with it, plays MIDI and controls the app". MIDI panel → "Fernsteuerung (Deskimon)" (`setRemote`, `state.midi.remote`, kv `midiRemote`).
Pure part `lib/remote.ts` (tested): **channel 16** is the control channel: notes 0..15 run `COMMANDS` (`REMOTE_NOTES`: play, record, home, loop, metronome, undo, redo, trackUp/Down, midiClip, marker, view, mixer,
duplicate, muteClip, split), notes 16/17 = start/stop without toggling, CC 20 = tempo (100 + value BPM, 100..220), CC 21 / program change = select track by index, MIDI real-time Start/Continue/Stop = transport;
other notes on channel 16 are swallowed. With it on, notes on **channels 2..15 play the MIDI tracks in order** (`channelTrack`: channel 2 = first MIDI track), channel 1 the selected track as before. The app runs the
commands through `setRemoteRunner` (set in App.tsx: the same `COMMANDS` table, `enabled` respected). **Feedback** (`remoteFeedback`): to output ports named Deskimon / ESP32 / "LOOPVX Remote" (`isRemotePort`, in
midiOutMath.ts; `pickOutput` never picks such a port by itself) the app sends Start (FA) / Stop (FC), CC 20 tempo − 100 and CC 21 the selected track index on channel 16 whenever one changes (engine + store
subscription in midiControl.ts). Live controller voices are now keyed per track (`engine.liveNoteOn/Off(pitch, trackId)`), so two tracks played at once keep their own notes. `splitMidi` cuts packets into messages
(running status, real-time bytes, sysex skipped). **Native MIDI input** now exists: `modules/loopvx-midi` listens to every CoreMIDI source (`MIDIInputPortCreateWithBlock`, sources connected again on "setup
changed"), `inputs()` lists them and `onMessage` carries each packet's bytes; the MIDI panel shows "Noten spielen" and "Regler" in the app too. The Swift is compiled by `ios-compile.yml`, never run on a device.
**Protocol doc** for Karl's own firmware (he has it; no sketch in the repo): `docs/deskimon-midi.md` (German). Checked in Chromium with a fake Web MIDI "Deskimon": CC 20 → 158 BPM, note 0 → play with feedback FA, Stop → FC, CC 21 → track 1.
**Not tried on a real Deskimon** (its touch pin is a guess), not over real BLE-MIDI, no MIDI clock (the robot keeps time itself from Start + tempo).

## Recording and Library ordering

`RecordButton` (Library, top) records the microphone into the library: folder "Aufnahmen", name `takeName()`, always stored as 16-bit **mono WAV**
(`recordingTypes.ts`, `recordingMath.ts`). Web (`recording.web.ts`): `MediaRecorder` with raw settings (no echo cancelling/gain), decoded and
re-encoded to WAV so the take plays in any browser and syncs to Drive; level meter via an AnalyserNode on its own context. Native (`recording.ts`):
react-native-audio-api `AudioRecorder` `onAudioReady` blocks, session category `playAndRecord` while recording and `playback` after; mic permission
strings are in `app.json` (`NSMicrophoneUsageDescription`, `RECORD_AUDIO`). **The native path has never run on a device.** "Auf Spur legen"
puts the last take on a track. `libraryFilter.ts` (pure, tested): sort chips (Name / BPM / Tonart / Neu, unknown tempo/key last) and the
"Passt zu <key>" filter (`keysFit`: same key, relative key, fifth neighbours; a sample without a key always passes). Folders are not draggable on
purpose: a drag inside the scrolling sheet fights the scroll on a phone, so moving is "Auswählen" + "Verschieben …" or the folder ⋯ menu.

## iPhone app build (EAS)

Set up, **no build has been made or installed yet**. `app.json`: `ios.bundleIdentifier` / `android.package` = `com.loopvx.app` (chosen here, free to change before the first App Store upload), `ITSAppUsesNonExemptEncryption: false`,
the `react-native-audio-api` config plugin (background audio mode, microphone text, Android foreground service). `eas.json` profiles: `simulator` (no Apple account needed, only proves it compiles), `preview` (internal / ad hoc:
the iPhone's UDID must be registered) and `production` (TestFlight / App Store, build number counted by EAS: `appVersionSource: remote`, `autoIncrement`). `ios/` and `android/` are generated (`npx expo prebuild`, git-ignored).
`.github/workflows/ios-compile.yml` compiles the app for the simulator on a macOS runner without signing (by hand, or when `modules/**`, `app.json` or the workflow change): the only place the Swift of `modules/loopvx-midi`
is compiled from the sandbox. First run (2026-11-10): BUILD SUCCEEDED in about 9 minutes, the whole app with the MIDI module, nothing to fix. The repo is private, so each run costs macOS Actions minutes (10x): keep the path filter. Karl's steps (his accounts, cannot be done from the sandbox: api.expo.dev is not reachable and the
credentials are his): an Expo account, the Apple Developer Program (99 $/year), then on the PC `npx eas-cli@latest login`, `npx eas-cli@latest init` (writes `extra.eas.projectId` into app.json: commit it),
`npx eas-cli@latest build --platform ios --profile production` (EAS asks for the Apple login and makes the certificates) and `npx eas-cli@latest submit --platform ios --latest` (TestFlight). **All online, without a PC** (Karl: "can't use the PC, should be all via Claude and online"):
`.github/workflows/ios-release.yml` (Actions → "iOS release", by hand; a Linux runner, the build runs in Expo's cloud) does `eas init` when app.json has no project id (the id is printed as a notice: commit it), `eas build
--profile production --non-interactive --wait` and, with `submit` + `asc_app_id`, `eas submit` to TestFlight. **When Expo's Free-plan iOS builds are used up** (they reset on the 1st; the run fails with "This account has used its iOS builds from the Free plan this month"): `.github/workflows/ios-local.yml` (Actions → "iOS release (GitHub Mac)") builds on a GitHub macOS runner with `eas build --local` (newest Xcode, fastlane/CocoaPods, the same secrets and remote credentials) and submits the .ipa (`eas submit --path`); it costs GitHub Actions minutes (macOS counts 10x on a private repo) instead of Expo builds. Apple is reached with an App Store Connect API key instead of an Apple login (`EXPO_ASC_API_KEY_PATH/_KEY_ID/_ISSUER_ID`,
`EXPO_APPLE_TEAM_ID/_TEAM_TYPE`; names checked in eas-cli 27.7's source), so EAS can make the certificate and profile without prompts. Repository secrets: `EXPO_TOKEN`, `ASC_KEY_P8` (the .p8 file's text), `ASC_KEY_ID`,
`ASC_ISSUER_ID`, `APPLE_TEAM_ID`; optional variable `APPLE_TEAM_TYPE` (default INDIVIDUAL). An API key cannot create the app entry in App Store Connect: Karl creates it once on the website (bundle id `com.loopvx.app`, which the
first build registers) and its number is the `asc_app_id`. Before the first sign-in works in the
app: add `loopvxnative://auth-callback` to the Supabase project's Auth → URL Configuration → Redirect URLs (`signIn` in supabase.ts uses it natively). Web-only parts stay off natively: video calls, push, Splice, the live scope.

## Five main buttons (issue #181)

Studio (arrangement, mixer, session grid), Library, **Create** (+, centre, larger, lime), Packs, Community: `TABS` in `lib/nativeTabs.ts`, the same on the iPhone system bar, the phone's in-app glass bar and the desktop bottom bar (`DeskNavItem`, 44 px). Create = panel `create` (`CreatePanel.tsx`: new project, MIDI clip, AI Vocals, import sample, tracks, arranger, songtext, projects), Packs = panel `packs` (`PacksPanel.tsx`, `lib/packs.ts`): the shop is a **marked placeholder** (DRKNSS pack announced, preview/buy only toast that payment is not active), "Meine Packs" = the library's top-level folders. Library, Packs and Community are full pages on a phone (`PAGE_TABS`); the mixer is a docked panel over Studio (Mixer tool in the phone tool row). Settings = the avatar top right (`AccountButton`, also on the phone TopBar and over the pages). The system tab bar cannot draw a bigger centre button: there Create is the `plus.circle.fill` tab. Not seen on a device.

## iPhone: the system tab bar (NativeTabs)

Karl: "the original iOS menu". On an iPhone (`NATIVE_TABS` in `lib/nativeTabs.ts`: iOS and not iPad) the root layout (`src/app/_layout.tsx`) renders expo-router's `NativeTabs` (UITabBarController, liquid glass on iOS 26)
with five tabs: **Arrange** (`index`), **Session**, **Mixer**, **Library**, **Menü** (routes `session`, `mixer`, `library`, `menu`; on other platforms those routes redirect to `/`). `App` takes the tabs as `signedIn`, so
sign-in, boot and sync wrap the bar and it only exists once signed in. The app stays one `Shell` driven by the store: `TabScreen` renders it only in the focused tab, a tab press sets the state (`stateForTab`: view or panel),
and a state change that belongs to another tab (a sheet closed, a command opening the mixer) moves the bar (`tabOfState`, null while some other sheet is open so the tab stays). The in-app glass pill (`BottomBar`, with swipe across it and
`expo-glass-effect`) is only used where there is no system bar (web, Android, iPad); with the system bar the BottomBar is just the tool row, AI Vocals is the round pill bottom right again and Chat is the top-right pill.
**Never run on a device** (no iOS in the sandbox): the tab bar's inset (does content sit above it or under it?), the remount of `Shell` on every tab switch (scroll position of the arrangement is lost) and the SF symbols are untried.

## Ableton Live plugin: LOOPVX Bridge (Max for Live: Vocals, Arranger, Vorlagen)

Karl (Live 12 Suite, Mac): "I want AI Vocals and the AI Arranger as Ableton Live plugins, like Splice Bridge". Max for Live, not VST: a VST cannot touch the Live set, the
arranger has to. Optionen → **"Ableton-Plugins …"** (`PluginPanel.tsx`, panel `plugins`, `lib/pluginKeys.ts`): download `/ableton/LOOPVX-Ableton.zip` and make a **plugin key**.
- **One device, LOOPVX Bridge** (Karl, 2026-11-27: "one LOOPVX Bridge, not two plugins", like Splice Bridge): `bridgeDevice()` in `scripts/build-ableton.js`, 520 px, a
  `live.tab` "Seite" (Vocals | Songtext | Arranger | Vorlagen | Projekte | MIDI) → `sel 0 1 2 3 4 5` → one message per page of `script show/hide <varname>` → `thispatcher`; every page box has a scripting
  name (`pg_<page>_<n>`, live.* keep their parameter name) and starts `hidden` unless it is on the Vocals page; `readyt` bangs the tab once node is up so the remembered page shows.
  Status line and key row are on every page. Vocals go to the track the Bridge sits on (on the master only Arranger/Vorlagen work); several Bridges share key and templates
  (one `ableton.json`). The text below about two devices describes the same parts, now pages of the Bridge. The readme tells how to get Drive samples into Live: Google Drive
  for desktop + Live's browser "Orte → Ordner hinzufügen" (Karl: "my samples under Drive right away").
- **Page "Projekte"** (Karl: "and import my LOOPVX projects"): the app's Ableton export can go into Drive instead of a ZIP: `exportForAbleton('drive')` (ExportPanel "In Google
  Drive (für die Bridge)", Datei → "Für Ableton in Google Drive speichern") collects the same files (`sink`) and `saveExportToDrive` (`lib/abletonDrive.ts`, tested with a mocked
  Drive: `drivePlan` folders parents first, an older export of the same project trashed, files > 4 MB through `uploadLarge`) writes **LOOPVX/Ableton/<name> Project/…**
  (folder role `ableton`). Google Drive for desktop puts it on the Mac; the Bridge's `projscan` looks in `~/Library/CloudStorage/GoogleDrive-*/<My Drive | Meine Ablage …>/LOOPVX/Ableton`
  (and `/Volumes/GoogleDrive`) for folders with a `.als`, lists them newest first in a `umenu`, and `projopen` runs macOS `open <set>.als` (Live asks to save the current set).
  Opening the page scans. The LOOPVX project JSON / samples in LOOPVX/Projekte + Samples are **not** read directly: on disk the files carry no app properties, so sample ids cannot be
  mapped to files; the export is the reliable route. `tests/abletonProjects.test.ts` (fake CloudStorage folder, `open` mocked).
- **Templates in LOOPVX, Live → LOOPVX, instruments** (Karl: "build the new things, then I test the Bridge"; `supabase/plugin.sql` second part, applied 2026-11-27):
  tables `ableton_templates` (user, name, data jsonb; primary key user+name) and `ableton_inbox` (id, user, name, data), RLS select/delete for the owner; the Bridge reaches them
  only through security-definer functions that take the plugin key (`plugin_user` internal; `plugin_save_template` (same name any case replaces, max 20, 1 MB),
  `plugin_delete_template`, `plugin_templates`, `plugin_send_project` (inbox max 20, 4 MB)), called from `loopvx-net.js` `rpc()` straight on Supabase REST with the publishable
  key (no Vercel function). **Template sync**: a saved template goes up when a key is set, `hello` pulls `plugin_templates` and merges (`mergeTemplates` in layout.js: one per name,
  newer `savedAt` wins, max 20) and pushes this Mac's templates LOOPVX lacks; delete deletes there too; offline nothing changes. **App**: "Track bauen" → "Aufbau aus deiner
  Ableton-Vorlage" (`lib/abletonTemplates.ts`: `loadAbletonTemplates`, `templatePlanSections` = the template's sections with `mute` for every role the template has tracks for that
  plays in less than half the section; `buildTune(…, template)` takes that shape before references and plan, scaled to the length). **Live → LOOPVX**: Bridge page Projekte "An
  LOOPVX senden" → `sendset()` (live.js: name from the set's file, locators, every non-group track's arrangement clips with start/end/marker/loop, audio `file_path`, MIDI notes via
  `get_notes_extended`, else `get_notes`) → `plugin_send_project` → app Projekte panel "Aus Ableton" (`lib/abletonInbox.ts`) → `projectFromAbleton` (`lib/abletonImport.ts`, tested:
  tempo, key, markers from the cues, the arrangement moved to bar 1, MIDI clips with their notes (looping clips repeated, notes cut at the loop and clip end), audio clips find their
  sample in the library **by file name** (basename, any case), the missing files are named in the toast). **Instrumente einsetzen** (Projekte page): every MIDI track without a device
  gets `Track.insert_device` by name (Drum Rack / Operator / Drift / Wavetable); that function is from Live 12.3's LOM as far as known, the status says when Live made nothing.
  Tests: `tests/abletonSync.test.ts` (fake database), `abletonLive` (sendset, instruments), `abletonLayout` (`mergeTemplates`), `src/lib/abletonImport.test.ts`, `abletonTemplates.test.ts`;
  checked in Chromium with a mocked database: inbox → project (155 BPM, F minor, Kick with the library sample, Lead with 8 notes, markers), the template chip and its strip.
- **Page "MIDI"** (Karl: "kick MIDIs, hihat 16ths, offbeat … basic drum and synth MIDIs (trance, techno, hard techno, melodic techno) so I need not open the piano roll; my Deskimon should work too"):
  pure `ableton/src/loopvx-patterns.js` (ES5, tested in `tests/abletonPatterns.test.ts`): `drumPattern(kind, bars, rack)` = kick / offbeat (open hat) / hats16 (accented off 16th) / clap 2+4 /
  ride 8ths / perc / beat (kick + offbeat + hats + clap) / roll (halves → 16ths, rising velocity); on a Drum Rack the GM pads (`DRUM_RACK`: kick 36, snare 38, clap 39, hat 42, open hat 46, perc 47, ride 51), else C3 (a
  Simpler plays the sample unchanged). `synthPattern(genre, kind, root, minor, bars, seed)` = riff (a two-bar cell like `packRiff`, a 16th fill every 4th bar) / acid (303 16ths, slides = overlapping notes) / screech (one long high note every 2 bars) / bass (trance rolling, hard techno & schranz off-16th
  rumble, techno/melodic offbeat 8ths) / chords (pads for trance/melodic, offbeat stabs) / arp, genres hard-techno, techno, melodic, trance, schranz (Phrygian in minor), always in the set's key, seeded (every press
  a new seed). Flow: a button → `patternctx <kind>` (live.js: `view selected_track`, MIDI?, first device `DrumGroupDevice`, key, playhead, `view highlighted_clip_slot`) → net.js `pattern` (genre / Länge 1-2-4-8 /
  Ziel Session-Arrangement from the page's tabs, no network) → `placeclip` (live.js: the highlighted slot or the next empty one below, `create_clip`; or `Track.create_midi_clip` at the playhead's bar; notes via
  `add_new_notes`, else the old `set_notes … done`, checked by reading them back; clip named "Kick 4/4" / "Trance Riff (A minor)"). Patterns are 4/4. **Deskimon**: every button and tab is a Live parameter, so
  Live's MIDI mapping (Cmd+M) triggers them; `docs/deskimon-midi.md` suggests channel 16 notes 32-43 (the app ignores them). Tests: `abletonLive` (fake set: slot, arrangement, old note API, audio track refused),
  `abletonNet` (no request, variants), `abletonBuild` (five pages, every pattern message into `deferlow`). Not run in Live; `add_new_notes` with a JS object is the documented Max 8.2+ form.
- **Connected to the app, Splice-Bridge layout** (Karl after his first test: "vocals work, but no connection to Songtext or Projekte, I don't want to see the key all the time, better UI"):
  `supabase/plugin.sql` third part (applied): tables `song_texts` (the app's saved song texts, RLS own rows; `lib/songTextSync.ts`: `syncSongTexts` pushes on every change of the list and
  merges the Bridge's texts in when AI Songtext opens, `mergeSongTexts` tested) and `ableton_exports` (`recordAbletonExport` after `saveExportToDrive`); RPCs `plugin_songtexts`,
  `plugin_save_songtext` (same title replaces), `plugin_exports`. Bridge: the Songtext menu lists Gemini ideas and then "★ <title>" for every LOOPVX song text (`menuItems`), "In LOOPVX
  speichern" saves the Vocals page's text (`songsave`); Projekte lists the exports the app recorded, also those Google Drive for desktop has not brought to the Mac yet ("(noch nicht auf
  dem Mac)", opening explains). Layout: device 620 px = a 100 px sidebar (LOOPVX mark, the page `live.tab` vertical with 6 rows, "⚙ Schlüssel" toggle) + the 520 px page area (every
  presented box but the sidebar is shifted by `SIDE`); the key row (`keylabel`/`keyfield`/`Key`) starts hidden, ⚙ shows it, net.js sends `keyrow 1` on hello while no key is saved and
  `keyrow 0` after saving. Status line at y 88..144. Tests: `abletonSync` (song texts, exports), `abletonBuild` (sidebar, hidden key row), `abletonProjects`. Not opened in Live.
- **Whole-patch test** (`tests/abletonPatch.test.ts`, 2026-11-28): the built patcher is interpreted object by object (route, prepend, trigger, sel, message boxes, live.*, textedit, umenu,
  thispatcher), with the real net.js (max-api mocked, a local server for api/ and the RPCs) and live.js (vm, fake LiveAPI), and clicks travel through every wire: key row, page switch,
  Songtext → Übernehmen → Vocals fields, Generieren → audio clip, MIDI buttons → clips, every Arranger / Vorlagen / Projekte button answers. It found two bugs the unit tests could not:
  five `nroute` wires one outlet off since the MIDI page (MIDI buttons and Songtext ideas did nothing) and **scripting names with spaces** ("Hats 16tel", "Nur Vocals": `script show`
  reads one word, so those boxes never showed or hid). Now `p.wire(route, dst, '<selector>')` looks the outlet up by name, and `param()` gives every live.* a one-word `varname`
  (`scriptName`: `p_Hats_16tel`; the parameter long name keeps the spaces). Add any new route selector or page box and this test covers it.
- **LOOPVX window and Mac installer** (Karl: "too basic; a plugin as .dmg to install, a window I can move, a cool design like top plugins"; he chose Max for Live + a window over a VST3/AU, which
  could not drive the arrangement, and has an Apple Developer account): `ableton/src/loopvx-ui.html` (one file, no framework: sidebar AI Vocals / AI Songtext / AI Arranger / Vorlagen / Projekte /
  MIDI with pads, key box, status bar; LOOPVX dark + lime) runs in a **[jweb] inside the floating subpatcher `p LOOPVX`** (`windowPatcher()` in build-ableton.js, 980 × 660, opened by the sidebar
  button "⧉ Fenster" → `open` → `pcontrol`). The page talks through `window.max`: `outlet('node', sel, …)` / `outlet('live', sel, …)` → `route node live` → net.js / `deferlow` → live.js (same
  selectors as the device); everything the scripts report for it comes back through `routepass status keyset promptset … setinfo` (net.js and live.js outlets) into the subpatcher's second inlet,
  `bindInlet` per selector (menus as clear / append / set). net.js sends `uiurl` (its own folder, `encodeURI`) → `prepend url` → jweb, and echoes `prompt`/`lyrics`/`arrprompt`/`theme` as `…set`, so
  the device fields and the window never disagree (a stale device textedit would overwrite the window's text on "Generieren"); live.js `setinfo` = tempo · key for the header. Opened in a normal
  browser the page runs a demo (`demoReply`). **Installer**: `.github/workflows/bridge-installer.yml` (macOS runner, by hand and on pushes to main touching `ableton/**`): build-ableton.js → the ZIP
  → `pkgbuild` (payload in /Library/Application Support/LOOPVX/Bridge, `ableton/installer/postinstall` copies it as the console user into ~/Music/Ableton/User Library/Presets/Audio Effects/Max Audio
  Effect/LOOPVX, never touches ableton.json) → `productbuild` → `productsign` with secret `DEVID_INSTALLER_P12` (base64) + `DEVID_INSTALLER_PASSWORD` when present → `.dmg` (pkg + LIES MICH) →
  `notarytool` with the iOS release's ASC API key + `stapler` (signed only) → artifact and the prerelease **`bridge-latest`** (PluginPanel "Installer für den Mac (.dmg)" links to it; the repo is private,
  so GitHub asks for the login). Tests: `abletonPatch` (window: url, open, node/live both ways, echo), Chromium screenshots of the page in demo mode. **Not run in Max/Live; the installer never ran
  on a Mac from here** (the workflow needs the macOS runner; signing needs Karl's Developer ID Installer certificate as the secret).
- **Keys** (`supabase/plugin.sql`, applied 2026-11-27): table `plugin_tokens` (only the SHA-256 hash, owner may list/delete, max 10), `create_plugin_token(label)` (signed in,
  returns "lvx_" + 48 hex once), `plugin_email(token)` (anon may call; the key is the secret; updates `last_used`). `authorize` (`api/_lib/auth.ts`) takes header
  `x-loopvx-plugin` when there is no Bearer token, trades it for the e-mail and applies the same `ALLOWED_EMAILS` / `anyUser` rules (`tests/pluginKey.test.ts`). No new function
  (Vercel's function count): the devices call `api/vocals` and `api/arrange` as they are.
- **Devices** (`ableton/src`, built by `scripts/build-ableton.js` into `public/ableton/` from `copy-web-assets.js`, i.e. on `npm install` and in the Vercel build; git-ignored):
  `LOOPVX AI Vocals.amxd` / `LOOPVX AI Arranger.amxd` (audio effects, audio passes through `plugin~` → `plugout~`; `.amxd` = "ampf" header + patcher JSON, format and object
  attributes copied from the public m4l-voicememo build script), `loopvx-net.js` ([node.script]: settings file `~/Library/Application Support/LOOPVX/ableton.json` with key and texts,
  HTTP to the app, vocal files to `~/Music/LOOPVX/AI Vocals`), `loopvx-layout.js` (pure, ES5 + CommonJS: `roleFromName` from track names, `cleanSections` like `parsePlan`,
  `layoutArrangement` with the app's SPANS, pre-drop gap and vocal chops, `firstFreeBar`), `loopvx-live.js` (Max classic [js], ES5, LiveAPI). UI: textedits (sent on the button
  via bang), `live.tab` Takte, `live.text` Nur Vocals / Generieren / Arrangieren / Speichern, status comment, plugin key row.
- **AI Vocals**: on an audio track; tempo, key (`root_note` / `scale_name`), song time from the set; `api/vocals` with the key; the file is placed with Live 12's
  `Track.create_audio_clip(path, beat)` at the bar of the playhead, else the first free session slot (`ClipSlot.create_audio_clip`, 12.0.5+), else the status names the file.
- **AI Arranger**: one session loop per track (selected scene first; groups skipped), roles from names, Gemini plan from `api/arrange` (club default when Gemini fails, a 4xx
  is shown), copies with `duplicate_clip_to_arrangement` behind everything already in the arrangement (never overwrites), loops tiled at their own length and left out where
  they would run past a section (Live cannot cut a copied clip), FX tracks with a clip of up to 2 bars on each drop, locators named after the sections, inside
  `begin_undo_step` / `end_undo_step`; the Live side counts the clips Live really made.
- **Aufbau-Vorlagen** (Karl: "the AI Arranger should save my Ableton project as a template so I have 20 presets and build new projects like that"): a column right of the
  arranger (device 700 px wide: `umenu` of templates, name field, "Als Vorlage speichern" / "Mit Vorlage bauen" / "Vorlage löschen"). Save = `capture()` in the Live script
  (locators, every non-group track's name / MIDI / colour and its unmuted arrangement clips' spans) → `templateFromSet` (layout.js): origin = the first clip's bar, per track
  merged **bar ranges**, sections from the locators inside the arrangement (else 8-bar phrases where the playing set changes, `sectionType` from names or what plays). Kept in
  `ableton.json` (`upsertTemplate`: same name replaces, newest first, max 20 = `MAX_TEMPLATES`). Build = `tplscan` → `missingTracks` → `ensure()` creates them
  (`create_audio_track` / `create_midi_track` -1, name, colour) and scans again → `layoutFromTemplate` (`matchTemplate`: same name, else same role) tiles each session loop into
  its template track's bar ranges (gaps kept) behind the arrangement's end, plus the locators; with no loops yet only tracks and locators are made and the status says to add
  loops and build again. Devices, instruments and the mixer are not copied (not possible through the LOM): Live's own "Save Live Set as Template" does that.
- **Vorlagen and Projekte fixes** (Karl, 2026-11-28: "Vorlagen und Projekte geht noch nicht so gut"): `missingTracks` used to compare names only, so building from a template made an empty "Top Loop"
  next to the user's "Hats" (same role), that empty track then took the template slot by name and the user's loop was skipped ("nicht in der Vorlage"). Now it asks
  `matchTemplate` (name or role) and never creates template tracks that never play; `matchTemplate` matches tracks **with a loop first** (name, then role), then the empty ones,
  so empty tracks left from the old bug do not block either. `trackRole` reads the role from the loop's name when the track has Live's default name ("3 Audio", `plainName`).
  `collect` (live.js) takes the **shortest unmuted arrangement clip** as the loop when a track has none in the session (`fromArr`; `duplicate_clip_to_arrangement` with an
  arrangement clip is untried in Live: the status counts what Live really made). Projekte also looks in Drive's mirror mode (`~/My Drive`, `~/Google Drive/My Drive`, Backup
  and Sync `~/Google Drive/LOOPVX`), tells when macOS refuses `~/Library/CloudStorage` (EPERM: Festplattenvollzugriff for Live), and finds unzipped exports in Downloads /
  Music/LOOPVX / Desktop (only folders with `Projekt-Info.txt` or `LIES MICH.txt`, also one level down); the same name twice keeps the newer; menu "Name · 28.11." (+ "(Download)").
  Choosing a template or project writes its sections / path into the status line. Tests in abletonLayout, abletonLive, abletonProjects. **Not run in Live.**
- **SESSION NOTES** (Karl, 2026-12-05, with a six-skin design sheet: "a note taking feature in LOOPVX, and an extra Max for Live plugin", LOOPVX lime instead of the purple, "LOOPVX" instead of the sheet's brand; changed the same day: "no check boxes, fixed numbers 1 to 8 per row, Dark Chrome, English, no filled text, just the big window, bigger text"):
  a production checklist, **5 categories (DRUMS, BASS, SYNTHS, VOCALS, FX) x 8 rows**, each row a fixed number 1-8 and a text (no checkbox, no progress count, no example texts: new notes start empty), footer PROJECT / BPM (automatic) / KEY / GENRE / DATE (dd.mm.yyyy).
  The saved shape still has the `done` flags (`d`) so the app, the Max device and the VST3 read each other's state; nothing sets them. **App**: pure
  `lib/sessionNotes.ts` (tested: `defaultNotes` (empty), `cleanNotes`, `setTask/setInfo`, `clearTasks/resetInfo`, `notesText` = numbered lines), `Project.notes` (saved, undone and Drive-synced like any project data; edits through `updateProject(..., { reschedule: false, merge: true })`), panel `notes` (`NotesPanel.tsx`: five
  columns, one category at a time with tabs on a phone, a text is saved on Enter / blur, the two resets ask with `confirmDestructive`, "Copy as text"; the panel's texts are English like the plugins), command "Session Notes …"
  (Erstellen), deep link `?open=notes`, and the Ableton export's `Projekt-Info.txt` ends with `notesText` when the project has notes. **Max for Live device `LOOPVX Session Notes.amxd`** (second device in the same ZIP/installer, `scripts/build-ableton.js` `sessionNotesDevice` + `notesWindow`, script
  `ableton/src/session-notes.js`, ES5; tests `tests/sessionNotes.test.ts` run the real script in a fake Max against the generated patch): an audio effect that only passes audio through
  (no DSP, no timers, no polling, no jweb). **Two views of one model**: the device in the chain (346 x 169 px, objects `c*`, only a strip: a device cannot be bigger) and the big window `[p SESSION NOTES]` (1300 x 540 px,
  objects `e*`, opened by `pcontrol`, **opens by itself on load** (`mode` defaults to 1, closing it with COMPACT is remembered), header LOOPVX / SESSION NOTES / PRODUCTION · MIX · DESIGN, footer, skin menu, reset buttons CLEAR ALL TASKS / RESET INFO, text 15 pt); the script owns the model and writes it into both views by
  scripting names (`getnamed`, `message('set' …)`), so nothing is duplicated and switching loses nothing. The row number is a `comment` (`cn_c_r` / `en_c_r`). **Skins** are only colours the script sends (`SKINS` in session-notes.js: CHROME LIME, **DARK CHROME default** (skin 1), BLACKOUT, TITANIUM (keeps a cool blue, #5cb8f0), LIME CYBER, PURE SILVER; panels use gradient `bgfillcolor`, no images). **Persistence**: the whole model is one URI-encoded
  symbol in a hidden `pattr` with `parameter_type 3` (Blob) and `parameter_enable 1`, so Live saves it with the set; the script never writes before the user changes something (a restored
  state may still arrive after `live.thisdevice`), ignores an echo of its own state, and repairs a damaged one. A long task is stored whole, shown clipped in the narrow compact field, full in
  the `hint` (Live's info view). BPM: a `LiveAPI` observer on `live_set tempo` (one callback per change). Resets: a second click
  within 3 s ("SURE? CLICK AGAIN"; Max has no confirm dialog; a press+release double event counts once). A text is committed on Enter / Tab (read from the textedit's `text` attribute, so the "text" selector
  question of textedit's output does not matter); clicking away without Enter does not commit. **NOT run in Max or Live** (no Mac here): to check there: the Blob `pattr` really restores after
  reopening a set (if the device comes up empty, that is the first suspect), the gradient `bgfillcolor_*` attribute messages, `getattr('text')` on a textedit, `pcontrol` open / close
  of the window, and `textbutton` output (the script ignores a repeat within 250 ms). The preview images of the six skins were drawn from the generated presentation rects, not by Max.
- **Session Notes as VST3 / AU** (Karl, 2026-12-05: "ich will ein vst plugin haben für das session notes plugin"): JUCE 8 project in `plugins/session-notes` (CMake, FetchContent; VST3 on Windows/Mac/Linux, AU on Mac).
  The same model and JSON as the Max device and the app (`Source/Model.*`, `{v,t,d,i,skin,mode}`, repaired when damaged), pass-through audio, BPM read from the host's play head, the state is saved by the host
  (`getStateInformation`); editor = only the big view (1300 x 540, scaled with the window, fixed aspect; the KLEIN/GROSS switch is gone, `Model.mode` is always 1), a fixed row number 1-8 instead of a checkbox (no progress count; the `d` flags stay in the JSON), empty rows and Dark Chrome (skin 1) by default, English texts, 15 pt row text, six skins as colours, two resets with a confirm. `Tests/ModelTests.cpp` (`ctest`, only the
  LOOPVX category: JUCE's own tests fail as root in the sandbox). `.github/workflows/session-notes-vst.yml` builds Mac/Windows/Linux, runs the tests and **pluginval** (level 5, no GUI tests) and publishes the ZIPs to
  the release `session-notes-latest` (PluginPanel button "Session Notes VST3 / AU"). Built and model-tested on Linux here; **pluginval was not run locally** (the sandbox refused to run the downloaded binary), the editor was
  never looked at or opened in a host; Mac plugins are signed with Developer ID Application (secrets `DEVID_APP_P12` + `DEVID_APP_PASSWORD`, hardened runtime, timestamp) so the DMG can be notarized; without the secrets they are ad-hoc signed. **Mac installer** (Karl: "dmg installer, not move the files on my own"): the Mac job also builds `LOOPVX-Session-Notes.dmg` (pkgbuild payload `Library/Audio/Plug-Ins/VST3` + `Components`, install-location `/`, id `com.loopvx.sessionnotes`, postinstall clears quarantine; `productsign` and notarize only when the Bridge installer's secrets `DEVID_INSTALLER_P12/PASSWORD`, `ASC_KEY_*` exist, else unsigned) and uploads it to `session-notes-latest`. Never run on a Mac from here.
- **Offline** (Karl: "without internet the arranger can use the 20 templates anyway"): templates never touch the network or the key (`tests/abletonOffline.test.ts` spies on `http.request`);
  "Arrangieren" without a key uses the club default (`defaultSections`) instead of Gemini, and network failures read as German sentences (`netText`).
Tests: `abletonLayout`, `abletonNet` (net script against a local server, max-api mocked), `abletonLive` (live script in a vm against a fake LiveAPI set), `abletonBuild` (header,
every wire on real inlets/outlets, presentation inside 169 px, scripts ES5, ZIP). Checked in Chromium: panel, key, download. **Never opened in Max or Live** (no Mac in the
sandbox; compared on 2026-11-27 with real public devices: chrono_grid.amxd (saved by Max: the same `ampf`/`meta`/`ptch` header; its `textedit` output goes into `route text`, so the
word "text" leads the message, which `joined` strips; `umenu` items as an array), Loom-Control.amxd (`node.script <file>` beside the device, `live.text` parameters)): if a device does not load or a button does nothing, look at the Max Console first (object attributes are the likeliest suspects: textedit `outputmode`, `live.text`
button mode); `Track.create_audio_clip` is from the Live 12 LOM as documented, not tried.

## Not done yet

App Store build (EAS; never tested on a real device natively; the effect graph and sample instrument
use WaveShaper/Convolver/StereoPanner, which react-native-audio-api implements natively but nobody
has heard on a phone yet).

MIDI notes: a clip with `notes` is a MIDI clip and plays its track's instrument (`track.synth`: an
oscillator; `wave: 'sample'` = a library sample, original pitch on C3 = 60, Ableton naming;
`'kick'` / `'noise'` = synthesized drums). Drum instruments get drum patterns and ring out like
one-shots (`noteHold`). Track effects incl. `pump` (beat ducking, scheduled per window like the
metronome) live in `mixgraph.ts`, which also holds the master soft limiter (`createLimiter`: live and
offline, transparent below 0.8 FS) that replaces hard clipping on hot mixes.
Effects (`track.fx`) change through `updateProject(…, { reschedule: false })`: `syncMixer` applies
them to the running graph, rescheduling would restart every voice.

## Community (friends, shared samples, chats, collab rooms, video calls)

Same database as the original web app (`xcharlyw/loopvx`), in the "Loopvx" Supabase project; the SQL is `supabase/community.sql`
(already applied; idempotent, run it again after changes). Panel `community` (TopBar pill "Community" on desktop; on a phone an icon-only pill (people icon + badge)
between ☰ and Export, so a wide iPhone keeps one row; also ☰ → Ansicht → "Community: Freunde & Chats"; unread count as a `Badge` on the pill), tabs `state.communityTab` = Chats / Samples / Freunde.
- **Profiles** (`profiles`: unique `@handle` a-z0-9_ 3-20, display name; e-mail never shown) are created on the first visit.
  **Follows** are one-way; a mutual follow makes **friends** (`friendIds`, `relationTo` in pure `lib/sharing.ts`, tested).
- **Shared samples** (`community_samples`, private bucket `community`, files under `<user id>/`): visibility `friends`, `public` or
  `private` (only the rooms it was sent to; issue #93: until #98 every share failed with "new row violates row-level security policy" because
  insert … returning could not see its own row; `socialErrorMessage` now words such Postgres/Storage errors in German). Second pass for #93 (2026-12-09): the whole flow was run against a local Postgres 16 with `community.sql` and stubbed auth/storage (friend sees friends/public/chat samples and their files, a one-way follower only public): the database was fine. App fixes: `shareRow` (sharing.ts, tested) leaves out values the table checks refuse (tempo outside 40-250, unknown category → other, name ≤ 120); audio that is neither on the device nor in Drive gives a clear message instead of an empty upload; the Samples tab reloads every 30 s and has "↻ Aktualisieren" (a friend's share used to show only after reopening the panel); `shareDoneText` warns when a friends share reaches nobody (no mutual follow) and `emptySharedText` explains an empty list by the follow state. Not tried with two real accounts. **Samples tab (issue #156)**: chat-only samples (`private`) are no longer listed there, only in their chat (`inSamplesTab`; the visibility switch of your own is Freunde ↔ Alle); every row has a ▶ button (`togglePreviewShared` in community.ts: the library copy if imported, else downloaded from storage once, decoded and played through `engine.startPreview` at the project tempo, a second tap stops; small cache of 12 buffers) and a bar of **reactions** (❤️ = like, 🔥 🤯 👏 😍; `REACTIONS`, `reactionSummary` in sharing.ts, tested) and **comments** (💬 n opens the list and a field, max 500 characters, `cleanComment`; you delete your own, the sample's owner any on it). Tables `sample_reactions` / `sample_comments` at the end of `community.sql`: whoever may see the sample (`can_see_sample`) may react and comment; checked against the local Postgres (a friend likes and comments, a non-friend is refused, the owner deletes). Reloaded with the list (every 30 s), no realtime. `lib/community.ts` uploads `readSampleData` bytes and imports with `storeSampleAudio`
  as `community:<id>` in folder "Geteilt/<author>" (then Drive sync carries it like any sample). Such samples are not shared on (`isShareable`).
- **Rooms** (`rooms`, `room_members`, `messages`): one DM per pair of friends (`open_dm`), collab rooms with max 6 members
  (`create_collab`, any member adds own friends with `add_collab_member`, `leave_collab` deletes an empty room), unread via
  `room_activity` / `mark_room_read`. `lib/social.ts` holds the state (`useSocial`), loads profiles lazily (`nameOf`) and listens to
  `postgres_changes` INSERTs on `messages` (RLS decides who receives them; toast + unread when the room is not open).
  `watchSocialAuth` (App) resets everything on sign-out and ends a call. Friend ids in a component: `useFriends()` only; `useSocial((st) => friends(st))`
  returns a new array per call and crashed the panel with React #185 (render loop; `social.test.ts`).
- **All permissions live in RLS + security-definer functions** (only friends DM / join collabs, messages only as yourself in your
  rooms with your own samples attached, storage reads follow the sample visibility). Checked against Postgres 16 with stubbed
  auth/storage; never decide access in the client.
- **Profile pictures**: `profiles.avatar_url` (public bucket `avatars`, `<user id>/avatar.jpg`, 1 MB, own folder only). Freunde tab → tap the
  picture / "Profilbild": `pickAvatarImage` (`avatarImage.web.ts`: centred square via `coverCrop`, 256 px JPEG; native `avatarImage.ts`: the file as is,
  max 1 MB, no scaling module) → `setAvatar` (upload + `?v=<time>` so the new picture is not cached). `Avatar.tsx` (expo-image, initials without a
  picture) in people rows, the chat list (DMs), messages and the incoming-call banner.
- **Push notifications** (Web Push; Karl: "when I write someone or start a video call he gets a notification"): `public/sw.js` (service worker:
  shows every push, Safari revokes subscriptions whose pushes show nothing; `tag` per room replaces the older one; a call needs a tap;
  `notificationclick` focuses the app and posts `loopvx-open`, or opens `/?room=<id>`), `public/manifest.webmanifest` + `src/app/+html.tsx` (Expo's
  default head plus manifest and iOS home-screen tags). **iPhone: only in the app added to the Home Screen (iOS 16.4+)**; in a Safari/Chrome tab
  `PushToggle` explains that (`pushStatusOf` in pure `pushMath.ts`, tested). `push.web.ts`: `enablePush` (permission prompt first, iOS needs the
  tap's activation; key from `GET /api/push`; renews a subscription made with another key; `save_push_subscription`), `watchNotificationTaps`
  (App: opens the room). Native `push.ts` = unsupported. Sending: `sendMessage` → `notifyRoom` → `api/push.ts` (caller's token; the database
  function `push_targets` only answers the author of a message younger than 5 min, once (`messages.notified_at`), with the other members'
  subscriptions; no service-role key needed, the endpoints are useless without the VAPID key) → `web-push` with `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`
  (Vercel env, set 2026-10-23; changing them invalidates every subscription); 404/410 → `forget_push_endpoint`. Text in `pushPayload` (tested).
- **Call messages**: `messages.kind = 'call'` ("Video-Call gestartet"): `startOrJoinCall` (RoomView) joins and, when nobody else is in the call
  1.5 s after the presence sync, `announceCall` posts it (→ push "📹 <name> ruft an"). In the app it sets `incomingCall` → `IncomingCall.tsx` banner
  (Beitreten / ✕, gone after 60 s); in the room it is a row with "Beitreten".
  Checked in Chromium: SW push via CDP `ServiceWorker.deliverPushMessage` shows title/body/tag/link, a second push of the room replaces the first,
  `/?room=` opens the panel and is removed from the URL. **Not checked**: delivery through a real push service (Apple/Google) and on an iPhone.
- **Video calls** (`lib/call.ts`, pure `callMath.ts`): WebRTC mesh, max 4, inside a room; signaling over the Realtime channel
  `loopvx-call-<room id>` (presence + broadcast), STUN built in, optional TURN via `EXPO_PUBLIC_TURN_URL/_USERNAME/_CREDENTIAL`.
  Web and the **iPhone app** (`callsSupported`): natively `react-native-webrtc` (155, Expo config plugin `@config-plugins/react-native-webrtc` with the camera/microphone texts in app.json) is loaded only when a call starts (`loadWebrtc` in the `webrtcGlobals(.web).ts` pair: `registerGlobals()` gives RTCPeerConnection / MediaStream / navigator.mediaDevices, so call.ts is the same code); `VideoTile.tsx` (native) renders `RTCView` (own preview mirrored), `VideoTile.web.tsx` a DOM `<video>`. **The native call has never run on a device**: check the camera prompt, a call between the iPhone and a browser, and whether the app's own audio (react-native-audio-api's session) still plays during and after a call (WebRTC switches the iOS audio session to play-and-record). `CallDock` keeps the call visible while producing. Checked with two Chromium
  tabs and fake media in the original web app (same code); not yet tried on a phone or with real accounts.


## Live collaboration (one project, several people)

Karl: "see who does what: everyone has their own mouse in the call with their own colour". Chat room (`RoomView` → `CollabSection`): "„<Projekt>“ teilen" (`startCollab`) shares the open project, "Mitmachen" (`joinCollab`)
opens the shared one (it is saved as a project with the host's id on the guest's device), "Verlassen" (`stopCollab`). Transport: Supabase Realtime channel `loopvx-collab-<room id>` (presence = members with
`host` flag; broadcast `hello` = a guest asks, the host answers with a `snapshot`; `chunk` = JSON messages split into 90 k pieces, `ChunkCollector`; `cursor`). Pure part `lib/collabMath.ts` (tested): `diffProject`
(tracks by object identity, removed tracks, order, `META_KEYS` settings), `makePatch` / `applyPatch` = **last writer wins per track and per setting** with a `Rev` {at, by} (`nextRev` is later than every rev seen;
equal times go to the larger user id), so every device ends with the same project whatever order messages arrive in; `colorFor(userId)` (same colour everywhere), `rowAt`. Runtime `lib/collab.ts`: the store is watched
(`subscribeStore`), own edits are sent 120 ms later as a patch (a pending one goes out before a remote patch is merged), remote patches go in through `applyRemoteProject` (saved and heard, **no undo step**; undo of
your own edit after someone else's can overwrite theirs). **Samples**: everything the project plays is uploaded once as a **private community sample** plus a chat message in the room (that message is what lets room members
download a private sample, `can_see_sample`), and arrives on the other devices under the same sample id in "Geteilt/<name>" (`driveId` stripped). Arrangement (`ArrangeView`): pointer / finger positions are sent as
bar + track + height in the row (`sendCursor`, ≤ 20/s), the others' pointers are drawn in their colour with the name (`CollabCursors`, gone after 20 s idle), clips someone else changed get a frame in their colour for
1.8 s (`flashes`). Only the arrangement shows pointers (not session, mixer, piano roll). **Never run with two real accounts** (no Supabase login in the sandbox): check sharing, joining, a sample brought in by a guest,
and two people editing the same track at once.

## Kick kinds (finished kick vs. punch, rumble, bass)

Karl: "tell Kick Loop/Shot (finished, with bass or rumble) from Kick Punch, Rumble, Bass; a new project says only Kick, not Kick + Bass; the auto arranger takes only finished kick loops or shots."
`lib/kickKind.ts` (pure, tested): `kickKindOf(sample)` = the kind the user set in the sample editor (`Sample.kickKind`, "Kick-Art" row), else read from the file and folder name: a "kick" word
(kick, bd, bassdrum) is **finished** (also "Kick Rumble Loop" / "Kick Bass Loop") unless it says punch; without it "rumble" is a rumble, "bass/sub/808" a bass; a sample the importer filed under
Kick that says nothing is finished. `isFinishedKick` (category kick + finished) is the only kick the arranger (`candidates`), the kit (`kitCandidates`, role kick) and the track builder
(`pickDrumShot`, the skeleton's `hasKick`) take; `isLowEnd` (rumble, bass) is never the synth loop either. With no finished kick the Kick track stays empty and the result says so. The default
audio track and category label is now **"Kick"** (`CATEGORY_LABELS.kick`, was "Kick + Bass"; stored projects keep their names). Library: kind tag on the row, kind filter chips, kind in the search text.

## Library types, loop / shot, favourites, loading onto tracks

Karl: "sort the library like Kick, Bass, Rumble, Punch, Drums, Closed Hihat, Open Hihat, Tops, Claps, Snares, Rides, Fx, Percussions, Grooves, Leads, Pads, Vocal, then shot or loop; a loop is loaded
straight as an audio file, a shot as a sample with a 4/4 kick MIDI; favourites to find my samples faster; name the track after the sample's category, a new audio or MIDI track when it does not fit the template".
- **Type** (`SampleType`, 17 kinds; `audio/category.ts`, tested): `typeHint(name, folder)` reads **whole words** (camelCase and `_ - + .` split them; "Stops" is no top loop, "That" no hat), the file name
  first, the two nearest folders only when the name says nothing. Order: vocal, "no kick / top loop" = Tops, kick (with rumble/bass in the name still a finished Kick, with "punch" a Punch), rumble, open hat
  (open + hat, oh) before closed hat (any other hat, ch), claps, snares/rims, rides/cymbals, tops, grooves, percussion (shaker, tom, conga …), a drum loop, effects (impact, riser, uplifter, sweep, crash …), bass
  (sub, 808, reese), pads/chords, leads (synth, pluck, arp, screech, stab, hoover …), a lone "hook" = vocal, a lone "punch". `TYPE_CATEGORY` derives the **coarse category** the arranger works with
  (kick/punch/rumble = kick, bass/lead/pad = synth, hats/tops/claps/snares/rides/perc/grooves = top, drums/fx = other: a full drum loop has its own kick, so it is never a top loop); `parseCategory` /
  `categoryHint` are that mapping, so uploads, the Drive import and Splice file new samples by it. `sampleTypeOf` (`lib/sampleType.ts`, tested) = `Sample.type` set by the user, else the name, else the coarse
  category (a category set by hand wins over a name of another group).
- **Loop / shot** (`sampleFormOf`): `Sample.form` set by the user, else "loop" / "shot, one shot, hit, single" in the name, else the length (under 3/4 bar = shot), else a tempo = loop, else a drum type = shot
  and anything else (vocal, fx, synth) = loop.
- **Favourites**: `Sample.favorite`, ☆/★ on the selected row and in the editor, chip "★ Favoriten", "favorit" in the search; synced like any metadata.
- **Library UI** (`browser/SampleList.tsx`): chips Alle / ★ Favoriten / the 17 types (colour = coarse category), second row Loops / Shots / project tempo / key; each row says "<Type> · Loop|Shot"; the editor
  (⋯) has Art (Auto: … or a type: sets the coarse category, `categorySet` and the low-end `kickKind` too), Loop/Shot (Auto or set) and Favorit instead of the old Kategorie and Kick-Art fields.
- **Loading** (`lib/loadPlan.ts`, tested; `placeSample` without a target in the arrangement → `loadSample` in actions.ts, one undo step): a **loop** is an audio clip (filling the loop region or 4 bars) on the
  track made for its type (`Track.sampleType`) or named like it, else on the template track that takes it (Kick ← Kick, Top Loop ← Tops/Grooves, Synth / Lead ← Leads, Vocals ← Vocal), else on a **new audio
  track named after the type** ("Bass", "Closed Hihat", "Fx" …). A **shot** is a **sampler** (`withSamplerSample`) on a MIDI track with a MIDI clip (`shotNotes`, `SHOT_PATTERN` on C3: kick/punch/rumble/drums
  4/4, bass/hats/tops/grooves on the off-beats, claps/snares on 2 and 4, rides on 8ths, percussion syncopated 16ths, vocal/lead/pad once a bar held, fx once): a MIDI track only takes it again when its sampler
  plays that very sample (loading never swaps a sound out), else a new MIDI track named after the type, "<Type> Shot" when the name is taken ("Kick Shot" next to the template's audio "Kick"). New tracks go after
  the last track of their coarse category. The browser's preview strip says where it goes (`loadPlanLabel`: "Auf Spur Kick", "Auf neue MIDI-Spur „Closed Hihat“"). A sample **dropped on a track header** still goes
  exactly there as before; the Session view keeps the old slot behaviour (`trackForSample`).
Checked in Chromium (1440 × 900) with uploaded synthetic WAVs: Kick Loop 150 → the Kick track (audio), Hard Kick Shot → new MIDI track with a sampler and 32 notes on 0, ¼, ½, ¾ of every bar, Closed Hat Shot
→ new MIDI track "Closed Hihat" with off-beats after Top Loop, Sub Bass Loop → new audio track "Bass" after Synth / Lead. **Not heard; not run on Karl's real library.**

**Hats, layers and favourites in the arranger** (Karl: "the offbeat hat track takes an Open Hihat, closed hihat shots become a 16th MIDI, the shaker layer for the open hat"; plus "prefer favourites" and
"use the fine types"): a closed hihat shot's pattern is **every 16th** (`SHOT_PATTERN.closedhat`, velocities 0.55 on the beat / 0.9 on the off-beat 8th / 0.7 between, `velocityAt`), also when loaded from the
library. "Track bauen" (`buildSkeleton`): the **Offbeat Hat** prefers an open hihat (`pickDrumShot`: type `openhat` +3, a favourite +0.5; a track loaded as "Closed Hihat" is never taken as the offbeat hat);
`layer()` adds, when the library has them, **"Hihat 16tel"** (`built: 'hat16'`, a closed hihat **shot** on a sampler with the 16th bar, plays as a topLoop from the intro on), **"Percussions"** and **"Rides"**
(`built: 'perc' / 'ride'`, a shot = sampler with its pattern, a loop = audio track with the loop's length; `pickLayerSample`: material, near the tempo, ≤ 16 bars, favourites first). The user's own track of that
type (`Track.sampleType`) is kept instead. New arranger role **`layer`** (`roleOf`: `built` perc/ride or `sampleType` perc/ride) plays **only in the drops** (`SPANS.layer`). Mix: low cut 300/200/300 Hz,
small reverb sends on perc/ride, levels -15/-14/-16 LU (`MIX_LEVEL`). **Favourites**: `chooseKit` +1.5 per favourite part, the arranger's library pick takes a favourite among the near loops, the drum/synth/layer
pickers prefer them. **Top loop kind**: the kit's top (+2.5, more than the same-pack +2) and the arranger's pick prefer type Tops/Grooves over a hats-only, percussion or ride loop (those are layers now), so a
PYREZ percussion loop is no longer the top loop when a real top loop exists. Tested (trackBuild.test.ts, kit.test.ts, sampleType.test.ts); **not checked in the browser, not heard**.

**Library neu einsortieren** (Library → folder bar ⋯ → "Neu einsortieren", `ui/browser/Resort.tsx`, pure `lib/resort.ts`, tested): files the **existing** library by the whole-word rules above. `resortPlan` lists the samples whose
category the rules now read differently (`categoryHint`: a name or nearest folder that names something); the card shows each as "Kick → Top Loop", a tap takes one out, "n einsortieren" applies (`upsertSamples`, so Drive sync
carries it), "Rückgängig" restores the old categories. Left alone: stems, takes, renders and generated vocals (`isMaterial`), and every sample whose category the user set by hand (`Sample.categorySet`, set by the sample editor
when its category is changed; older hand edits are unknown and show in the list to untick). A name that says nothing keeps its category, except a label that only the old fragment rules could have given ("Stops" = top): that becomes Other.
Checked in Chromium (iPhone 14 Pro Max): 3 of 6 samples listed, the hand-set one and the stem untouched, apply and undo.

## Drive is the master copy (device = cache)

Karl: "no samples or project should store on device, all in Google Drive". LOOPVX needs a Google sign-in with Drive access (`SignInGate` in `App.tsx`, shown while `driveLinked()` is false; a first sign-in uploads what the device still holds).
Projects and samples live in LOOPVX/Projekte and LOOPVX/Samples; the device keeps only a cache:
- **Audio on demand**: a sync brings new remote samples as metadata only. `engine.loadBuffer` calls `engine.fetchAudio` (`fetchSampleAudio` in `sync.ts`: the LOOPVX copy, else the original `driveId` file) when a sample's audio is missing, stores it and decodes it. The old eager "heal" download in the sync is gone; "Fehlende Samples laden" still prefetches.
- **Cache limit**: after every successful sync `trimAudioCache` removes the audio used longest ago until the cache is under `CACHE_LIMIT` (400 MB), only samples whose Drive copy in LOOPVX/Samples has exactly the device copy's byte count (an empty or cut-short Drive file never counts; a file uploaded in this sync counts from the next listing) and never one the open project plays (`planEviction`, `cachePlan.ts`, tested; last use from `noteAudioUsed`, kv `audioUsed`), nor one a backup is reading (`pinAudio`). Everything that reads a sample's bytes for a file (`.loopvx` backup, Ableton sampler files, community share, "Herunterladen") goes through `sampleData` (sync.ts): the device copy, else fetched from Drive first; a fetch stores the sample's metadata as it is when the download ends, not as it was when it started. "Fehlende Samples laden" loads only what the open project plays.
- **Sync** starts 2 s after a change (was 8 s) and on every visibility change.
- Unavoidable local data: the Supabase session and Google refresh token, settings (kv), and the project/sample metadata list (a cache of what Drive holds). Offline there is no new audio: only what is cached plays.
A sample deleted while its audio downloads is not stored again (`fetchSampleAudio`), and `resetSync` (sign-out) bumps a generation so a sync still running drops its result instead of writing the old account's `synced` lists back (they would make every local project look deleted in the next account's Drive); tests in `syncSafety.test.ts` (sync.ts with Drive/storage mocked). Not fixed yet: a trimmed recording (no `driveId`) can't be re-uploaded if its LOOPVX copy disappears, and after switching Google accounts trimmed samples can't reach the new account. Checked: tsc, jest, web export. **Not tried against the real Drive or on a phone.**

## Device upload, MIDI files, synth sub-types (issues #65, #62)

"Vom Gerät hochladen" (`uploadFromDevice`, `lib/deviceUpload.ts`) picks **every file** (`type: '*/*'`: on an iPhone an `audio/*` filter greyed out .aif, .flac and .mid) and sorts by extension (`deviceFileKind`, `deviceFiles.ts`, tested; the MIME type only when the name says nothing, since browsers call a .mid "audio/midi"). Audio joins the library as before; a **.mid** becomes a MIDI clip on its own new MIDI track (`dropMidiData(..., newTrack)`) and is written to Drive **LOOPVX/MIDI** (`lib/midiFiles.ts`, role `midi`, same name = overwritten); Library → Orte › Aufnahmen has "MIDI aus Drive", a tap loads the file as a MIDI track again. MIDI files are no samples and have no row in the sample list. Other file types are named in a toast. Not tried on a real iPhone or against the real Drive.
**MIDI files in the Drive browser** (Karl: "MIDI import in LOOPVX does not work": his .mid files were in Drive, but Library → Google Drive listed only audio): `browserEntries` also returns `midi` (`isMidiFile`, driveImport.ts, tested: .mid/.midi, or a MIDI type without an extension; never a Google document), shown after the audio as ♪ rows with "＋ MIDI-Spur" = `loadDriveMidi` (a MIDI clip on a new MIDI track at the playhead; works in any Drive folder, not only LOOPVX/MIDI). Checked in Chromium (iPhone 13 viewport) with a mocked Drive.
Library types **Acid, Melodic, Seq, Screech** (`SampleType`, category synth like Lead; `typeOfWords` before Lead; a plain "MELODIC_SYNTH_LOOP" stays a Lead; the Synth / Lead template track takes all of them, `TEMPLATE_FIT`). "Library neu einsortieren" picks them up.

**Drive samples without audio in a `.loopvx`**: `packProject` writes a sample with empty data as metadata only and `unpackProject` brings it back with `data.length === 0` when it has a `driveId` (a sample without a `driveId` and without bytes is still dropped); `importProjectFile` stores such a sample's metadata only, and the audio is fetched on first play (`fetchSampleAudio`, original Drive file). That is how a project can be built outside the app against Karl's library (e.g. the Afterglow tune with the RY INFERNO SCHRANZ loops, ids `drive:<fileId>`). Loops in such a project sit as one clip per 8 bars, so a loop slightly longer than 8 bars cannot drift. Tested on the pack/unpack round trip only.

**Tonart nach Kick** (Karl: the melody "was not in key" next to his Schranz kick loops): a Schranz kick loop rings on a tuned note, and MIDI in another key clashes with it. Bearbeiten → "Tonart nach Kick (MIDI anpassen)" (`matchKeyToKick`, actions.ts) measures that note with `lowRoot` (`audio/rootNote.ts`, tested on synthetic kicks: long-term spectrum of the loop, 32768-sample Hann blocks, peak between 30 and 95 Hz with parabolic interpolation; `strength` under 3 = no clear tone, nothing is changed), sets the project key to `<note> minor` and moves every pitched MIDI clip by the fewest semitones (`matchKey`, `keyMatch.ts`, tested; drum kits, kick/noise instruments and the kick builder stay). One undo step. It takes the selected track's first audio clip, else the first clip on a kick track. **Never run on Karl's real kick loops**: the glide of a kick pulls the peak up by up to ~40 cents, so the note is right but the cents are a little high.

**Audio → MIDI (melody, issue #63)** (Karl: use Klangkünstler tunes as inspiration; the hook of a stem or lead loop as notes): clip sheet "♪ Audio → MIDI", Bearbeiten → "Audio → MIDI (Melodie)" or the right-click menu of an audio clip (`audioClipToMidi`, actions.ts). `audio/pitchTrack.ts` (pure, tested on synthetic saw leads incl. a ±15 cent unison, repeated notes, bass and high notes, noise): mono, box-downsampled to ~11 kHz, YIN per 35 ms frame every 11.6 ms (55..1800 Hz, threshold 0.15, frames 30 dB under the loudest are silence), median smoothing, notes = runs on one semitone (a change needs 3 frames), a new note on a real attack (a one-frame jump by half after a dip under 60 %; the slow beating of detuned unison voices does not split notes), min 50 ms. `lib/audioToMidi.ts` (tested): `clipMelody` maps the notes from sample time to the clip (offset, loop repeats, 16th grid, one note at a time) and moves them like the clip plays (`clipSemitones`: the clip's `pitch`, else the re-pitch warp). A loop is read whole (up to 64 bars) and repeated over the clip; a longer file only from the clip's offset, at most 64 bars. The notes land on a new MIDI track "<sample> MIDI" right below with the Classic Trance Lead, same start and length; the piano roll opens; the audio clip stays. Lines get `fixOctaves` (pitchTrack.ts, tested: a note 10+ semitones from the median of its 4+4 neighbours moves by octaves when that brings it within 7). **Chords** (Karl's Projekt 28: "001_PSP_PYREZ_MELODIC_SYNTH_LOOP_155_BPM_CMaj" came out as 1/16 notes jumping over four octaves on A, C, E only: a chord loop read by the one-voice tracker): `audio/chordTrack.ts` (pure, tested) = `chordNotes`: onsets from spectral flux, each placed on the point where the level at least quadruples within the frame (else the frame-end estimate; a 35 ms window, low chords beat at 20-50 Hz), endings rejected (level drops to a quarter), a rise and a plain estimate within one frame merged; each piece analysed whole (Hann, 8192 FFT at ~11 kHz, slivers under 45 ms skipped) by iterative harmonic summation with Klapuri-style smooth subtraction (`pitchesOf`, up to 4 voices, 30 % of the first; a semitone next to a found pitch needs 70 %; a pitch **above** a found one on its harmonic (12/24 = octave: 45 %; 19/28/31: 32 %) is mostly that pitch's leftover, real twelfths measured 0.34-0.43, leftovers 0.30; octave doublings may be dropped, a wrong pitch class must not be added). `clipMelody(..., poly)` keeps every pitch of a 16th (only the same pitch cuts a note). `audioClipToMidi(mode)`: `auto` (button "♪ Audio → MIDI", menu, right click) runs the chord analysis and takes chords when `polyphony` >= `CHORD_SHARE` 0.4 (`pickMode`, audioToMidi.ts), else the melody; chips "Als Melodie" / "Als Akkorde" in the clip panel and two Bearbeiten commands force one; chords go on "<sample> Akkorde" with the Trance Chord Stab. Checked in Chromium through the real app with synthetic WAVs: a 155 BPM stab loop (four detuned voices, decaying, Am F C G on 0-3-6-8-10-12-14) gave every chord on its 16th; a D#-minor lead loop was read as a melody, every note right. 16 bars take ~2.5 s in Node. **Thresholds are tuned on synthetic sounds; never run on Karl's real PYREZ loop** (not reachable from the sandbox).

## Melody training (synth inspo → MIDI) and top melodies

Karl: "focus on synth inspo to MIDI training and then top melodies generation, very important for the app"; he chose all four sources, a local own model and the piano roll ideas.
Panel `melodytrain` (`MelodyTrainPanel.tsx`; Erstellen → "Melodie-Training …", piano roll "✦ Training (n)"). **Corpus** (`lib/melodyCorpus.ts`, pure, tested): every learned melody is a key-free
`Phrase` (16th steps, scale degrees + `alt` for notes outside the scale, top voice of chords + `chordy`, register), cut into 4-bar phrases (8 when sparse), key from the name else Krumhansl
profiles on the notes; kv `melodyCorpus` (per device, not synced), max 400, deduped by id and note content, kept ideas kept longest. **Sources** (`lib/melodyTrain.ts` runtime, `lib/melodyTrainPlan.ts`
pure, both tested with a fake Drive / decoder): synth loops of the library (`sampleTypeOf` lead/acid/melodic/seq/screech/pad/bass, form loop, `isMaterial`, ≤ 16 bars) and synth stems (`stemKindOf`
synth, ≤ 64 bars) through the Audio → MIDI readers (`chordNotes`/`pickMode`/`melodyNotes`, tempo from the sample else `detectTempo`), MIDI files in LOOPVX/MIDI only (`listMidiFiles`, drive.file cannot list the rest of Drive; grouped by folder, the user ticks folders), and every idea kept in the piano roll ("Behalten" → source `kept`, counts twice). Items already learned are skipped; one at a time with
"Abbrechen", saved after each. **Model** (`lib/melodyModel.ts`, pure, tested): 2-bar rhythm cells from the phrases (recombined at low closeness), order-2/order-1 Markov over degree steps keyed by beat
position and phrase position, phrase shape A B A B' with a fill and a resolved end (root/5th), the corpus' register; `bestIdeas` writes 48 candidates and scores them (likelihood, density/range/
pitch-class count against the corpus spread, rules: root on the one, no leaps > 7 but octaves, 2–5 pitch classes) and rejects copies (> 80 % overlap with a learned phrase), returns 4 that differ.
Piano roll: "✦ Mein Stil" uses it from `MIN_PHRASES` = 3 (else the old `learnedRiff`), chips "Nah dran / Frei", cards "nach <source>". Checked in Chromium with three synthetic 150 BPM A-minor loops:
6 phrases (23–33 notes, as written), "✦ Mein Stil" in an E-minor project gave ideas with only E-minor pitch classes, 6 notes a bar and a bar-4 fill, "Behalten" added a kept phrase.
**Never run on Karl's real loops** (the Audio → MIDI reading of dense real loops is unproven) **and not heard.**

## Kick Builder (instrument for kick-builder packs)

Karl: "Attack, Body, Rumble, GateFx are all parts of a kick builder, make a plugin for that". Library types `attack`, `body`, `gate` (label "GateFx", names like GATEFX) (new), `rumble`, and `schranz` (Schranz Drive) come from names with "kick"/"builder" + the word (`typeOfWords` in category.ts; coarse category `other` for attack/body/gate, so they are never the arranger's kick or top loop; `kickKindOf` returns undefined for a builder part, `rumble` for a builder rumble; the name decides, not the folder).
The instrument is `wave: 'kickbuilder'` (`InstrumentKind` `kickbuilder`, chip "Kick Builder" in the track sheet, `KICKBUILDER_PRESET`): `SynthSettings.kickLayers` = up to five `KickLayer`s (`attack`, `body`, `rumble`, `gate`, `drive`: `sampleId`, `gainDb` -30..+6, `muted`, `delayMs` 0..40). Pure `audio/kickbuilder.ts` (tested: `kickLayerPlan`, `kickSampleIds`, `withKickLayer`); `startKickBuilderVoice` (engine.ts) starts every layer's buffer together on each note (one-shots, the note's pitch is ignored, `synth.tune` shifts all), `loadInstrumentSamples` loads them before a live or preview note, and `arrangementSampleIds` / backup / duplicates (`usedSampleIds`) count the layers as used. It counts as a drum instrument (piano roll, sidechain source, track builder's MIDI kick). UI `KickBuilderPanel.tsx` (in `InstrumentPanel`): per part an LED (mute), the sample (tap = list of the fitting library type, tap again to widen to every sample), ✕, Pegel and Versatz knobs. **Auto-Ausrichten** (issue #64, button under the layers): pure `audio/kickAlign.ts` (tested on synthetic layers) finds each layer's start (`onsetSec`: first sample at 10 % of its peak, moved back to the last near-silent sample, max 5 ms), delays the early layers so all start with the latest one (max 40 ms), sets each part's RMS over its own window (attack 15 ms, body 120, rumble 300, drive/gate 150) against the body (`PART_TARGET_DB`: attack -3, rumble -4, drive -6, gate -9; without a body the rumble, drive … is the reference) and trims the whole kick so the summed layers peak at -3 dBFS; when that would push a part past +6 dB the kick stays quieter and keeps its balance. One undo step, the knobs stay free. Checked in Chromium with dropped synthetic WAVs (starts 0 / 6 / 15 ms, a quiet body, a loud rumble): delays 15 / 9 / 0 ms, levels -7 / +6 / -15 dB. Polarity is not checked (no invert switch). **Not heard**: the target levels are starting points, not tuned by ear.

## Style brain (Gemini learns Karl's taste)

Karl: "use Gemini within the app as brain to get better and learn". Arrangement panel → **"Stil lernen (Gemini)"** (`ui/StyleBrain.tsx`): pick up to 8 tunes of the library
(`tunesToSplit`: type Tunes or longer than 75 s, e.g. his imported Soundeo folder), `learnTunes` (`lib/styleRun.ts`) decodes each (fetched from Drive when only the metadata is here),
cuts a 60 s mono 16 kHz excerpt from 33 % into the tune (~1.9 MB) and posts it to **`api/style.ts`** (Gemini audio understanding, same key/models/retry as `api/transcribe.ts`, JSON:
genre, bpm, key, energy, kick, lead {type riff/screech/stab/arp/hoover/pad/acid, 16-step rhythm mask, contour as scale degrees, register, sound}, groove masks, vocal {delivery, style,
kind of words}, arrangement bar estimates, German summary). Pure `lib/styleProfile.ts` (tested) checks the answer (`parseStyleTrack`), keeps the profile (kv `styleProfile`, per device,
max 40 tunes + 48 kept ideas; `withTrack`/`withoutTrack`/`cleanProfile`), summarizes it (`summarize`, `summaryText`) and **learns from Karl's choices**: "Behalten" on a piano roll idea
of a melodic track stores its first bar's rhythm and contour (`riffFeatures`, `learnKept`). Uses (switch "Mein Stil wird verwendet", kv `styleUse`): `requestPlan` sends `profileText`
as `style` to api/arrange (also "Track bauen"), `requestLyrics` sends `vocalStyleText` as `learned` to api/lyrics, and the piano roll's **"✦ Mein Stil"** makes four ideas with
`learnedRiff` (the rhythm of one source and the contour of another, kept ideas count twice, in the project key, bar 3 varies the last hit, bar 4 ends on the root an octave down,
screech/hoover hold their notes). Only descriptions are stored, no audio or note-for-note melodies. Checked in Chromium (panel with a stored profile); **never run against the real
Gemini** (mocks only): how well Gemini hears 16th rhythms and scale degrees in a dense mix is unknown, so the masks are a rough guide.

## Test run of "Track bauen" (2026-11-20)

A whole tune built in Chromium with a synthetic library named like Karl's packs (kick loop with rumble in F minor, open hat / snare shots, top loop, synth
loop, impact, uplifter), a mocked Gemini plan, then the mixdown exported and measured (per-section RMS and bands, kick on the beat, peaks). Fixed from it:
- **No kick** (critical): `buildTune` passed only top / vocal / synth of the chosen kit to `arrange`, and with a kit the arranger takes only kit samples
  for empty audio tracks, so the Kick track stayed empty although the library had a finished kick loop. The kit's kick is passed now (`trackBuildRun.ts`).
- **Outro**: kick loop / drums played only the first 3/4 of the outro, the tune ended in silence; they run to the end now (`SPANS`).
- **Break**: the lead played the drop's hook unchanged; it plays `breakdown` (noteTools.ts, tested: half time, one held note per beat, softer) unless
  the style is rework / pad / screech / hypnotic.
- **Drop 2** = drop 1 note for note before; the hook is now doubled an octave up (down when it sits above E5) with `addOctave`.
Measured: drops and intro -6.5 LUFS (target), break ~12 dB lower, kick on all four beats in every kick section. Peaks reach 0 dBFS on a handful of samples
(the safety limiter's oversampling), left as is. The full export of 136 bars took several minutes in the sandbox (CPU-bound). **Not heard.**

## Hooks like Karl's pack, loops first (2026-11-20)

Karl: "synths and melodies do not sound good" (sound thin, melodies boring and chaotic; in Track bauen, piano roll ideas and the presets). 20 MIDI loops of
his 160 BPM pack (`SMPL_HBVC_160_Music_Loop_*`, Drive) measured: 5-9 notes a bar, rhythm repeating every two bars with the second bar answering the first,
median move 0-2 semitones, 2-5 different notes with the root most common, about an octave of range, short notes. The app measured with the same script:
the old hook repeated one rhythm every bar and some seeds played only the root in octaves (boring); arp / prog / rolling arp / trance played 14-16 notes a bar
over up to 29 semitones (chaotic). Changes:
- **`packRiff`** (melody.ts, `packRiff.test.ts`) is the `hook` style now (Track bauen, the arranger, the piano roll's "Rave-Hook"): a two-bar cell of
  `RIFF_RHYTHMS` (plain rhythm patterns from the pack, no melodies), the second bar keeps the first half and answers in the second, a walk on a small
  degree palette around the root (`RIFF_PALETTES`: repeat or neighbour, the root often on the beat, never a single pitch class), the last bar of every eight ends
  in a 16th fill. 200 seeds: median move mostly 1-3 semitones, 2-4 pitch classes. `raveHook` stays exported (tests) but is no longer used.
- **`foldRange`** (melody.ts): arp, trance, prog, rollarp and hypnotic lines are folded by octaves into 14 semitones above their lowest note (`FOLDED` in patterns.ts).
- **Track bauen defaults to Melodie "Sample-Loop"** (`DEFAULT_RECIPE.synth = 'loop'`, Karl's choice: his pack loops sound finished, the browser synth does not
  reach Serum): the kit's synth loop plays the melody; when no synth loop survives the kit's checks (`prepareKit`) the skeleton is rebuilt with the synth
  (`buildTune`), so the melody track is never left empty, and the result says so.
The synth sound itself is unchanged (not measurable without listening). **Not heard.**

## Pack one-shots as instruments, dense Hard Techno presets (2026-11-20)

Karl: "everything sounds boring, cheap presets, nothing exciting like Serum 2 top sounds"; he chose both "one-shots from packs" and "boost the browser synth", most
important screech / rave lead and reese / bass.
- **Pack one-shots as instruments** (`lib/shotInstruments.ts`, tested): `isSynthShot` = material (`isMaterial`), sample type screech / lead / acid / seq / melodic /
  bass / pad, form shot; `shotGroups` lists them in the browser's **Sounds** category above the synth presets ("Screech & Lead (deine Shots)", "Reese & Bass …",
  "Pads …", favourites first, row ids `y:<sampleId>`, `SoundList` in `browser/ItemLists.tsx`, tap = audition on its root note); loading = `loadShot`
  (browserActions.ts: the selected MIDI track, else a new one "Screech Shot" / "Bass Shot"). `shotInstrument` = a sampler on `shotRoot` (the key in the name around
  C3: an F shot is F3 = 65, above F# folds down; no key = C3) that follows the note length (`oneShot: false`, 2 ms attack, 60 ms release). "Track bauen" with
  Melodie Sampler uses `shotInstrument` too, `pickSynthShot` ranks screech / lead / acid shots higher, and when the default Sample-Loop finds no usable loop the
  melody now falls back to a pack one-shot on a sampler before the browser synth.
- **Dense presets** (`excited` in presets.ts, applied in `polished`): measured on a held note through the real engine (temporary debug hook, not committed), the Hard
  Techno leads, screeches and reeses had a crest factor of 13-16 dB (finished leads ~6-9). The app's compressor made it worse (17-20 dB: it lets the attack through);
  a soft clip at the end of the chain works: `DENSE_CLIP` (Saturator soft, drive 18, out -11) ends every `EXCITE` preset (not the acid, it would be squashed to 3.7 dB),
  leads and screeches also get a chorus (0.35 Hz, 25 %) and a ping-pong echo on the dotted 8th (14 %) in front of their reverb (only the echo when the chain would pass
  `MAX_PRESET_DEVICES` = 7), reeses stay mono. After: leads crest 6.8-8.2 dB, reeses 5.4-7.0 dB, RMS +1.5..+4.6 dB, peaks -7.6..-9.7 dBFS.
**Not heard.**

## Articulation and density in the piano roll (Cadenza as inspiration, 2026-11-20)

Karl linked github.com/Andrea-Cavallo/cadenza (MIT, Go + Wails; an AI MIDI generator for progressive house / melodic techno: LLM or offline stems, style families
groove / rolling / sub, a renderer with accent / velocity grids and gates, and post-run iteration "busier / sparser" that keeps the harmony). Taken as ideas, own code:
`noteTools.ts` (tested) `articulate(notes, 'groove' | 'rolling' | 'sub', bars)` = a style family's accent grid and gate (Treibend: beat and off-beat 8th accented, short;
Rollend: 3+3+2 accents, very short like a 303; Tief: soft, long notes), never ringing into the next start; `busier` (a short repeat or the scale step towards the next note in
about a third of the gaps after a note, originals kept, in key) and `sparser` (about a third of the off-beat notes go, softest first, beats and two notes a bar stay). Piano roll →
MIDI-Werkzeuge: "Dichter", "Luftiger", "Treibend", "Rollend", "Tief" (one undo step each). **Not heard.**

## Schranz kick loops count as kicks (2026-11-20)

Karl tested again: "still no kick". A name with "Schranz" was its own type (`typeOfWords`: any schranz word → type `schranz`, coarse category `other`) and `kickKindOf`
returned no kind for it, so his Schranz kick loops ("RY_INFERNO_SCHRANZ_KICK_LOOP_155_F") were never a finished kick: the kit had no kick and the Kick track stayed empty.
Now a schranz name **with a kick word** (and no builder / drive word) is type Kick (Punch with "punch"); a kick builder's "Schranz Drive" layer and schranz loops without
"kick" stay type Schranz. Samples already imported as Other are found without re-sorting: `isKickSample` (kickKind.ts) = category kick, or category **other** with a name
`typeHint` reads as Kick when nobody set the category or type by hand; `isFinishedKick` uses it, and `candidates` (arranger.ts) / `kitCandidates` (kit.ts) take kicks
through `isFinishedKick` instead of `category === 'kick'`. Tested (kickKind, kit, category tests fail on the old code). Other reasons a kick can still be missing: the kit
check drops a kick loop with empty bars, longer than 16 bars or more than 10 BPM away (the build report lists them under "Aussortiert").

## Profile genre/bio migration and fallback (issue #182)

`profiles.genre` / `profiles.bio` need `supabase/profiles-genre-bio.sql` (idempotent; also in `community.sql`) run once in the Supabase SQL editor. Until then Community broke with "column profiles.genre does not exist". `social.ts` `withProfileColumns` retries a profiles query without genre/bio when the database says they are missing (`isMissingProfileColumn`, tested), and `saveProfile` then omits them; `socialErrorMessage` names the SQL file. `deleteSelectedTrack(confirm, trackId?)`: an empty track goes at once, one with clips asks first; both answer with a toast (Undo button). The Samples list shows "n Treffer in Drums/Sounds ansehen" when the search matches built-in presets (`presetHitCounts`). Not run against the real Supabase or in a browser.

## Packs shop (issue #186)

Panel `packs` (`PacksPanel.tsx`): catalogue from Supabase (`supabase/packs.sql`: `packs`, `pack_items`, `pack_entitlements`, `pack_orders`, buckets `pack-previews` public / `pack-files` private), preview of the pack's `preview_url`, licence shown before buying, Stripe Checkout on the **web** price through `api/packs.ts` (one function: `config`, `checkout`, `files`, Stripe webhook with HMAC verification, pure parts in `api/_lib/packs.ts`). Ownership is written only by the server (service role, after a `paid` webhook or by hand in SQL); the app only reads it (`lib/packShop.ts`), and `files` returns signed URLs only for an owned pack, so locked samples can't load. Unlock = download into the library, folder = pack title, ids `pack:<item>` (never shared to the community). Without Stripe env vars the UI says "nicht eingerichtet" and the server answers 503: never a fake success. iOS shows the higher iOS price but has no buy button (Apple IAP documented, not built). Env vars, seed SQL, test/review grant: `docs/PACKS.md`. `?open=packs` is a deep link (Stripe's return URL). Mocks only: never run against real Stripe/Supabase.
