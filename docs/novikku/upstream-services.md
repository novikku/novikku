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

Update this file in the same PR as any change to one of these rows. P0-01 switched off the live rows, P0-11 hid what was left of the account features, and P0-07 finished the identity rows.

**How a service is off.** Two ways:
- **Switch**: upstream's code stays, behind a guard on a constant in `src/novikku/readestServices.ts`: `READEST_CLOUD_OFFERED`, `SIGN_IN_OFFERED`, `READEST_VOICE_OFFERED`, `DEMO_BOOKS_OFFERED`. All are `false`. Upstream's tests run with them on (`vitest.setup.ts`, `src/__tests__/novikku/browser.setup.ts`), and `src/__tests__/novikku/` checks them off.
- **Address**: a Readest address, ID or key is commented out and replaced by a dead one or none, because a switch would leave it live in the code.
- **Links**: a link to Readest's web site that reaches the app is refused by `src/novikku/readestHosts.ts`, wherever the app would load it (section 3, "Links to Readest").

**The operating system** makes no request to Readest for the app either: since P0-07 no build claims `web.readest.com`, so neither Android nor iOS has that host's app-link file fetched at install.

## 1. Hosts and services

| Service | Endpoint | Key or setting | File | Status | Planned replacement |
|---|---|---|---|---|---|
| Web API (all `/api/*`: sync, storage, share, AI, DeepL, metadata, payments, Voice) | `web.novikku.invalid` (was `web.readest.com`) | Constant; overridden by runtime `apiBaseUrl`, `API_BASE_URL`, `NEXT_PUBLIC_API_BASE_URL` | `src/services/constants.ts:1055`, `src/services/environment.ts:16-20,45,50` | off (P0-01): dead `.invalid` host | Later: the server address setting (Phase 6) |
| Node API (in-app purchase check, second OPDS proxy) | `node.novikku.invalid` (was `node.readest.com`) | `NEXT_PUBLIC_NODE_BASE_URL` | `src/services/constants.ts:1056`, `src/services/environment.ts:21` | off (P0-01): dead host | – |
| Sign-in (Supabase project and its proxy) | `auth-cf.readest.com`, `auth.readest.com`, Readest's Supabase project | `NEXT_PUBLIC_DEFAULT_SUPABASE_URL_BASE64` and the matching key in `.env`; `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` | `src/utils/supabase.ts:6-49`, `.env` | off (P0-01): dead address and dummy key (do not remove the variables: the import throws); `SIGN_IN_OFFERED` | Phase 6: the self-hoster's own |
| Supabase URL written by CI | – | Actions secrets; an empty secret fell through to the project in `.env`, Readest's before P0-01 | The `.env.local` step of `release.yml` (in the switched-off `build-tauri`), `nightly.yml` and `try-appimage.yml` | off (P0-01; the last two in P0-09a): written only when both secrets are set. Novikku's release jobs write no `.env.local` (P0-09b) | – |
| Readest Voice (catalogue, stream, jobs) | via the web API | – | `src/services/tts/providers/readest.ts:127,226,344,527,609`, `src/services/tts/voiceLibrary.ts:35`, `src/services/tts/TTSController.ts:420,750` | off (P0-01): `READEST_VOICE_OFFERED`: no fetch, engine not offered | Phase 7: our own premium voices in the same provider list |
| Online voices for Read Aloud (Microsoft's Edge service, not Readest's) | `api.msedgeservices.com` (WebSocket). A web build's fallback through its own `/api/tts/edge` needs a sign-in, so it is off | Microsoft's client token, in the source. Voice choice | `src/libs/edgeTTS.ts`, `src/services/tts/EdgeTTSClient.ts`, `providers/edge.ts`, `wordPronouncer.ts`, `voicePreview.ts` | live, but no longer the default (P0-27, `ONLINE_VOICE_BY_DEFAULT`): see "Online voices" below | – |
| CJK fonts | `storage.readest.com` | Runtime `fontBaseUrl` only | `src/styles/fonts.ts:50-65` | off (P0-01): the four families load only from a `FONT_BASE_URL` a self-hoster sets, else the book falls back | Later: our own copy or another host |
| Temporary images (server side) | `storage.readest.com` | Constant | `src/services/constants.ts:1096` | login only | Off with the web API |
| Uploaded covers | `assets.readest.com` | Constant | `src/services/constants.ts:1099` | login only | Off with the web API |
| Word Lens packs | `cdn.readest.com` | Constant | `src/services/wordlens/glossPacks.ts:9` | off (P0-01): no host, so no packs to download; saved ones still work | Bundle the packs in `data/wordlens/` or host our own copy |
| Demo books (web, first visit) | `cdn.readest.com` | Constant | `src/app/library/hooks/useDemoBooks.ts:41`, `src/data/demo/library.en.json`, `src/data/demo/library.zh.json` | off (P0-01): `DEMO_BOOKS_OFFERED` | – |
| Share links | `web.readest.com` | Constant | `src/services/constants.ts:1058`, `src/utils/share.ts:18,119`, `src/libs/share.ts:4` | off (P0-11): `SIGN_IN_OFFERED`: no "Share Book" in the book menus or details, an incoming share link does nothing, `/s` goes to the library | Phase 6 |
| Annotation links, Notion marker, gift link, `/o` fallback | `web.readest.com` | Constant | `src/utils/deeplink.ts:70`, `src/services/notion/NotionClient.ts:384,418`, `src/libs/payment/gift/client.ts:106`, `src/app/o/page.tsx:72` | off (P0-01): exported links that carry the dead web address open nothing. Obsidian notes carry `novikku://` links (P0-17); Notion, Readwise and the Markdown export of a web build still carry the web address. `src/app/o/page.tsx` falls back to the site it is on (P0-07). Notion sync still recognises the old `web.readest.com` markers, without requesting them | Changed by P0-17 for Obsidian sync; the native apps' Markdown export already used `novikku://` by default. Notion and Readwise sync still write the web form, and Notion finds its blocks by it: both wait for a hand test with real accounts, or our own domain. Obsidian sync recognises the two old link forms by comparing text and never requests them. When Readest, or an older build, also syncs to the same vault, it stops updating the highlights that Novikku has relinked: its record of them no longer matches, and that does not heal when the other app is upgraded later |
| Send to Readest (email to library) | Readest's inbox address | Constant | `src/services/constants.ts:1064`, `src/hooks/useInboxDrainer.ts:72` | off (P0-11): `SIGN_IN_OFFERED`: no row or sub-page in Integrations, `/send` goes to the library, and the web build's `/api/send/fetch-url` (`src/pages/api/send/fetch-url.ts`, which names Readest to the sites it fetches) answers 404 (P0-20b) | Phase 6 at the earliest |
| DeepL proxy | via the web API | – | `src/services/translators/providers/deepl.ts:9` | off (P0-11): `SIGN_IN_OFFERED`: a provider that needs a Readest sign-in is not listed (this one, and on the web build Azure and Yandex, which go through Readest's proxy) | The user's own DeepL key (free with `NEXT_PUBLIC_SELF_HOSTED=true`). Phase 7: hosted translation |
| AI gateway and credits | via the web API | – | `src/services/ai/` (context provider), `src/hooks/useAICredits.ts:33` | login only | The user's own key. Phase 7: hosted AI |
| Metadata search | via the web API | – | `src/libs/metadata.ts:13` | off (P0-11): `SIGN_IN_OFFERED`: no "Auto-Retrieve" button | Phase 6 |
| KOSync, BookOrbit, Grimmory and OPDS proxies | via the web API | – | `src/pages/api/`, `src/app/api/opds/proxy` | Web build only; native builds connect directly | A web build needs its own origin as `apiBaseUrl` |
| Stripe | Stripe | Readest's publishable keys, commented out in `.env` (P0-07) | `src/libs/payment/stripe/client.ts:16-25` | off (P0-11): `/user` goes to the library. Without a key the module still loads; only opening a checkout would throw | Hidden. No purchase code active in our releases |
| In-app purchase IDs | `com.bilingify.readest.*` | Constant | `src/hooks/useAvailablePlans.ts:8-16` | off (P0-11): `/user` goes to the library | Hidden. App Store phase: our own IDs behind a build flag |
| PostHog | PostHog | `NEXT_PUBLIC_POSTHOG_KEY` | `src/context/PHContext.tsx:9-10` | inactive (the fork removed the default key) | Never set the key. CI checks the built app has none |
| Sentry | Sentry | `SENTRY_DSN` | `src-tauri/build.rs:164`, `src-tauri/src/sentry_config.rs:14` | inactive without a DSN | Never set it. CI checks the built app has none |
| Sentry uploads (source maps, debug files) | Sentry, organisation and project `readest` upstream | `scripts/upload-sourcemaps.mjs`, `/.github/workflows/release.yml`, `nightly.yml`, `try-appimage.yml`. Secrets `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | off (P0-09a): no default organisation or project; nothing is uploaded unless all three are set. Novikku's release jobs pass none of them (P0-09b) | None planned |
| Legal and help pages | `readest.com` pages | Constant | `src/components/LegalLinks.tsx`, `src-tauri/src/macos/menu.rs`, `src/app/user/components/PlansFaq.tsx:90`, `src/app/user/subscription/success/page.tsx:435` | off (P0-07): no Terms or Privacy link in About and the macOS Help menu, as the Maintainer decided. The two under `/user` are not reachable (P0-11) | The links return when Novikku has its own page |
| Nightly and companion downloads | `download.readest.com` | Constant | `/.github/workflows/nightly.yml:504,695`, `/.github/workflows/upload-to-r2.yml:70` | off (P0-09a): every job of `nightly.yml` and `upload-to-r2.yml` has `if: false`, so neither publishes to the bucket `readest-releases`, by hand either | Our pre-release channel, later |
| Cachix cache `readest` | `readest.cachix.org` | Nix substituter and its public key; `CACHIX_AUTH_TOKEN` to push | `/flake.nix:9-12`, `/.github/workflows/pull-request.yml` (`nix_flake_check`), `/.github/workflows/nix-build.yml` | CI: off (P0-09a), both jobs have `if: false`. `flake.nix` still names it, so a person who runs Nix on the repository and accepts its settings pulls from Readest's cache | Remove it from `flake.nix`, or our own cache, if Nix is ever supported |
| Release notes | In the signed release list (see "Updater endpoint") | – | `src/novikku/updater/UpdateContent.tsx`. Readest's flow, which reads `READEST_CHANGELOG_FILE` (`src/services/constants.ts`), is behind `READEST_UPDATER_OFFERED` | replaced (ours) | Done in P0-04b |
| Updater endpoint | GitHub releases of `novikku/novikku`, and the signed release list on its `updates` branch (`raw.githubusercontent.com`) | Constants, one address each in TypeScript and Rust | `src/novikku/updater/check.ts` and `releaseIndex.ts`, `src-tauri/src/novikku/accepted_index.rs`. Readest's flows are behind `READEST_UPDATER_OFFERED`, their commands are not registered and no page may call Tauri's updater. A build with Readest's address in `src-tauri/tauri.novikku.conf.json` fails (`src-tauri/src/novikku/build_config.rs`) | replaced (ours); the key is a placeholder (section 3) | P0-04b |
| Page metadata of the web build (canonical address, preview image) | `web.readest.com` | Constant | `src/app/layout.tsx` | off (P0-07): the page names no address | Phase 6: our own, if we host a web build |
| CORS allow-list | `web.readest.com`, Tauri, localhost | Constant | `src/middleware.ts:4` | Server side only | Phase 6: our origins |

The content-security policy in `src-tauri/tauri.conf.json:19-25` still lists `*.readest.com`, but it also allows every host, so it blocks nothing, and our overlay doesn't repeat the list. The native HTTP client refuses `readest.com` and every address under it (`deny` in `src-tauri/capabilities/default.json`, P0-07).

Nearby BookDrop is not a service of Readest's, but Novikku changes its default (P0-14): upstream starts it on first launch, so the app listens on the local network (one TCP port from 53318 to 53327, and UDP 53317) and announces the device. Here it is off until the user turns it on in Settings (`NEARBY_BOOKDROP_ON_BY_DEFAULT` in `src/novikku/readestServices.ts`, read by `src/services/localsend/devicePrefs.ts`); a stored choice is kept. "Send to Nearby Device" is still offered while it is off, and the device picker asks to turn it on.

The program is closed to the page: the `.app` on macOS, an AppImage with its tree, and else the program's folder are forbidden in the file and the asset scope, whatever else allows them, a folder that the user picks included, and the page can't rename or remove a folder above the program. A backup and a restore check every file, not only the folder. Only the Windows portable app may use its folder, and there only the app's data beside the program: the folders `Readest` and `obsidian`, `settings.json` and `feeds.json` with their backups (P0-21). If the user picks that folder, all of it but the program is open for that run, and not after a restart. Readest allows the whole folder, on every desktop system. Which app is the portable one is decided when it is built (`NEXT_PUBLIC_PORTABLE_APP=true`, for the page, the file scope and the updater alike): a `settings.json` beside another build no longer makes it portable. See `src-tauri/src/novikku/program_folder.rs`; the overlay also leaves `$RESOURCE` out of the asset scope.

## 2. Sign-in entry points

Nearly all go through `navigateToLogin` (`src/utils/nav.ts:134`). The page is `src/app/auth/page.tsx`.

| Entry point | File | Status | Plan |
|---|---|---|---|
| Sign-in row in the library menu | `src/app/library/components/SettingsMenu.tsx:381` | off (P0-01): `SIGN_IN_OFFERED` | – |
| Empty-library prompt | `src/app/library/components/LibraryEmptyState.tsx:42` | off (P0-01): `SIGN_IN_OFFERED` | – |
| Readest Cloud row | `src/components/settings/IntegrationsPanel.tsx:855-866` | off (P0-01): `READEST_CLOUD_OFFERED` | – |
| Readest Cloud counts as on when no other provider is | `src/services/sync/cloudSyncProvider.ts:101` | off (P0-01): `READEST_CLOUD_OFFERED`, even when a restored setting says on | – |
| "Keep login" push to `/auth` | `src/app/library/page.tsx:801` | off (P0-01): `SIGN_IN_OFFERED` | – |
| Every other caller of `navigateToLogin` (book item, device link, send form, AI, language, TTS and Anki panels, and others) | `src/utils/nav.ts:134` | off (P0-01): `SIGN_IN_OFFERED` makes the function do nothing. A library book's Download button instead fetches it from the reader's own cloud. P0-11 removed the screens and buttons only for the send form, the device link and share. The AI, Language, TTS voices, Anki, offline-download and Nearby callers are still in the code and are unreachable only because `NEXT_PUBLIC_SELF_HOSTED=true` (P0-01) unlocks those features | Left, two places that still reach it: pull-to-refresh with no source configured (`src/app/library/hooks/useLibraryRefresh.ts:29-31`) does nothing, silently; on desktop, turning on "Show on Discord" while signed out (`src/components/settings/IntegrationsPanel.tsx:221-225`) calls it, the call does nothing and the setting is saved |

`NEXT_PUBLIC_SELF_HOSTED=true` makes `isSelfHosted()` (`src/utils/access.ts:189`) true, which unlocks every premium gate in `src/utils/access.ts` and hides Readest AI. P0-01 sets it in `.env.tauri` and `.env.web`. NV by a native build.

**Screens and texts switched off by P0-11** (all on `SIGN_IN_OFFERED` or `READEST_CLOUD_OFFERED`; no new switch):
- `/auth` and its sub-pages, `/user` and its sub-page, `/link`, `/send` and `/s` show nothing and go to the library: `src/novikku/AccountPages.tsx`, hooked by a `layout.tsx` in each folder. `/o` stays.
- Device sign-in links are ignored (`src/hooks/useOpenDeviceLink.ts`).
- Notion has no row or sub-page on the web build, which reaches it through Readest's proxy. The apps keep it.
- Texts that named a Readest account or Readest Cloud are left out or reworded: the sync provider pages, the Forget dialogs for WebDAV and S3, the "In Readest Cloud" bookshelf filter, and the Read Aloud and voice preview errors.

**Online voices.** The service gets the text it speaks, the voice, a new random `muid` cookie for each request and, as any server does, the device's address. No account is sent. With the switch off (P0-27), text goes to it only after the user has chosen one of its voices. Otherwise a system voice reads: the native engine on a phone or Linux, else web speech, and of a browser's voices only one it says is on the device (`localService`), unless the user picked another. What a system engine does with the text is the operating system's business (some native system voices are themselves online).

| When | What is sent |
|---|---|
| Every start of Read Aloud, and of a chapter audio download with one of these voices, whatever voice reads | A probe: the fixed word `test`, voice `en-US-AriaNeural`. No book text. It is made so that the voices can be listed. A library download with no online voice chosen sends not even that |
| Reading, after the user has chosen one of these voices (in the player, in Settings, or remembered) | The book's sentences, ahead of the one being read too |
| A looked-up word, after the user has chosen one of these voices | The word |
| A voice preview | The sample or page text, to the voice the user taps |
| A chapter audio download, only with one of these voices chosen: in the reader, while it is the one reading | The chapters' text. Queued chapters wait while it is not |

With no voice chosen and no system voice for the book's language, nothing reads it: Read Aloud says so and does not start, and a looked-up word shows its error. A browser that lists no voice at all is tried, and the same message follows if it fails.

**Web build only, not fixed:** the OPDS catalogue dialog still says a connection is "proxied through Readest servers" (`src/app/opds/components/CatalogManager.tsx:544,1064`). Read Aloud's Edge engine tries the free `wss` route first, with no account (`src/services/tts/EdgeTTSClient.ts:47-79`). The "This voice is not available here" toast fires when the engine starts, not when a voice is chosen, and only if Edge fails and the audio cache is off (it is on by default).

## 3. Identity

| Item | Value | File | Status | Planned replacement |
|---|---|---|---|---|
| App ID | `app.novikku`, `group.app.novikku`, `iCloud.app.novikku` | `src-tauri/tauri.conf.json`, Apple project files | replaced (ours) | – |
| Deep link scheme | `novikku://`. `readest://` is not registered | `src-tauri/tauri.novikku.conf.json` (`deep-link`), `src-tauri/gen/android/app/src/main/AndroidManifest.xml`, `src-tauri/Info-ios.plist`, `src-tauri/gen/apple/Readest_iOS/Info.plist` | replaced (P0-07). `src/utils/deeplink.ts` still reads a `readest:` link, which nothing sends to the app now | Phase 6: stop reading it |
| Sign-in redirect | `readest://auth-callback` | `src/app/auth/page.tsx:42`, `src-tauri/src/macos/safari_auth.rs:193`, the default in `NativeBridgePlugin.swift:1112` | Unused while sign-in is hidden; `/auth` goes to the library (P0-11). Not registered (P0-07) | Phase 6: `novikku://auth-callback` |
| App link | `web.readest.com` | The overlay, `AndroidManifest.xml`, `src-tauri/gen/apple/Readest_iOS/Readest_iOS.entitlements` | off (P0-07): claimed by no build. The app still recognises such a link when one is shared or pasted, and never loads it: "Links to Readest" below | Later: our own domain, if any |
| Google OAuth client IDs | Readest's, commented out | `src/services/sync/providers/gdrive/buildGoogleDriveProvider.ts` | off (P0-07): Google Drive is not offered without a client of ours | `NEXT_PUBLIC_GOOGLE_CLIENT_ID` for the apps, `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID` for the web build: "OAuth redirect schemes" below |
| Microsoft OAuth client ID | Readest's, commented out | `src/services/sync/providers/onedrive/buildOneDriveProvider.ts` | off (P0-07): OneDrive is not offered without a client of ours | `NEXT_PUBLIC_MICROSOFT_CLIENT_ID` |
| Dropbox app key | Readest's, commented out | `src/services/sync/providers/dropbox/dropboxOAuthConfig.ts` | off (P0-07): Dropbox is not offered without a client of ours | `NEXT_PUBLIC_DROPBOX_APP_KEY` |
| Hardcover OAuth client ID | Readest's, commented out | `src/services/hardcover/hardcoverOAuth.ts` | off (P0-07): Hardcover is not offered without a client of ours, and a stored connection, a token pasted into an older version included, is taken for none. Orchestrator's decision, reversible by the Maintainer | `NEXT_PUBLIC_HARDCOVER_CLIENT_ID`. It signs in with a code typed on Hardcover's site, so it needs no redirect scheme |
| OAuth redirect schemes | `readest-onedrive`, `readest-dropbox` and the one from Readest's Google client ID | The overlay, `AndroidManifest.xml`, both iOS plists | off (P0-07): registered by no build | `novikku-onedrive`, `novikku-dropbox` and the one from our Google client ID, when we have the clients |
| Apple team ID | Readest's, commented out | `src-tauri/gen/apple/project.yml`, the Xcode project; `null` in the overlay, which removes the one in `src-tauri/tauri.conf.json` | off (P0-07): a build has none unless `APPLE_DEVELOPMENT_TEAM` and `TAURI_APPLE_DEVELOPMENT_TEAM` are set, both to the same ID: "Apple team" below | The Maintainer's own, after enrolment |
| macOS provisioning profile | For Readest's bundle ID | `src-tauri/profiles/ReadestDeveloperID.provisionprofile`; `src-tauri/tauri.macos-nonestore.conf.json` no longer embeds it | off (P0-07). Nor does that file add the iCloud entitlements: macOS stops an app that claims them without a profile that grants them. So iCloud sync can't work in a macOS build yet | After enrolment: a profile and entitlements of ours |
| Updater public key | A placeholder | `src-tauri/tauri.novikku.conf.json`, the only place. `READEST_UPDATER_PUBKEY` in `src/services/constants.ts` is empty | No update can verify until the placeholder is replaced, and a release build with an updater fails with it. A build also fails on a key that does not decode, and on Readest's key or one of test data, however it is wrapped | The Maintainer's key |
| Discord application ID | Inherited (owner NV) | `src-tauri/src/discord_rpc.rs:7` | live when the user turns on Discord presence. **Kept on purpose**: the Maintainer decided that Discord presence stays exactly as it is, with the inherited ID | None planned |
| Apple sign-in and in-app purchase | Readest's service IDs | Auth page, payment code; the Apple sign-in entitlement in `Readest_iOS.entitlements` | Hidden with sign-in. The entitlement is commented out (P0-07) | App Store phase |
| App-link files | `apple-app-site-association` (Readest's team ID and app ID, with the paths `/auth`, `/o`, `/s`, `/clip` and `/link`) and `assetlinks.json` (Readest's Android package and signing certificates) | `public/.well-known/` | **Kept on purpose**, unchanged: they are Readest's files for Readest's app and domain, and `merge-upstream` expects them. They let a site point its links at an app; they claim nothing for Novikku. A web build serves them unchanged, and the native apps carry them in their assets, where nothing reads them | Web phase: replaced with ours, or no longer served |

**Links to Readest.** `src/novikku/readestHosts.ts` knows `readest.com` and every address under it. What happens to such a link:

| It arrives by | What the app does |
|---|---|
| Another app or the system | A link to a book or annotation opens that book if it is in the library; a share or device link does nothing; any other is refused with "Could not fetch this page". Nothing is loaded |
| Inside a `novikku://clip?url=` link | Refused, without a message for a book, annotation, share or device link |
| The iOS share sheet | Refused with the same message. If Safari handed over the page's content with the link, that is not imported either |
| Typed or pasted into From Web Browser, Import Web Novel or a feed address; a feed that another page names; an article of a feed | Refused before a request, with a translated message |
| Named by a catalogue on another host: a book, a cover, a folder | Not fetched. A sync skips it and goes on; the book keeps the cover in its file; the download button shows an error |
| `/opds?url=`, or a feed, on a web build | Refused before the build's proxy is asked |
| Typed as the address of a server or catalogue (OPDS, KOReader sync, WebDAV and others), or `/library?url=` and `/opds?url=` in an app | The native HTTP client refuses it. NV in a running app |
| `/library?url=` on a web build | Refused |

Open on purpose, with whose act it is:

- A redirect from another site to Readest: that site's act. The Rust downloader checks the first address only, as does the HTTP plugin where it follows redirects itself. Requests to a server or catalogue of the user's that go through `src/utils/tls.ts` are checked on every redirect (P0-18), and so is the audio of a catalogue before it is played.
- Pictures in a clipped page that are stored at Readest: the act of whoever wrote the page.
- A click on a link to Readest inside the app's web browser: the reader's act.
- `<img>` addresses in books, feeds and catalogues: the act of whoever made them.

**OAuth redirect schemes.** A sync provider is offered only when the build has a client ID of ours (`src/novikku/oauthSync.ts`), from its environment variable or from `src/novikku/oauthClients.ts`. No scheme is registered now. To add a provider, without another edit in Readest's files:

1. Create the client. Register these redirects with it: `novikku-onedrive://auth` for Microsoft; `novikku-dropbox://auth` for Dropbox; for Google, an iOS-type client, whose redirect is its own ID reversed (`com.googleusercontent.apps.<id>:/oauthredirect`). A web build uses `/onedrive-callback`, `/dropbox-callback` and `/gdrive-callback` on its own address instead, and Google needs a second client, of the web type.
2. Add the scheme to both lists in `src-tauri/tauri.novikku.conf.json`: `{ "scheme": ["novikku-onedrive"], "appLink": false }` under `mobile`, `"novikku-onedrive"` under `desktop.schemes`. From there Tauri registers it on macOS, Windows, Linux and Android; an Android build writes it into the generated block of `AndroidManifest.xml`. Commit that change: the block stays inside our marker, which ends after `</activity>` because a build writes the block again just before that line. `identity.test.ts` fails until the committed file is what a build would write. iOS needs none: its sign-in window returns the answer to the app that opened it.
3. Set the client ID, and update the expected schemes in `src/__tests__/novikku/identity.test.ts`.

A client ID without step 2 shows a provider whose sign-in never comes back on desktop and Android.

**Apple team.** The Tauri CLI writes `APPLE_DEVELOPMENT_TEAM` into the app's target. The share extension and the widget read `TAURI_APPLE_DEVELOPMENT_TEAM`, because the CLI hands only some variables on to Xcode, those that begin with `TAURI` among them. A simulator build and an unsigned build need neither. With `IOS_CERTIFICATE` or `IOS_MOBILE_PROVISION` set as well, the CLI adds several signing lines to the app's target, and each one after the first lands outside `buildSettings` (`tauri-cli/src/helpers/pbxproj.rs`), so the team would be lost: the release workflow (P0-09b) must check the team in the signed app. `com.apple.developer.carplay-audio` is still in the iOS entitlements, and Apple grants it per team: at enrolment, the Maintainer asks for it or it is removed, or a signed device build may be refused. Don't commit what an iOS build does to `project.pbxproj`, `Info.plist` and `Readest_iOS.entitlements`: it writes the team in and strips the marker comments.

**OPDS sign-in** is the one link that both apps claim: `opds://` on desktop and `opds://authorize` on Android. The OPDS specification fixes this callback for every client. The answer carries the access token, with no PKCE, so with both apps installed the wrong one may receive it; it then ignores it, because `state` does not match. A known exception to being installable side by side.

**macOS builds** pass one overlay, `--config src-tauri/tauri.novikku.conf.json`, which `pnpm tauri` adds. `tauri.macos-nonestore.conf.json` is now empty: passing it as well does no harm.

## 4. Third-party hosts (not Readest's)

Kept as upstream has them. Listed so a store review can be answered.

| Host | Use | When |
|---|---|---|
| Google Fonts, jsDelivr, cdnjs, db.onlinewebfonts.com | Fonts for reading | Every book opened, some only for Chinese, Japanese and Korean: "Fonts" below |
| GitHub (`novikku/novikku`) | The release list, updates | Update checks |

**Fonts** (P0-18, read from the code at `2a0c065c0`; Readest's behaviour, not changed). All of it is in `src/styles/fonts.ts`, `mountAdditionalFonts`, and no setting turns it off. It is called when the reader opens (`src/app/reader/components/Reader.tsx:89`), for each chapter shown (`src/app/reader/components/FoliateViewer.tsx:696`) and for a footnote window (`src/app/reader/components/FootnotePopup.tsx:504`). The web view keeps what it has loaded, so this is not one request per chapter.

| Request | Where | Who makes it |
|---|---|---|
| `fonts.googleapis.com`: one stylesheet for 12 families (Bitter, Fira Code, Literata, Merriweather, Noto Sans, Open Sans, Roboto, Roboto Slab, Vollkorn, PT Sans, PT Serif, PT Mono) | `fonts.ts:9-22,31-39` | Everyone who opens a book, whatever font is chosen |
| `fonts.gstatic.com`: the font files that stylesheet names | From the stylesheet | Only for a family and an alphabet that the page uses. The default fonts are Bitter and Roboto, so in practice everyone; not with a system or imported font for every text |
| `cdn.jsdelivr.net`: the stylesheet of MiSans L3, then its files as they are used | `fonts.ts:63` | "CJK" below. MiSans L3 is the last fallback for characters no other font has |
| `cdnjs.cloudflare.com`: the stylesheet of LXGW WenKai GB Screen, then its files as they are used | `fonts.ts:64` | "CJK" below. It is the default CJK font |
| `fonts.googleapis.com`: a second stylesheet (LXGW WenKai TC, Noto Sans SC, Noto Sans TC, Noto Serif JP), then files from `fonts.gstatic.com` as they are used | `fonts.ts:24-29,74-80` | "CJK" below |
| `db.onlinewebfonts.com`: FangSong, Kaiti, Heiti, XiHeiti | `fonts.ts:83-124` | "CJK" below, only when a book asks for one of these names and the device has none of the local fonts listed first |

"CJK" is a book whose language is Chinese, Japanese or Korean, or any book when the app or the system is in one of these languages (`isCJKEnv`, `src/utils/misc.ts:55`). None of these hosts is told which book is open, but each sees the device's IP address and when a book is opened. In the apps the Google stylesheets are also kept in the cache folder for use offline (`fonts.ts:126-162`). `src/sw.ts:86-97` only caches the same hosts on the web, and also names `ik.imagekit.io`, which nothing asks for. The hosts are allowed by `style-src` and `font-src` in `src-tauri/tauri.conf.json`. A book's own styles can name other hosts: the act of whoever made the book. The stylesheets load into the app page as well as the book, so a changed one could restyle the reader and leak attribute values through `url()` requests. The jsDelivr and cdnjs addresses are pinned versions, so an `integrity` attribute would close those two; computing it needs the files. Both that and whether to bundle fonts are the Maintainer's decision.

## 5. Build-time links to Readest

These are not contacted by the app, but our builds depend on them.

| Item | Where | Plan |
|---|---|---|
| Submodules on `github.com/readest`: `foliate-js`, `tauri`, `simplecc-wasm`, `tauri-plugin-turso`, `js-mdict`, `tauri-plugin-webview-upgrade` | `/.gitmodules` | Keep following upstream. Mirror them before any takedown risk matters ([decisions.md](decisions.md) D10) |
| Linux CEF runtime from Readest's Tauri fork | `scripts/tauri.mjs`, `/Cargo.cef.lock` | Follow upstream |
| Companion clients that contact Readest: the KOReader, Calibre and CrossPoint plugins (`apps/readest.koplugin`, `apps/readest-calibre-plugin`, `apps/readest-crosspoint-plugin`) and the browser extension (`extensions/send-to-readest`) | `/.github/workflows/release.yml:169-348` and the KOReader job in `nightly.yml` | off (P0-09a): the five jobs have `if: false`. The code stays for merges |
| Public Docker image and Vercel deployment | `/.github/workflows/docker-image.yml`, `vercel-merge.yml` | off (P0-09a). The image: manual only, no push on a commit or a published release, until the server phase. Vercel: `if: false` |
| Readest's Cloudflare deployment | `wrangler.toml`, `worker.ts`, `open-next.config.ts`, `workers/` | Never deployed by us |

## 6. Edits without a marker

JSON and plain text have no comments, and a tool writes the lock files again without ours, so fork edits to those files of Readest's are listed here (prompt 3.6), and `pnpm nvk:markers` fails on one that isn't. So are files we deleted or moved, submodules we point at another commit, and files where a marker can't keep Readest's line as a comment; in those, every change still needs its marker. (A `${{ … }}` in a workflow is kept as `<secret>` in the comment, because GitHub fills it in inside a comment of a `run:` script too.) The script reads the first column: `*` stands for part of one path segment. `apps/readest-app/src/novikku/listed-fingerprints.json` holds a fingerprint of what the fork changed in each listed file that differs from Readest's, and the lint fails on a file without one, with another one, or a fingerprint without such a file. The `version` of a `package.json` is left out. After an edit to a listed file, describe it here and run `pnpm nvk:markers --write`, so that review sees the edit and the new fingerprint together. After an upstream merge, `scripts/nvk-listed-diff.mjs` (a step of `merge-upstream`) shows how our changes to these files differ from before. A plain text file where only the app's name differs needs no row.

| File | Fork edit | Status |
|---|---|---|
| `src-tauri/tauri.conf.json` | App name, binary name, app ID, "Novikku Book Package" and "Novikku CLI". The updater, the deep-link lists and the Apple team are Readest's: ours are in `src-tauri/tauri.novikku.conf.json`, which exists only in this fork | Present |
| `src-tauri/tauri.windows.conf.json` | "Novikku Book Package"; the thumbnail DLL is installed as `novikku_thumbnail.dll` | Present (name only) |
| `src-tauri/tauri.macos-nonestore.conf.json` | `bundle.macOS` is empty: no entitlements file and no embedded provisioning profile of Readest's (P0-07) | Present |
| `src-tauri/capabilities/default.json` | The opener may open `https://github.com/novikku/*` instead of `https://github.com/readest/*`. The HTTP client no longer allows `https://*.readest.com`; a `deny` list refuses `readest.com` and every address under it, over `http` and `https` (P0-07). `shell:allow-spawn` (the three programs that started a downloaded update), `allow-verify-update-signature` and `allow-install-nightly-update` are removed, and `native-bridge:deny-install-package` is added: updates are installed by the native side (P0-04b). `fs:allow-rename` and `fs:allow-remove` have a `deny` list with `$APPCONFIG`, `$APPDATA` and `$APPCACHE`: the page can rename and remove what is in these folders, but not the folders themselves, which hold the updater's closed ones (P0-04b) | Present |
| `src-tauri/capabilities/desktop.json` | `updater:default` is removed: no page may call Tauri's updater. The commands of ours are granted in `src-tauri/src/novikku/updater-capability.json`, which exists only in this fork (P0-04b) | Present |
| `src-tauri/capabilities/webdriver-remote.json` | `allow-verify-update-signature` and `allow-install-nightly-update` are removed: the commands are gone (P0-04b) | Present |
| `public/manifest.json` | `name`, `short_name`, `description`; the icons are `/icon-192.png` and `/icon.png`, plus the maskable `/icon-maskable-192.png` and `/icon-maskable-512.png`, instead of `/icon.png` three times | Present (name and artwork only) |
| `public/locales/*/translation.json` | The app's name, in keys and values. Our own strings are in `novikku.json` | Present (name only) |
| `package.json` | Script `i18n:extract:nvk`, which extracts Novikku's own strings | Present |
| `package.json` | Script `build-web` runs `next build` through `scripts/nvk-build-env.mjs web`, so the web build gets its flags | Present |
| `package.json` | `version` is Novikku's own (0.1.0), not Readest's; keep it in every merge. The Readest version is in `src/novikku/upstream.json` | Present |
| `package.json` | Script `nvk:markers`, which `lint` runs too | Present |
| `package.json` | Every script that calls `tauri` itself passes `--config src-tauri/tauri.novikku.conf.json`. `pnpm tauri` adds it (`scripts/tauri.mjs`). `src/__tests__/novikku/tauri-overlay.test.ts` fails on a new script without it, and `src-tauri/build.rs` on any build | Present |
| `package.json` | `Novikku.ipa` and `Novikku.app` in `dev-ios`, `dev-ios-sim` and `dev-macos` | Present (name only) |
| `.claude/skills/release-qa/qa.example.json` | "Novikku QA", "Novikku Lite" | Present (name only) |
| `/apps/readest-lite/src-tauri/tauri.conf.json` | "Novikku Lite", `app.novikku.lite` | Present (name only) |
| `/apps/readest-lite/src-tauri/capabilities/default.json` | The opener may open `https://github.com/novikku/*` instead of `https://github.com/readest/*` | Present (name only) |
| `/apps/readest-lite/kindle/menu.json` | "Novikku Lite" | Present (name only) |
| `/apps/readest-lite/parity/scenarios/kindle-library-book.json` | "About Novikku" | Present (name only) |
| `/data/metainfo/appdata.xml.sha256` | Checksum of our `appdata.xml`. Write it again after every edit to that file | Present |
| `/fastlane/metadata/*/description.txt` | App name; the support address is our issue tracker, not `support@readest.com` | Present |
| `/fastlane/metadata-macos/*/description.txt` | The same | Present |
| `/fastlane/metadata/android/*/full_description.txt` | The same | Present |
| `/fastlane/metadata/en-US/marketing_url.txt` | Our repository, not `readest.com` | Present |
| `/fastlane/metadata/en-US/support_url.txt` | Our issue tracker, not `readest.com/support` | Present |
| `/fastlane/metadata/android/en-US/video.txt` | Deleted: it named a video of Readest on `cdn.readest.com` | Deleted |
| `src-tauri/gen/android/app/src/main/res/mipmap-tvdpi/ic_launcher_foreground.xml` | Deleted: Readest's icon for small e-ink screens. Ours is `drawable-tvdpi/ic_novikku_foreground.xml` | Deleted |

## 7. What the automated checks cover

- `src/__tests__/i18n/brand-name.test.ts` and `.claude/skills/merge-upstream/brand-audit.mjs` check the app's name. The audit skips `(web|node|storage|assets|api|send|tts).readest.com` on purpose, and `auth-cf.readest.com` matches no rule, so neither is a server-contact check.
- `src/__tests__/novikku/no-readest-hosts.test.ts` scans `src/`, `public/`, `worker.ts`, `/docker`, all of `src-tauri/` but build output, and the app's committed `.env*` files, for `readest.com` hosts and hosted Supabase projects. Each one left has an entry with a reason and a count in `readest-hosts-allowlist.json` beside it. The test's header lists what it can't see; it guards against accidents only.
- `src/__tests__/novikku/identity.test.ts` parses the files that register the app with an operating system (the Tauri config with the overlay, the Android manifests, the plists, the entitlements, the Xcode project) and fails on a link scheme, app link, team ID, Apple sign-in or provisioning profile that isn't ours. `oauth-providers.test.tsx` checks that Google Drive, OneDrive, Dropbox and Hardcover are not offered, built or switched on by a setting without a client of ours. `readest-links.test.ts` checks that a link to Readest is not loaded, `readest-downloads.test.ts` that a file a catalogue names there isn't either, and `readest-pages.test.tsx` the legal links, the page metadata, the `/o` page and the Stripe keys.
- `src/__tests__/novikku/readest-services-off.test.tsx` checks that every switch is off and what the app does then, and the guard in `release.yml`. `own-cloud-download.test.tsx` and `notion-old-markers.test.ts` check two things that broke without an account or with the new address. `stored-session.test.tsx` checks that a session left by an earlier build is not used or sent, and stays stored.
- `scripts/nvk-check-built.mjs` checks a built app: the web, Node and Supabase addresses the build resolved must be the dead ones, whether they came from a tracked env file, a `.env*.local` file or an Actions secret, and no Sentry DSN or PostHog key may be in it. `scripts/nvk-check-absent.mjs` checks that the modules its channel leaves out are not in it. It also fails a build that was not `selfhosted`. `.github/actions/nvk-check` runs both, and `scripts/nvk-check-embedded.mjs`, after every app build (P0-09b): `nvk-builds.yml` on pull requests, `mac-runner.yml` on `try/` branches (P0-28), the `nvk-*` jobs of `release.yml`, `android-e2e` and `try-appimage`.
- `src/__tests__/novikku/workflows.test.ts` checks the workflows: each starts on the decided events and no others (`pull-request` and `codeql` for `main` only, `android-e2e` for a labelled pull request or by hand), so a new workflow fails until it is added; the Maintainer's Mac runs only `mac-runner.yml` and, for pull requests of this repository that no bot opened, the `macos` job of `nvk-builds.yml`, under the rules in `mac-runner.md`; Dependabot opens no version update; the switched-off jobs are exactly its list; the only job that calls another workflow is `nvk_builds`; every app build names its channel and is followed by the checks; only `nvk-publish` holds the updater and Android keys and can write; it stops without them and verifies the release index before and after writing it; no other job builds a companion, except two named ones that publish nothing; no script has a secret, `env` or the run's token written into it, and no job or workflow environment holds a secret, except `upload-to-r2`'s; a release tag reaches a script quoted; no Sentry organisation or project of Readest's is named; and the `.env.local` steps, the Android keystore steps and `upload-sourcemaps` behave. It reads YAML with its own small parser, which refuses the forms it can't read. It does not check path filters, activity types or schedules.
- `pnpm nvk:markers` (`scripts/nvk-markers.mjs`, part of `pnpm lint`) compares every file of Readest's with the commit we are based on. A change outside a marker, a marker without its pair, a line of Readest's that a marker drops without a comment, an unlisted file of section 6, a commit in `src/novikku/upstream.json` that isn't the one merged last, and a listed file whose change is not the one recorded in `src/novikku/listed-fingerprints.json` fail.
- `src-tauri/build.rs` stops a native build whose updater isn't ours. `src/__tests__/novikku/tauri-overlay.test.ts` fails when Readest adds a link scheme that `src-tauri/tauri.novikku.conf.json` neither has nor leaves out on purpose.
- `e2e/tests/novikku/no-readest-hosts.spec.ts` opens the library, a book and every settings tab in a browser, in English and Chinese, and fails on any request to `*.readest.com` or `*.supabase.co`. It can't see requests the web server makes.
