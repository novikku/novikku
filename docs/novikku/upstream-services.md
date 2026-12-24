# Readest's services and identity in Novikku

Every service, endpoint, key, app identifier, deep link, app link and OAuth client ID that Novikku inherited from Readest, with its file, its status and the planned replacement (prompt 3.8). No Novikku build may contact a Readest server.

Paths are relative to `apps/readest-app/` unless they start with `/`. Line numbers are from `main` at b2e2f6a30 (2026-12-24) and came from reading code; nothing was built or captured on the network. "NV" marks what nobody verified.

**Status values**
- **live**: a Novikku build still contacts or uses it today.
- **login only**: reached only when signed in to a Readest account, which P0-01 made impossible.
- **click only**: opened only when the user clicks a link.
- **inactive**: in the code but off without a key that we never set.
- **off**: switched off by us. Give the commit or task.
- **replaced**: ours now. Say by what.

Update this file in the same PR as any change to one of these rows. P0-01 switched off the live rows; P0-07 finishes the identity rows; P0-11 hides what is left of the account features.

**How a service is off.** Two ways:
- **Switch**: upstream's code stays, behind a guard on a constant in `src/novikku/readestServices.ts`: `READEST_CLOUD_OFFERED`, `SIGN_IN_OFFERED`, `READEST_VOICE_OFFERED`, `DEMO_BOOKS_OFFERED`. All are `false`. Upstream's tests run with them on (`vitest.setup.ts`, `src/__tests__/novikku/browser.setup.ts`), and `src/__tests__/novikku/` checks them off.
- **Address**: a Readest address is commented out and replaced by a dead one or none, because a switch would leave it live in the code.

**Not fully met until P0-07.** The app makes no request to Readest, but the operating system still does for it. Android (`autoVerify` for `web.readest.com` in `AndroidManifest.xml`) and iOS (`applinks:web.readest.com` in `Readest_iOS.entitlements`) have the app-link file of that host fetched when the app is installed or updated. Removing the app link in P0-07 ends that.

## 1. Hosts and services

| Service | Endpoint | Key or setting | File | Status | Planned replacement |
|---|---|---|---|---|---|
| Web API (all `/api/*`: sync, storage, share, AI, DeepL, metadata, payments, Voice) | `web.novikku.invalid` (was `web.readest.com`) | Constant; overridden by runtime `apiBaseUrl`, `API_BASE_URL`, `NEXT_PUBLIC_API_BASE_URL` | `src/services/constants.ts:1055`, `src/services/environment.ts:16-20,45,50` | off (P0-01): dead `.invalid` host | Later: the server address setting (Phase 6) |
| Node API (in-app purchase check, second OPDS proxy) | `node.novikku.invalid` (was `node.readest.com`) | `NEXT_PUBLIC_NODE_BASE_URL` | `src/services/constants.ts:1056`, `src/services/environment.ts:21` | off (P0-01): dead host | – |
| Sign-in (Supabase project and its proxy) | `auth-cf.readest.com`, `auth.readest.com`, Readest's Supabase project | `NEXT_PUBLIC_DEFAULT_SUPABASE_URL_BASE64` and the matching key in `.env`; `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` | `src/utils/supabase.ts:6-49`, `.env` | off (P0-01): dead address and dummy key (do not remove the variables: the import throws); `SIGN_IN_OFFERED` | Phase 6: the self-hoster's own |
| Supabase URL written by CI | – | Actions secrets; an empty secret fell through to the project in `.env`, Readest's before P0-01 | `/.github/workflows/release.yml:497-507` | off (P0-01): written only when both secrets are set. `nightly.yml` and `try-appimage.yml` have the same lines unguarded; they now fall through to the dead address | – |
| Readest Voice (catalogue, stream, jobs) | via the web API | – | `src/services/tts/providers/readest.ts:127,226,344,527,609`, `src/services/tts/voiceLibrary.ts:35`, `src/services/tts/TTSController.ts:420,750` | off (P0-01): `READEST_VOICE_OFFERED`: no fetch, engine not offered | Phase 7: our own premium voices in the same provider list |
| CJK fonts | `storage.readest.com` | Runtime `fontBaseUrl` only | `src/styles/fonts.ts:50-65` | off (P0-01): the four families load only from a `FONT_BASE_URL` a self-hoster sets, else the book falls back | Later: our own copy or another host |
| Temporary images (server side) | `storage.readest.com` | Constant | `src/services/constants.ts:1096` | login only | Off with the web API |
| Uploaded covers | `assets.readest.com` | Constant | `src/services/constants.ts:1099` | login only | Off with the web API |
| Word Lens packs | `cdn.readest.com` | Constant | `src/services/wordlens/glossPacks.ts:9` | off (P0-01): no host, so no packs to download; saved ones still work | Bundle the packs in `data/wordlens/` or host our own copy |
| Demo books (web, first visit) | `cdn.readest.com` | Constant | `src/app/library/hooks/useDemoBooks.ts:41`, `src/data/demo/library.en.json`, `src/data/demo/library.zh.json` | off (P0-01): `DEMO_BOOKS_OFFERED` | – |
| Share links | `web.readest.com` | Constant | `src/services/constants.ts:1058`, `src/utils/share.ts:18,119`, `src/libs/share.ts:4` | off (P0-11): `SIGN_IN_OFFERED`: no "Share Book" in the book menus or details, an incoming share link does nothing, `/s` goes to the library | Phase 6 |
| Annotation links, Notion marker, gift link, `/o` fallback | `web.readest.com` | Constant | `src/utils/deeplink.ts:70`, `src/services/notion/NotionClient.ts:384,418`, `src/libs/payment/gift/client.ts:106`, `src/app/o/page.tsx:72` | off (P0-01): exported links carry the dead web address, so they open nothing. `src/app/o/page.tsx` follows the same constant. Notion sync still recognises the old `web.readest.com` markers, without requesting them | P0-07: `novikku://` links only |
| Send to Readest (email to library) | Readest's inbox address | Constant | `src/services/constants.ts:1064`, `src/hooks/useInboxDrainer.ts:72` | off (P0-11): `SIGN_IN_OFFERED`: no row or sub-page in Integrations, `/send` goes to the library | Phase 6 at the earliest |
| DeepL proxy | via the web API | – | `src/services/translators/providers/deepl.ts:9` | off (P0-11): `SIGN_IN_OFFERED`: a provider that needs a Readest sign-in is not listed (this one, and on the web build Azure and Yandex, which go through Readest's proxy) | The user's own DeepL key (free with `NEXT_PUBLIC_SELF_HOSTED=true`). Phase 7: hosted translation |
| AI gateway and credits | via the web API | – | `src/services/ai/` (context provider), `src/hooks/useAICredits.ts:33` | login only | The user's own key. Phase 7: hosted AI |
| Metadata search | via the web API | – | `src/libs/metadata.ts:13` | off (P0-11): `SIGN_IN_OFFERED`: no "Auto-Retrieve" button | Phase 6 |
| KOSync, BookOrbit, Grimmory and OPDS proxies | via the web API | – | `src/pages/api/`, `src/app/api/opds/proxy` | Web build only; native builds connect directly | A web build needs its own origin as `apiBaseUrl` |
| Stripe | Stripe | Keys in `.env` | `src/libs/payment/stripe/client.ts:16-25` | off (P0-11): `/user` goes to the library | Hidden. No purchase code active in our releases |
| In-app purchase IDs | `com.bilingify.readest.*` | Constant | `src/hooks/useAvailablePlans.ts:8-16` | off (P0-11): `/user` goes to the library | Hidden. App Store phase: our own IDs behind a build flag |
| PostHog | PostHog | `NEXT_PUBLIC_POSTHOG_KEY` | `src/context/PHContext.tsx:9-10` | inactive (the fork removed the default key) | Never set the key. CI checks the built app has none |
| Sentry | Sentry | `SENTRY_DSN` | `src-tauri/build.rs:164`, `src-tauri/src/sentry_config.rs:14` | inactive without a DSN | Never set it. CI checks the built app has none |
| Legal and help pages | `readest.com` pages | Constant | `src/components/LegalLinks.tsx:12,20`, `src/app/user/components/PlansFaq.tsx:90`, `src-tauri/src/macos/menu.rs:60` | click only | P0-07: our own pages or remove the links. Readest's terms and privacy pages do not describe Novikku |
| Nightly and companion downloads | `download.readest.com` | Constant | `/.github/workflows/nightly.yml:425,601`, `/.github/workflows/upload-to-r2.yml:66` | Workflows are off; never run them | Our pre-release channel, later |
| Release notes | `raw.githubusercontent.com` (`novikku/novikku`, `main`) | Constant | `src/services/constants.ts:1084` | replaced (ours) | P0-04: notes move into the release index |
| Updater endpoint | GitHub releases of `novikku/novikku` | Tauri config | `src-tauri/tauri.conf.json` | replaced (ours), **but the public key is still Readest's** (section 3) | P0-04 |
| Page metadata of the web build (canonical address, preview image) | `web.readest.com` | Constant | `src/app/layout.tsx` | live as text: a search engine or link preview may follow it, the app doesn't | P0-07 |
| CORS allow-list | `web.readest.com`, Tauri, localhost | Constant | `src/middleware.ts:4` | Server side only | Phase 6: our origins |

The content-security policy in `src-tauri/tauri.conf.json:19-25` still lists `*.readest.com`, but it also allows every host, so it blocks nothing.

## 2. Sign-in entry points

Nearly all go through `navigateToLogin` (`src/utils/nav.ts:134`). The page is `src/app/auth/page.tsx`.

| Entry point | File | Status | Plan |
|---|---|---|---|
| Sign-in row in the library menu | `src/app/library/components/SettingsMenu.tsx:381` | off (P0-01): `SIGN_IN_OFFERED` | – |
| Empty-library prompt | `src/app/library/components/LibraryEmptyState.tsx:42` | off (P0-01): `SIGN_IN_OFFERED` | – |
| Readest Cloud row | `src/components/settings/IntegrationsPanel.tsx:855-866` | off (P0-01): `READEST_CLOUD_OFFERED` | – |
| Readest Cloud counts as on when no other provider is | `src/services/sync/cloudSyncProvider.ts:101` | off (P0-01): `READEST_CLOUD_OFFERED`, even when a restored setting says on | – |
| "Keep login" push to `/auth` | `src/app/library/page.tsx:801` | off (P0-01): `SIGN_IN_OFFERED` | – |
| Every other caller of `navigateToLogin` (book item, device link, send form, AI, language, TTS and Anki panels, and others) | `src/utils/nav.ts:134` | off (P0-01): `SIGN_IN_OFFERED` makes the function do nothing. A library book's Download button instead fetches it from the reader's own cloud. P0-11 removed the screens and buttons only for the send form, the device link and share. The AI, Language, TTS voices, Anki, offline-download and Nearby callers are still in the code and are unreachable only because `NEXT_PUBLIC_SELF_HOSTED=true` (P0-01) unlocks those features | Left: pull-to-refresh with no source configured (`src/app/library/hooks/useLibraryRefresh.ts:29-31`) still reaches it and does nothing, silently |

`NEXT_PUBLIC_SELF_HOSTED=true` makes `isSelfHosted()` (`src/utils/access.ts:189`) true, which unlocks every premium gate in `src/utils/access.ts` and hides Readest AI. P0-01 sets it in `.env.tauri` and `.env.web`. NV by a native build.

**Screens and texts switched off by P0-11** (all on `SIGN_IN_OFFERED` or `READEST_CLOUD_OFFERED`; no new switch):
- `/auth` and its sub-pages, `/user` and its sub-page, `/link`, `/send` and `/s` show nothing and go to the library: `src/novikku/AccountPages.tsx`, hooked by a `layout.tsx` in each folder. `/o` stays.
- Device sign-in links are ignored (`src/hooks/useOpenDeviceLink.ts`).
- Notion has no row or sub-page on the web build, which reaches it through Readest's proxy. The apps keep it.
- Texts that named a Readest account or Readest Cloud are left out or reworded: the sync provider pages, the Forget dialogs for WebDAV and S3, the "In Readest Cloud" bookshelf filter, and the Read Aloud and voice preview errors.

**Web build only, not fixed:** the OPDS catalogue dialog still says a connection is "proxied through Readest servers" (`src/app/opds/components/CatalogManager.tsx:544,1064`). Read Aloud's Edge engine tries the free `wss` route first, with no account (`src/services/tts/EdgeTTSClient.ts:47-79`). The "This voice is not available here" toast fires when the engine starts, not when a voice is chosen, and only if Edge fails and the audio cache is off (it is on by default).

## 3. Identity

| Item | Value | File | Status | Planned replacement |
|---|---|---|---|---|
| App ID | `app.novikku`, `group.app.novikku`, `iCloud.app.novikku` | `src-tauri/tauri.conf.json`, Apple project files | replaced (ours) | – |
| Deep link scheme | `novikku://` (added beside `readest://`) | `src-tauri/tauri.conf.json` (`deep-link`), `src-tauri/gen/android/app/src/main/AndroidManifest.xml:140,220`, `src-tauri/Info-ios.plist`, `src-tauri/gen/apple/Readest_iOS/Info.plist`, `src/utils/deeplink.ts:21-22` | Both schemes registered | P0-07: remove `readest://` |
| Sign-in redirect | `readest://auth-callback` | `src/app/auth/page.tsx:42` | Unused while sign-in is hidden; `/auth` goes to the library (P0-11) | Phase 6: `novikku://auth-callback` |
| App link | `web.readest.com` | `src-tauri/tauri.conf.json:234`, `src-tauri/gen/android/app/src/main/AndroidManifest.xml:188-195`, `src-tauri/gen/apple/Readest_iOS/Readest_iOS.entitlements:11`, `src/utils/deeplink.ts:49,166` | Registered: the operating system fetches this host's app-link file at install. Cannot verify for `app.novikku` (the `.well-known` files name Readest's app) | P0-07: remove. Later: our own domain, if any |
| Google OAuth client ID | Readest's | `src/services/sync/providers/gdrive/buildGoogleDriveProvider.ts:30,45`; override `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID` | live if the user picks Google Drive | P0-07: hide Google Drive sync until the Maintainer's own client ID is set |
| Microsoft OAuth client ID | Readest's | `src/services/sync/providers/onedrive/buildOneDriveProvider.ts:28`; override `NEXT_PUBLIC_MICROSOFT_CLIENT_ID` | live if the user picks OneDrive | P0-07: hide until ours is set |
| Dropbox app key | Readest's | `src/services/sync/providers/dropbox/dropboxOAuthConfig.ts:17`; override `NEXT_PUBLIC_DROPBOX_APP_KEY` | live if the user picks Dropbox | P0-07: hide until ours is set |
| OAuth redirect schemes | `readest-onedrive`, `readest-dropbox`, `com.googleusercontent.apps.<id>` | `src-tauri/tauri.conf.json:242-266`, `src-tauri/gen/android/app/src/main/AndroidManifest.xml:146-169,227-265`, both iOS plists | Registered | P0-07: ours, in every one of these files, when the client IDs exist |
| Apple team ID | `J5W48D69VR` (Readest's) | `src-tauri/gen/apple/project.yml:19`, the Xcode project | Readest's | P0-07: a build setting. The Maintainer's own after enrolment |
| macOS provisioning profile | For Readest's bundle ID | `src-tauri/profiles/ReadestDeveloperID.provisionprofile`, `src-tauri/tauri.macos-nonestore.conf.json` | Readest's; unusable for us | P0-07: not embedded; macOS ships unsigned until enrolment |
| Updater public key | Readest's | `src-tauri/tauri.conf.json:270`, `src/services/constants.ts:1093` | Readest's: nothing we sign can verify | P0-04: the Maintainer's key, with a build check that fails if Readest's is still present |
| Discord application ID | Inherited (owner NV) | `src-tauri/src/discord_rpc.rs:7` | live when the user turns on Discord presence | P0-07: our own ID, or hide the feature |
| Apple sign-in and in-app purchase | Readest's service IDs | Auth page, payment code | Hidden with sign-in | App Store phase |

## 4. Third-party hosts (not Readest's)

Kept as upstream has them. Listed so a store review can be answered.

| Host | Use | When |
|---|---|---|
| Google Fonts | Web fonts | Every book |
| jsDelivr, cdnjs, db.onlinewebfonts.com | CJK font faces | CJK books |
| GitHub (`novikku/novikku`) | Updates, release notes | Update checks |

## 5. Build-time links to Readest

These are not contacted by the app, but our builds depend on them.

| Item | Where | Plan |
|---|---|---|
| Submodules on `github.com/readest`: `foliate-js`, `tauri`, `simplecc-wasm`, `tauri-plugin-turso`, `js-mdict`, `tauri-plugin-webview-upgrade` | `/.gitmodules` | Keep following upstream. Mirror them before any takedown risk matters ([decisions.md](decisions.md) D10) |
| Linux CEF runtime from Readest's Tauri fork | `scripts/tauri.mjs`, `/Cargo.cef.lock` | Follow upstream |
| Companion clients that contact Readest: the KOReader, Calibre and CrossPoint plugins (`apps/readest.koplugin`, `apps/readest-calibre-plugin`, `apps/readest-crosspoint-plugin`) and the browser extension (`extensions/send-to-readest`) | `/.github/workflows/release.yml:169-308` builds and publishes all four | P0-07: stop publishing them. The code stays for merges |
| Readest's Cloudflare deployment | `wrangler.toml`, `worker.ts`, `open-next.config.ts`, `workers/` | Never deployed by us |

## 6. JSON edits (no marker possible)

JSON has no comments, so fork edits to upstream JSON files are listed here (prompt 3.6). P0-02 moves our Tauri settings into `src-tauri/tauri.novikku.conf.json`.

| File | Fork edit | Status |
|---|---|---|
| `src-tauri/tauri.conf.json` | App ID, `novikku` deep-link scheme, one updater endpoint | Present. P0-02: move the updater and deep-link settings to the overlay |
| `src-tauri/capabilities/default.json` | Rebrand changes | Present. P0-02: list exactly what changed |
| `public/manifest.json` | Icons | Present (name and artwork only) |
| `package.json` | Script `i18n:extract:nvk`, which extracts Novikku's own strings | Present |
| `package.json` | `version` is Novikku's own (0.1.0), not Readest's; keep it in every merge. The Readest version is in `src/novikku/upstream.json` | Present |

## 7. What the automated checks cover

- `src/__tests__/i18n/brand-name.test.ts` and `.claude/skills/merge-upstream/brand-audit.mjs` check the app's name. The audit skips `(web|node|storage|assets|api|send|tts).readest.com` on purpose, and `auth-cf.readest.com` matches no rule, so neither is a server-contact check.
- `src/__tests__/novikku/no-readest-hosts.test.ts` scans `src/`, `public/`, `worker.ts`, `/docker`, all of `src-tauri/` but build output, and the app's committed `.env*` files, for `readest.com` hosts and hosted Supabase projects. Each one left has an entry with a reason and a count in `readest-hosts-allowlist.json` beside it. The test's header lists what it can't see; it guards against accidents only.
- `src/__tests__/novikku/readest-services-off.test.tsx` checks that every switch is off and what the app does then, and the guard in `release.yml`. `own-cloud-download.test.tsx` and `notion-old-markers.test.ts` check two things that broke without an account or with the new address. `stored-session.test.tsx` checks that a session left by an earlier build is not used or sent, and stays stored.
- `e2e/tests/novikku/no-readest-hosts.spec.ts` opens the library, a book and every settings tab in a browser, in English and Chinese, and fails on any request to `*.readest.com` or `*.supabase.co`. It can't see requests the web server makes.
