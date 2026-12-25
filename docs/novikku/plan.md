# Novikku plan

Approved by the Maintainer on 2026-12-24. This is the working plan for Novikku; change it only with the Maintainer's agreement, and record each change in [decisions.md](decisions.md).

Paths are relative to `apps/readest-app/` unless they start with `/`. `F/` is `packages/foliate-js/` (a git submodule of `readest/foliate-js`). Section numbers such as "3.6" without "§" refer to [prompt.md](prompt.md) Part B, the planning prompt. "§" refers to this plan, which is split over four files: §0–§2 and §5–§8 are in [plan.md](plan.md), §3 in [architecture.md](architecture.md), §4 (D1–D14) in [decisions.md](decisions.md) and §9 in [backlog.md](backlog.md). "NV" marks what nobody verified.

## Context

Novikku is a fork of Readest. The goal is a source system for online novels (browse, follow, update, download, read) on top of Readest's reader, while staying mergeable with upstream, contacting no Readest server, and shipping through our own channels first.

Thirteen read-only explorers produced the findings in §2 by reading code and public documents. Nothing was built or run. The Maintainer's answers and decisions are recorded at the top of [decisions.md](decisions.md).

## 0. Where the prompt's assumptions were wrong

1. **`NEXT_PUBLIC_DISABLE_UPDATER` is not a pattern for removing code.** It hides the updater; the code stays in the bundle (§2.3). Removal needs a module alias to a stub plus a check on the built app. §4 D7.
2. **A Web Worker is not a sandbox in this app.** It can reach the network, the app's storage and library files (§2.3). Untrusted code needs an interpreter with no ambient access. §4 D3.
3. **The nightly channel is not hidden.** Its toggle shows whenever the updater is on (§2.9).
4. **`gedoor/legado` was emptied in May 2026, after a criminal conviction**, not in September over a notice. The reported facts that mattered were running source channels and earning from them (§2.13). This raises the bar in §4 D10.
5. **IzzyOnDroid is likely closed to us.** It opposes apps written with generative AI and limits apps to about 30 MB; our APK is about 50 MB. Flathub requires a human-written manifest and refuses lightly changed forks. F-Droid expects more than a rebrand and about six months of public development. The store order in 3.11 changes: GitHub first, F-Droid later. The Maintainer decided to skip IzzyOnDroid (D14). §6.
6. **`isSelfHosted()` does not work in native builds today**, as suspected, but one build variable fixes it and unlocks every local feature with no code edit (§2.8).
7. **Four of Readest's five suggested OPDS catalogues don't meet the bar that prompt section 6 sets for new built-in sources** (terms that clearly allow app access). They are not blocked: they are links the user chooses to add, and Readest ships them. The Maintainer decided to keep all five as upstream has them (§4 D13).
8. **Version 0.1.0 has a lower Android version code than today's 0.12.26 test builds.** They must be uninstalled first. No public user is affected (§2.9).
9. **The App Store may not be reachable at all.** Readest has no contributor agreement, so the AGPL permission would have to come from Readest and plausibly from its outside contributors (§2.13). Ask the lawyer before any App Store-only work.
10. **Android plans to require developer verification for sideloaded apps in 2027** (§2.10). On certified devices, an APK whose package name and signing key are not registered with Google would install only through adb or an "advanced flow". That would hit our main channel, the GitHub APK. Registering costs $25 and means verifying the Maintainer's identity with Google, so it is the Maintainer's choice, not a requirement of this plan. The exact date, and whether updates to already installed apps are blocked, were not verified.

## 1. Vision, users, scope

**Vision.** One app that reads web novels as well as Readest reads EPUB files: follow a novel from a source, get new chapters, keep them offline, and read with Readest's typography, Read Aloud, translation and sync. Local files stay as good as they are.

**Target users.**
- Web-novel readers on Android who use LNReader or Legado today and want a better reader.
- Readest users who also follow serial fiction.
- iPhone readers, first through an IPA, who can use built-in sources and, later, rules-only sources.

**MVP (Phase 2, version 0.2.0), Android and desktop:**
- built-in open-licence sources, on every platform including iOS
- LNReader-style plugins installed from a repository address the user types, with consent
- browse, search, follow, chapter list, read with lazy loading, continuous scroll
- download queue with pause, resume and retry
- chapter checks while the app is open, with catch-up at launch
- Cloudflare check by hand in the in-app browser
- clear failure reports per source

**Non-goals for the MVP:** rules-only and JavaScript sources, the source editor, the automatic solver and FlareSolverr, sync of chapters and sources, background work while closed, categories with settings, trackers, AI translation, any server, any purchase, web build support for sources.

**Out of scope for the project:** manga and video, image upscaling, page OCR, E-Hentai features, shipping or hosting any third-party source or source list.

## 2. Findings that shape the design

Everything here comes from reading code. Nothing was built or run. "NV" marks what nobody verified.

### 2.1 Reader pipeline
- Open path: `src/store/readerStore.ts:333-385` picks the content source (PSE stream, feed, file). A new source kind fits there. The `BookDoc` type is `src/libs/document.ts:158`.
- Foliate loads a section only when reached or when preloading neighbours (`F/paginator.js:6068`, `:5650`+). `load()` may be async. A rejected `load()` leaves a blank page with no retry (`:6072-6076`); there is no timeout. So a chapter loader must always resolve, to content or to an error page.
- The spine is fixed at open: `paginator.sections` is a copy (`F/paginator.js:2820`), and progress tables and TOC maps are built once (`F/view.js:259-268`). Growing it live needs edits in the submodule. Growing it on the next open, or by `recreateViewer` (`readerStore.ts:705`), needs none.
- `size` feeds progress, locations, time left and the slider (`F/progress.js:160-227`). Size 0 gives a chapter no share; all zero gives NaN. Estimates work but shift percentages when corrected.
- Positions and notes are CFIs whose spine step is the section index (`src/types/book.ts:766-772`, `:220`). Appending chapters is safe. Inserting, removing or reordering breaks later positions. `XCFI.extractSpineIndex` (`src/utils/xcfi.ts:75`), TOC lookup by CFI order (`src/services/nav/lookup.ts:23`) and KOSync xpointers (`xcfi.ts:831`) all need CFI order to equal reading order.
- Continuous scroll across sections already exists in scrolled flow (`F/paginator.js:2587-2635`).
- Content transformers run only when the book has `transformTarget` and `loadContent` (`src/services/transformService.ts:4-17`, `FoliateViewer.tsx:586-632`). RSS feed books have neither, so proofread rules don't apply to them. `src/utils/htmlBook.ts:193-272` is the template that does.
- An empty or thin TOC makes the app load the text of every section at open (`src/services/nav/enrichment.ts:105-142`). A one-entry-per-chapter TOC avoids it.
- Whole-book consumers that would pull every chapter: search (`librarySearchService.ts:762`), AI index (`ragService.ts:122`), X-Ray (`xray/bookText.ts:190`), note page back-fill (`Annotator.tsx:1405-1446`). They must be limited to downloaded chapters.
- Reaching 100% marks a book finished (`readerStore.ts:612`); wrong for an ongoing novel.
- Per-book settings are a diff over global view settings (`readerStore.ts:521`, `src/utils/serializer.ts:46`). The theme is global (`src/store/themeStore.ts:40-64`); `BookStyle.theme` exists (`src/types/book.ts:347`) but nothing reads it.
- `ProofreadRule` (`src/types/book.ts:606`) already has book and library scope, regex and "only for TTS". It is the base for the name list.

### 2.2 Library, storage, sync
- A `Book` row needs no file. RSS feed books are the precedent: `feed://` URL, hash = md5 of the descriptor, format `EPUB`, a manifest in `Books/<hash>/feed-manifest.json` with append-only slots, articles as files (`src/services/rss/feedBook.ts:14,98`, `feedManifest.ts:31-68`). About 15 files special-case `isFeedBook`.
- The library is one `Books/library.json` rewritten on every save (`src/services/libraryService.ts:16,64`). Chapter lists must not live in Book rows. Turso (SQLite) is available on every platform via `openDatabase`, with migrations in `src/services/database/migrate.ts`.
- Sync through the user's own cloud exists for WebDAV, Google Drive, S3, OneDrive, Dropbox and iCloud (`src/services/sync/file/`, `providers/`). It is paywalled by one constant, `CLOUD_SYNC_REQUIRES_PREMIUM` (`src/utils/access.ts:74`).
- File sync does not carry a fileless book to another device: a book folder with no book file is skipped (`src/services/sync/file/engine.ts:1041-1057`). This affects RSS feeds today.
- "Book data" sync (`src/services/sync/bookData/`) carries many immutable per-book files (TTS audio, X-Ray, translations). It fits chapters. Files are immutable and deletions don't propagate, so a changing chapter list needs snapshot files.
- Older clients drop unknown top-level Book fields and unknown `config.json` keys, but keep `metadata` as one object. Fork data belongs in `metadata` or in separate files.
- The transfer queue is keyed by book and re-serialises itself to localStorage on every change (`src/services/transferManager.ts:506,925`). It fits one job per novel, not one per chapter.
- Backups are manual zips of `library.json`, settings and each book folder (`src/services/backupService.ts:478-572`). Chapters stored under `Books/<hash>/` are included automatically. No scheduled backup exists.
- Groups are a `/`-separated name on the Book; there is no group record and no per-group settings (`src/store/libraryStore.ts:256-264`).

### 2.3 Plugin runtime
- `src/services/plugins/` is dictionary-only: a strict manifest with no permission or domain field (`contract.ts:20-35`), one statically bundled plugin (`catalog.ts:12-18`), host calls for file ranges and SQL only (`hostCalls.ts:15-26`). No fetch, no key-value storage, no timeout; abort does not terminate the worker (`runtime.ts:252-262`).
- A same-origin Web Worker is not a sandbox here. It has global `fetch` with `connect-src` open to all hosts (`src-tauri/tauri.conf.json:17-26`), IndexedDB, OPFS and Cache Storage, and can read library files through the `asset:` and `rangefile` protocols without IPC (`tauri.conf.json:27-39`, `src-tauri/src/range_file.rs:102-109`). Tauri IPC is blocked by an invoke key, with a possible Android exception (NV).
- On Android a sandboxed iframe is not an IPC boundary either: wry injects its init scripts and the `ipc` object into all frames (NV on a device).
- No JS engine (QuickJS or similar) is in the repo. `cheerio` is only a transitive dependency.
- `NEXT_PUBLIC_DISABLE_UPDATER` only hides the updater: its one use is `nativeAppService.ts:649-652`, and the updater code stays in the bundle. Next inlines a `NEXT_PUBLIC_*` value only when it is set. There is no iOS-specific frontend build and no check on built output for feature absence. The working precedent for real exclusion is a module alias to a stub (turso WASM in `next.config.mjs`, tested in `src/__tests__/next-config.test.ts:86-93`).

### 2.4 Fetching, importer, browser
- The "From Web Novel" importer (`src/services/novel/`) builds one static EPUB: heuristics for the chapter list, Readability for text, 4 parallel workers with no per-host limit, no pagination, a silent cut at 2,000 chapters, and no way to refresh later.
- `browserFetch` (`src-tauri/src/browser_fetch.rs:192`) is a native reqwest GET that reads the in-app browser's cookies before each hop and writes `Set-Cookie` back, on every Tauri platform. Limits: GET only, fixed header allow-list, no response headers, a new client per call, 15 s, 20 MB, and probably no gzip/brotli (lockfile reading only).
- The in-app browser exists on desktop, Android and iOS (`src-tauri/src/web_browser.rs`, `WebBrowserController.kt`, `WebBrowserController.swift`). No navigation or cookie events reach the frontend.
- `clip_url` (`src-tauri/src/clip_url.rs`) renders a page in a hidden webview and returns its HTML. It is hidden on Android, iOS and macOS; Windows and Linux still show a window. It captures after a fixed delay, so it can return a challenge page. On mobile it needs a live Activity or view controller.
- The User-Agent is a hard-coded macOS Chrome 124 string in six places; nothing reads the real webview User-Agent.
- No Cloudflare detection exists anywhere. Whether a site accepts reqwest's TLS fingerprint with webview cookies is NV and is a Phase 1 spike.
- No shared fetch wrapper or per-host rate limiter. Reusable parts: `src/utils/concurrency.ts`, `src/services/hardcover/rateLimit.ts`, `src/services/ai/utils/retry.ts`, `decodeHtmlBody` (`novelImport.ts:184-202`), `isBlockedHost` (`src/utils/network.ts:56`).
- Parsing: `DOMParser`, Readability and DOMPurify only; `DOMParser` is not available in workers.
- OPDS subscriptions (`src/hooks/useOPDSSubscriptions.ts`) are the closest existing "follow and update" engine. The five suggested catalogues are in `src/app/opds/components/CatalogManager.tsx:62-98` and are hidden on App Store builds by `isOnlineCatalogsAccessible` (`nativeAppService.ts:756`).
- Source credentials today sit in plain settings; OAuth tokens use the OS keychain through `setSecureItem` (`src/utils/bridge.ts:519-565`).

### 2.5 Native and background
- There is no OS background scheduling on any platform: no WorkManager, no BGTaskScheduler, no notification plugin. Only Read Aloud survives backgrounding. Periodic work is a set of separate 5-minute JS timers (OPDS, Audiobookshelf, BookOrbit, replica sync, inbox).
- All check, download and sync logic is TypeScript with queues in localStorage, so a native background worker cannot run it without a webview.
- Network type and charging state are available through the device-info plugin but unused; `isMetered()` relies on `navigator.connection`, which Tauri webviews lack.
- Android: min SDK 26, target 36; `REQUEST_INSTALL_PACKAGES` is declared for all builds; the only foreground service type is `mediaPlayback`.
- iOS entitlements that a free Apple account cannot sign: Sign in with Apple, associated domains and iCloud (CarPlay NV). The code paths read degrade instead of crashing (NV at launch). The team ID, bundle IDs and App Group name are literals. No IPA script and no iOS CI job exist. `iap_is_available` always returns true.
- Linux builds use a CEF runtime from `readest/*` forks of Tauri (`scripts/tauri.mjs`, `Cargo.cef.lock`).

### 2.6 Features Readest already has
- Present and ungated: custom fonts and CSS, publisher-style overrides, vertical writing, highlights and export, footnote popups, auto-scroll, status line, page-turn animations, app lock, Discord presence (desktop), reading statistics, Moon+ Reader highlight import, custom keyboard shortcuts, series grouping, nested groups, home-screen widgets.
- Gaps: scheduled backup, blue-light or warmth filter, remappable tap zones and gestures, per-book theme, translation glossary, user-defined TXT chapter rules, incognito reading, a find-duplicates screen, pinned per-book shortcuts.
- Premium gates are single constants in `src/utils/access.ts`: own-cloud sync (`:81`), custom translator (`:231`), custom TTS (`:241`), offline Read Aloud (`:103`), Audiobookshelf offline (`:122`), Anki (`:134`), nearby pairing (`:164`). `isSelfHosted()` (`:200`) unlocks all of them at once.

### 2.7 LNReader plugins (measured)
- All 389 published plugins were scanned statically (lnreader-plugins branch `plugins/v3.0.0`, 2026-12-22). 383 (98.5%) need nothing beyond: an async fetch broker returning a near-complete `Response`, cheerio, htmlparser2, dayjs, a synchronous key-value store, and the small `@libs/*` helpers. No plugin needs a Node built-in. This is API compatibility only; no plugin was run and no site contacted, so the share that works against live sites is NV and lower. 171 plugins (44%) contain Cloudflare or captcha handling text.
- The six that need more: `fetchViaWebview` (3), AES-GCM (2), `eval` (1), WebView localStorage for login (1).
- Contract: `popularNovels`, `parseNovel`, `parsePage` (paged chapter lists, 26 plugins), `parseChapter` (returns HTML), `searchNovels`, `resolveUrl`, filters, `pluginSettings`. 153 plugins (39%) are generated from 13 multi-site templates (madara 72, lightnovelwp 35).
- Host requirements that are easy to miss: storage is synchronous (119 plugins read it at construction), so the worker needs a preloaded snapshot; `fetchApi` must expose `url` and `set-cookie`; Referer, Origin, Cookie and User-Agent must be sent natively; FormData and binary bodies must be serialised across the worker boundary; 105 plugins use `setTimeout`.
- LNReader loads plugins with `Function(...)` in the app's own context, with no sandbox. The index (`plugins.min.json`) has no hash or signature.
- Hyoukan's QuickJS host offers only synchronous fetch and no cheerio, which is why it can't run these. A worker has neither limit.
- Hyoukan's `CloudflareInterceptor.kt`: detect 403/503 with `cf-mitigated: challenge` or a Cloudflare `Server` header plus challenge markup; reuse a newer `cf_clearance` first; then FlareSolverr if enabled, then a WebView with the request's User-Agent; watch for `cf_clearance` to change; 30 s limit; retry once; 60 s per-host cooldown. `FlareSolverr.kt`: POST `<base>/v1` `{cmd:"request.get", url, cookies, returnOnlyCookies:true, maxTimeout}`; the solver's User-Agent must be adopted, because clearance is tied to it.
- Licences: LNReader MIT, Hyoukan Apache-2.0. The plugin repo keeps a `BLACKLIST.json` of sites removed at owners' request.

### 2.8 Backend coupling and identity
- Two constants carry almost all traffic to Readest: the web and node base URLs at `src/services/constants.ts:1055-1056`. Other automatic calls: four CJK fonts from `storage.readest.com` (`src/styles/fonts.ts:50-65`), Word Lens packs from `cdn.readest.com` (`src/services/wordlens/glossPacks.ts:9`; copies are already in `data/wordlens/`), demo books on web (`useDemoBooks.ts:41`), and the Readest Voice catalogue, which is fetched even when signed out (`src/services/tts/providers/readest.ts:344`).
- Supabase: defaults are base64 values in `.env`. Removing them throws at import (`src/utils/supabase.ts:6-49`); they must be replaced with a dead address. `release.yml:497-507` writes the URL from a secret, and an empty secret falls through to Readest's real project.
- `isSelfHosted()` (`src/utils/access.ts:189`) is false in native builds today, because Tauri builds don't load the runtime config and no env file sets `NEXT_PUBLIC_SELF_HOSTED`. Setting it to `true` at build time unlocks every premium gate and hides Readest AI (NV by a build).
- Sign-in entry points almost all go through `navigateToLogin` (`src/utils/nav.ts:134`). Readest Cloud counts as enabled when no other provider is (`cloudSyncProvider.ts:101`).
- OAuth client IDs for Google Drive, OneDrive and Dropbox are Readest's (`buildGoogleDriveProvider.ts:30,45`, `buildOneDriveProvider.ts:28`, `dropboxOAuthConfig.ts:17`), with env overrides. Their redirect schemes are registered in `tauri.conf.json:242-266`, `AndroidManifest.xml` and both iOS plists.
- Still Readest's: the `readest://` scheme, the `web.readest.com` app link (which cannot verify for `app.novikku`), the Apple team ID `J5W48D69VR` (`project.yml:19`), a provisioning profile, the Discord app ID, and the updater public key (`tauri.conf.json:270`, `constants.ts:1093`).
- `release.yml:169-305` still builds and publishes Readest's companion plugins (KOReader, Calibre, CrossPoint), which hard-code Readest hosts.
- `brand-audit.mjs` skips `(web|node|storage|assets|api|send|tts).readest.com` and other service addresses on purpose, and `auth-cf.readest.com` matches no rule, so it cannot be the server-contact check.
- Version 0.12.26 lives in `package.json:3` (the source), `Readest_iOS/Info.plist:220,258`, `release-notes.json:3` and `data/metainfo/appdata.xml:71`. `release-notes.json` is fetched at run time from our `main` (`constants.ts:1084`).
- Server code is in the app: `src/app/api/**`, `src/pages/api/**`, `Dockerfile`, `docker/compose.yaml` (Supabase Postgres, GoTrue, PostgREST, MinIO). A self-hoster needs sync, storage, user, auth and the proxies. `src/middleware.ts:4` allows only Readest's web origin, Tauri and localhost.
- Fork overlays: Tauri merges `--config` files but replaces arrays whole, and the overlay must be passed in every build command. `scripts/tauri.mjs` is the one shared wrapper.
- The upstream files the fork changed beyond name swaps (marker candidates) are about 40: `.env`, `tauri.conf.json`, `capabilities/default.json`, `nightly.yml`, `release.yml`, `flake.nix`, five telemetry files, eight link and scheme files, eight UI files, and a few Rust, Kotlin and plist files.

### 2.9 Updater, builds and CI
- Checks run on library and reader mount, at most once per 24 h, and by hand from About (`src/helpers/updater.ts:147-179`, `AboutWindow.tsx:82-107`). The timestamp is saved before the request, so a failed automatic check waits 24 h. Automatic "no update" and failures are silent.
- Desktop uses the Tauri updater plugin (2.11.0; 2.10.1 on Linux CEF). The check and the updater window each resolve the manifest separately (`UpdaterWindow.tsx:131`). The endpoint supports `{{current_version}}`, `{{target}}`, `{{arch}}`; HTTP 204 means no update; the default test is "manifest version > installed", so a server-chosen next version needs no comparator. `rawJson` passes extra manifest fields to JS.
- Android, Windows portable and AppImage use custom flows in `UpdaterWindow.tsx:137-302` that fetch one fixed `latest.json` and compare with `semver.gt`. None verifies the update signature on stable. Android hands the APK to the system installer (`NativeBridgePlugin.kt:886`); the APK signing certificate is the only protection.
- The stable AppImage download looks broken: asset URLs under `api.github.com` are fetched without `Accept: application/octet-stream` (`UpdaterWindow.tsx:281`). NV in the app.
- The public key is Readest's, in `tauri.conf.json:270` and `constants.ts:1093`. The nightly toggle is not hidden: it shows whenever `hasUpdater` is true (`ControlPanel.tsx:1015-1030`).
- `latest.json` is written in three steps by `release.yml` (tauri-action, Windows portable at `:688-730`, Android at `:734-782`), and the release is public about 40 minutes before the manifest is complete. Those steps download from `releases/latest`, so rebuilding an older release would merge the wrong manifest.
- The changelog shown is every `release-notes.json` entry newer than the installed version, fetched from `main` (`UpdaterWindow.tsx:426-429`); it would list versions beyond the one offered.
- Android `versionCode` = major×1,000,000 + minor×1,000 + patch, so 0.1.0 is 1000 and today's 0.12.26 builds are 12026. Android refuses 0.1.0 over any installed 0.12.26 build of `app.novikku`; test builds must be uninstalled. No public release exists yet, so no user is affected.
- Tags: `origin` has none. Upstream's tags start at v0.7.9, so v0.1.0 to v0.6.x are free. `release.yml:35-42` takes the tag from the latest GitHub release and the version from `package.json`, and nothing checks that they match.
- The fork has no Actions secrets, variables, environments or releases. A push to `main` costs about 125 job-minutes across `codeql`, `docker-image`, `nix-build`, `pull-request` and `scorecard`. `docker-image` publishes `ghcr.io/novikku/novikku` on every push. `pr-gate` fails at start-up on all recent runs (cause NV). `nix-update-inputs` creates the stray branch. `vercel-merge` is disabled by hand.
- Android flavors (`src-tauri/plugins/tauri-plugin-native-bridge/android/build.gradle.kts:35-76`): `foss` + `genericPen` are the defaults and what CI builds. `foss` still links `sentry-android` and declares the Play billing permission and `REQUEST_INSTALL_PACKAGES` in the shared manifest.
- iOS is not built in CI at all; releases are local scripts. The macOS overlay embeds a provisioning profile for Readest's bundle ID.
- Build inputs that are not built from source: a committed `simplecc_wasm_bg.wasm`, pdf.js WASM from npm, and the prebuilt CEF binary on Linux. Six build submodules point at `readest/*` repositories.

### 2.10 Platform limits (research, checked 2026-12-24)
- Android: WorkManager periodic work has a 15-minute minimum and supports unmetered, charging and battery-not-low constraints. Standby buckets cap job runtime (10 min per 24 h in the rare bucket). User-initiated data transfer jobs (API 34+) fit "download these chapters" and must start while the app is visible. A force-stopped app runs nothing. A bare `WebView` can be created from a plain `Context` in Kotlin, but Tauri's own webview needs an Activity.
- iOS: `BGAppRefreshTask` is short and opportunistic; plan for about once a day at best. `BGProcessingTask` runs only while idle. `BGContinuedProcessingTask` (iOS 26+) must start from a user action in the foreground. Background `URLSession` downloads survive suspension. Nothing runs after a force-quit. Treat JavaScript in these tasks as unavailable.
- Desktop: jobs run while the app is open, with catch-up on launch. Tray plus autostart is an opt-in extra.
- No mature Tauri background plugin exists; the two community crates are references only. Job logic that must run while the app is closed has to be Rust or native, not webview JS.
- Android self-update with no dialog is possible on API 31+ after the first approved install, when the app updates itself with `USER_ACTION_NOT_REQUIRED`, declares `UPDATE_PACKAGES_WITHOUT_USER_ACTION`, and the APK targets a recent enough SDK (API 35 for Android 17). The fallback dialog must always be handled.
- Android developer verification: enforced since 2026-09-30 in four countries for seven stores only; all apps on certified devices are covered in 2027. Registering the package name and signing key costs $25 with identity verification (a free limited account covers 50 devices). Whether to register is the Maintainer's choice (§0 item 10).
- Tauri updater plugin 2.14 adds Rust-side `restore_update` and `verify`, which allow download in the background and install at next launch. Windows installs in passive mode without interaction; Linux deb/rpm prompt for a password.
- Cloudflare: Mihon now detects a challenge by `cf-mitigated: challenge` plus the Cloudflare `Server` header, loads the page in an unattached `WebView` with the request's User-Agent, waits up to 30 s for a new `cf_clearance`, and aborts when the challenge turns interactive. Cloudflare ties clearance to "the specific visitor and device"; whether a Rust HTTP client's TLS fingerprint passes with a webview's cookie is NV.
- Tauri can read HttpOnly cookies (`cookies_for_url`, 2.4.0+); on Android only the per-URL call works. A hidden second webview is possible on desktop, uncertain on iOS, and not possible through Tauri on Android, where a Kotlin view is needed (as `clip_url` already does).
- FlareSolverr is MIT and active (v3.5.2). It runs a full Chrome, so it is only ever a user-supplied address.
- On-device AI: Android's Gemini Nano and ML Kit are proprietary and need Google services, so they cannot be in the FOSS build. Realistic options: Apple's Translation framework on iOS and macOS (system API); Bergamot (Firefox) models, 17–60 MB per direction, gist quality, MPL-2.0; a translation-tuned small model through llama.cpp (Hy-MT3 1.8B, about 1.35 GB and 2 GB RAM, Apache-2.0) on phones with 8 GB+; a user-run Ollama or other OpenAI-compatible address on desktop.

### 2.11 Legado sources (measured)
- Sample: 14,119 entries from six public collections, 6,299 unique, 5,824 usable (search, list, contents and text rules all present). Static analysis only; no site was contacted.
- With no JavaScript engine, 39% of usable sources can run search → info → contents → text. That rises to 50% if a decorative field that needs JS (intro, cover, word count) is skipped instead of failing the source. For sources updated since 2025 the figures are 31% and 39%.
- 46–48% need JS on the core path; 4% need a webview without JS. Of the core-JS sources, 37% use no host API at all, and 29% make network calls from JS.
- In URLs, `{{key}}` and `{{page}}` are evaluated as JS upstream. A rules-only tier must treat them, page arithmetic, `baseUrl`, `result` and `java.get("k")` as built-ins.
- Rule modes in use: default JSoup-style steps 95%, `##` regex replace 82%, `&&` 34%, `||` 23%, JSONPath 18%+, XPath 9%, `@put`/`@get` 8%. POST search 32%; GB-family charset 15%; login URL 13%.
- JS sources lean on Java interop: `org.jsoup` 559, `eval` 320, Java packages 157, `java.ajax` 1,036. Upstream guards Rhino with a class denylist; we expose only an explicit host API, so some JS sources will not run.
- Upstream status: `gedoor/legado` is now a notice saying the project involved infringement and its content was deleted (one parentless commit, 2026-05-27), linking a Yuewen announcement. `LegadoTeam/legado` (GPL-3.0, created 2025-10-31) is active. One large source collection (`shidahuilang/shuyuan`) is blocked by GitHub for terms-of-service reasons since 2026-03-10.
- Licence: GPL-3.0 code may be combined into an AGPL-3.0 app but stays GPL-3.0. Re-implementing the schema and syntax from our own spec and tests avoids that; `ruleHelp.md` must not be pasted. The public collections aggregate other authors' work and must not be bundled.
- Tooling to mirror: the debugger's entry points (keyword, `name::url`, URL, `++url`, `--url`) and per-stage logs; bulk checking that files failures into groups; `ReplaceRule` and `TxtTocRule` schemas.

### 2.12 Built-in sources (research, checked 2026-12-24)
- Clear enough to ship: Project Gutenberg (OPDS), Wikisource through the MediaWiki API (vi, zh, fr, en), Aozora Bunko (official CSV index and files), Wolne Lektury (OPDS and API, Polish). One Wikisource adapter covers four languages, which gives a set of seven.
- Of the five catalogues suggested today (`CatalogManager.tsx:62-98`), only Project Gutenberg meets the bar for a new built-in source. The Maintainer keeps all five as user-added suggestions (§4 D13). Standard Ebooks' full OPDS feed is for patrons (401). ManyBooks answered with a bot check. Unglue.it limits its service to non-commercial use. Fireside Folio is a third-party aggregator with mixed rights.
- Fix now: Project Gutenberg and Wikimedia both require a contact address in the User-Agent. Ours is `Novikku/1.0 (OPDS Browser)` (`src/services/constants.ts:1101`).
- Project Gutenberg: the website blocks automated use; OPDS is the allowed route; its XML OPDS feed is expected to be retired in 2027, with an OPDS 2 test feed on request. Charging for copies under its name costs a royalty, so its name stays out of any paid-app marketing. Its copyrighted titles are excluded.
- Wikisource: 200 requests a minute when identified, at most 3 at once; attribution and a link per work; chapter subpages suit serial reading. The export tool's `robots.txt` disallows automated use. Vietnamese and Chinese need a curated title list.
- Aozora Bunko: 928 of 19,502 index rows are still in copyright and must be filtered out; keep each file's credit block.
- Rejected, with the terms that say so: Syosetu (API is non-commercial and gives no redistribution right), Kakuyomu, Wattpad, Scribble Hub, Royal Road, Archive of Our Own, Gallica, Chinese Text Project, Projekt Gutenberg-DE. No Creative Commons web-serial collection with a verified feed was found.
- Ask first: Internet Archive, Standard Ebooks, Unglue.it, Feedbooks, Faded Page, SCP Foundation and others.
- Copyright depends on the reader's country, and a translation has its own term. Per work, record: source, URL, work ID, retrieval date, author and translator with death years, publication year, the raw rights statement, a normalised licence, countries where it is confirmed free, and the required credit. Hide works with missing or "in copyright" rights.

### 2.13 Stores, takedown and licence (research, checked 2026-12-24; not legal advice)
- Takedowns hit source and extension repositories far more often than source-free apps. Developers were targeted where they also ran or promoted the sources (Tachiyomi, January 2024; Legado).
- Legado: `gedoor/legado` was emptied on 2026-05-27, not in September. It followed a criminal conviction in Shanghai (two people, about two years each). Reports say the developers spread sources through their own channels and earned from tips, ads and referrals, and that prosecutors rejected technical neutrality (secondary sources; judgment not read).
- Mihon ships a Cloudflare interceptor and no notice was found naming it. Two 2026 DMCA notices listed "Cloudflare bypass" under §1201; GitHub found too little for an anti-circumvention claim. Cloudflare itself removed a repository for copying its JavaScript. The law is unsettled (Google v. SerpApi).
- F-Droid: builds from source; flags every `.wasm`; forbids proprietary analytics; expects the updater and `REQUEST_INSTALL_PACKAGES` to be removed; requires opt-in consent before downloading executable add-ons; expects a fork to be more than a rebrand, with about six months of public development. The current Anti-Features list has no NSFW or UpstreamNonFree; NonFreeNet is the likely label for proprietary cloud services. Readest's own inclusion request (MR 35514) was closed in July 2026 over Play components, telemetry and online fonts. Tauri apps are on F-Droid (Karasu is the template recipe). Reproducible builds must be chosen before first inclusion.
- IzzyOnDroid: "strongly opposed" to apps created fully or in part with generative AI, and has a limit of about 30 MB; Readest's APKs are 47–58 MB. Both are likely blockers.
- Flathub: AI-generated code must be disclosed; the manifest and the submission must not be AI-written; forks with minimal changes are refused; apps that bypass security mechanisms can be refused.
- Apple: 2.5.2 (no downloaded code that changes features), 5.2.2 (third-party services need permission) and 2.5.19 (no hidden or dormant features; account termination risk) all exist. 2.5.19 supports "absent from the build, not hidden". TestFlight external builds are reviewed against the same guidelines. Apps with source plugins or JSON source rules are on the App Store today (Suwatte, Paperback, a Legado-style reader), which shows tolerance, not permission.
- AGPL on the App Store: the known conflict stands. Readest has no CLA and no App Store exception in its licence, so a fork would need written permission from Readest and plausibly from its outside contributors. The same conflict plausibly reaches TestFlight.
- IPA with a free Apple account: 7-day expiry, 3 apps per device, 10 App IDs, each extension uses an App ID; app groups are allowed; associated domains, iCloud, push, in-app purchase and Sign in with Apple are not. Sideload tools usually rewrite the bundle ID, so data does not carry over to a TestFlight install.
- Google Play bans self-updating and apps that help circumvent security protections; a Play build would need the updater, native plugins and the solver compiled out.

## 5. Feature matrix

Work: S, M, L. "Device" means on the device or with the user's own accounts.

| Feature | Origin | In Readest | Work | Platforms | Phase | Runs on |
|---|---|---|---|---|---|---|
| Own-cloud sync, own AI/DeepL key, own speech, offline Read Aloud, Audiobookshelf offline, Anki, pairing, no device limit | Readest paid | `src/utils/access.ts:74-241` | S (one build variable) | all | 0 | device |
| Source contract and registry | new | – | M | all | 2 | device |
| Built-in sources (4 adapters) | new | OPDS client `src/services/opds/` | M | all | 2 | device |
| LNReader plugin host, install by address, consent | LNReader | – | L | Android, desktop | 2 | device |
| Fetch broker and `nvk_fetch` | new | `src-tauri/src/browser_fetch.rs` | L | all native | 2 | device |
| Lazy chapters, novel as a book | new | `src/utils/htmlBook.ts`, `rss/` | L | all | 2 | device |
| Continuous scroll across chapters | Readest | `F/paginator.js:2587` | S | all | 2 | device |
| Stable positions across list changes | new | CFIs in `config.json` | L | all | 2 | device |
| Web-novel text clean-up | new | `src/services/novel/`, transformers | M | all | 2 | device |
| Download queue: pause, resume, retry | Mihon | `transferManager.ts` (one job per novel) | M | all | 2 | device |
| Auto-download, delete after reading | Mihon | – | S | all | 4 | device |
| Chapter checks while open | Mihon | `useOPDSSubscriptions.ts` pattern | M | all | 2 | device |
| Scheduled checks with Wi-Fi, charging, battery conditions | Mihon | – | L | Android, iOS | 5 | device |
| Cloudflare by hand | Mihon | in-app browser | M | all native | 2 | device |
| Automatic solver, FlareSolverr | Mihon, Hyoukan | `clip_url.rs` | L | per flag | 3 | device, user's server |
| Source failure reports | new | – | S | all | 2 | device |
| Rules-only sources | Legado | – | L | all, iOS per flag | 3 | device |
| Source editor, debugger, bulk check, groups | Legado | – | L | Android, desktop, iOS `full` | 3 | device |
| Import and share by file, link, QR | Legado | – | M | not iOS | 3 | device |
| JS sources | Legado | – | L | Android, desktop | 4 | device |
| Switch source for a book or chapter | Legado | – | M | all | 4 | device |
| Replace rules with "which rules applied" | Legado | `ProofreadRules.tsx` | M | all | 4 | device |
| TXT contents rules | Legado | `src/utils/txt.ts:746` | M | all | 4 | device |
| Sync of novels, chapters, sources | new | `sync/file/`, `sync/bookData/` | L | all | 3 | user's cloud |
| Nested categories with settings and interval | Mihon | groups by name only | L | all | 4 | device |
| Updates feed, multi-source feed, saved searches | Mihon, Hyoukan | – | M | all | 4 | device |
| Duplicates, merge sources, migrate | Mihon | merge on import only | M | all | 4 | device |
| Series folders | Readest | present | – | all | – | device |
| Incognito reading | Mihon | absent | S | all | 4 | device |
| Scheduled backups | Mihon | manual only, `backupService.ts` | M | all | 4 | device |
| Custom gestures and keys | Moon+ idea | `settings.ts:543`, `usePagination.ts` | L | all | 4 | device |
| Theme per novel and category | Moon+ idea | `themeStore.ts`; unused `BookStyle.theme` | M | all | 4 | device |
| Character name list | Moon+ idea | `ProofreadRule` | M | all | 4 | device |
| Blue-light filter | Moon+ idea | absent | S | all | 4 | device |
| Home-screen shortcut to a novel | Moon+ idea | widgets only | S | Android | later | device |
| One-version-at-a-time updater | new | `helpers/updater.ts` | L | Android, desktop | 0 | device |
| Silent app update, background download | new | – | M | Android, desktop | 5 | device |
| Trackers, reread counts | Mihon | Hardcover, NeoDB clients | L | all | later | third-party |
| AI chapter translation, glossary, cache | Hyoukan | translators, no glossary | L | all | later | own key, device, hosted |
| On-device translation | new | Apple Intelligence translator exists | L | per platform | later | device |
| Custom speech and dictionary services | Legado | custom TTS exists | M | all | later | device |
| Paragraph comments, custom menus | Legado | – | L | all | later | device |
| EPUB/TXT export of a novel | Legado | – | M | all | later | device |
| Browser-based source editing, MCP server for sources | Legado, new | – | L | desktop | later | device |
| Webhooks, achievements, LNReader library import | Hyoukan | – | M | all | later | device |
| Self-hosted server | Readest | `src/app/api`, `docker/` | L | – | 6 | user's server |
| Premium voices, hosted AI and translation | new | provider lists | L | all | 7 | Novikku server |

Already in Readest with no gap: custom fonts and CSS, publisher-style overrides, vertical writing, highlights, footnote popups, auto-scroll, status line, page-turn animation, app lock, Discord presence, reading stats, Moon+ highlight import (§2.6).

## 6. Phases

Every phase ends with the Maintainer's approval. Verification on devices uses this Mac (simulator and emulator, once set up), the second Mac through `handoff-verify`, and the Maintainer's own phone for the final check.

### Phase 0: Foundation (release 0.1.0)

**Goal.** A Novikku build that is Readest with our identity, our updater and no contact with Readest's servers, on Android, iOS and one desktop platform.

**Tasks.**
- P0-00 (Maintainer): free disk space on this Mac; approve installing Rust, the Android SDK and NDK, and Xcode tools. Create and back up the updater and Android signing keys. Add the Actions secrets. Decide the workflow table (D11). Choose a contact address for the User-Agent and takedowns.
- P0-01 Switch-off set (§9 task 1).
- P0-02 Markers and marker lint (§9 task 2).
- P0-03 Version 0.1.0, upstream record, About (§9 task 3).
- P0-04 Updater (§9 task 4).
- P0-05 Build flags, absence check, CI builds (§9 task 5).
- P0-06 Extend `merge-upstream`: marker check, version kept and upstream record updated, Readest-host check, `novikku.json` strings, new workflows held (3.10). Fetch upstream tags into `refs/upstream-tags/*`.
- P0-07 Identity: remove the `readest://` scheme registration and the `web.readest.com` app link; hide Google Drive, OneDrive and Dropbox sync until the Maintainer's own OAuth client IDs are set through the existing env overrides, then register their redirect schemes (WebDAV, S3 and iCloud stay available); make the Apple team ID, bundle IDs and App Group build settings; hide purchase and Apple sign-in; stop publishing the companion plugins.
- P0-08 `_nvk()` and `novikku.json` with their own extraction config.
- P0-09 Workflows as decided; unsigned IPA job; store-variant Android build.
- P0-10 Add a contact address to the OPDS User-Agent (`src/services/constants.ts:1101`), which Project Gutenberg's terms require of OPDS apps. The suggested catalogue list is not changed (D13).
- Depends on the Maintainer: keys, secrets, D11, D12.

**Acceptance.**
- A scripted session in the web build makes no request to any `readest.com` host, and a scan of the built app finds none outside an allow-list of credits.
- The marker lint passes; `pnpm test` and `pnpm lint` pass; the brand test passes.
- Test releases prove 0.1.0 → 0.1.1 → 0.1.2 one step per check, skipping a withdrawn release, and jumping to an urgent one, on an Android phone and one desktop.
- CI builds the GitHub APK, the store-variant APK (no updater, no Sentry or PostHog key in the binary), an unsigned IPA and one desktop bundle.

**Device check.** Install 0.1.0 on the Maintainer's Android phone and one desktop; open a local EPUB; sync through WebDAV; run the three update scenarios. Run the IPA in the simulator, and on a device if the Maintainer signs it.

**Exit.** The Maintainer approves 0.1.0 for release.

### Phase 1: Spikes

**Goal.** Settle D1–D5 with throwaway code on branches that are not merged. Each spike ends in a decision record.

| Spike | Proves | Pass |
|---|---|---|
| S1 Plugin host | 3 real LNReader plugins (one madara, one lightnovelwp, one standalone) run in QuickJS-WASM: list, search, novel, chapter | All 3 work; chapter parse under about 2 s on a mid-range Android phone; escape attempts (network, storage, files, IPC, dynamic import) fail |
| S2 Rules | 3 rules-only Legado sources run search → info → contents → text | All 3 work with no JS engine in the bundle |
| S3 Scale | A 2,000-chapter novel with the lazy book and carrier file | Opens in under about 2 s; memory stays bounded while scrolling 50 chapters; contents list scrolls smoothly |
| S4 Positions | Insert, remove, reorder and re-key chapters; two devices through WebDAV | Progress and notes land on the right text every time |
| S5 Absence | An iOS build with the plugin runtime and solver off | Marker strings absent from `out/` and from the unpacked app |
| S6 Fetch | Webview session plus native fetch against a Cloudflare-protected test page we control | Native fetch passes, or webview fetch is confirmed as the fallback |
| S7 Carrier sync | A followed novel reaches a second device through file sync | Row, cover, progress and chapter list arrive; older clients are not confused |

**Exit.** Decisions confirmed or reversed in writing; the Phase 2 backlog is adjusted; the Maintainer approves.

### Phase 2: Read online novels (release 0.2.0)

**Goal.** The MVP in §1.

**Tasks.** Source contract and registry; fetch broker and `nvk_fetch`; four built-in adapters with rights display; plugin host with install by address, consent screen and stored hash; browse and search; novel page and follow; carrier file and chapter store; lazy book and reader hooks; position translation; clean-up; download queue; chapter checks while open; Cloudflare by hand; failure reports; `metadata.novel`-aware "finished" rule.

**Depends on.** Phases 0 and 1.

**Acceptance.** Follow a novel from a built-in source and from a plugin; read 20 chapters with continuous scroll; download 200 chapters, pause, kill the app, resume; a new chapter appears after a check; notes survive an inserted chapter; a blocked source shows a report with a "solve in browser" action; iOS IPA shows built-in sources and contains no plugin runtime.

**Device check.** The whole acceptance list on a mid-range Android phone and one desktop; built-in sources on the iOS simulator.

**Exit.** The Maintainer approves 0.2.0.

### Phase 3: Rules, solver, sync (release 0.3.0)

**Goal.** User-defined rules-only sources on every platform the flag allows; automatic Cloudflare handling; a library that syncs.

**Tasks.** Rules interpreter and source labels; editor with sections for basics, search, discover, book info, contents and text; step debugger; bulk check; groups; import and sharing by file, link and QR (not iOS); automatic solver and FlareSolverr with address setting and test button; sync of sources, chapter lists, read state and packed chapter text through the user's cloud; scheduler takes over sync.

**Also.** If the Maintainer has enrolled with Apple: send one external TestFlight build with user sources at `full` to a few testers, before any App Store-only work, and record the review result.

**Acceptance.** Three rules-only sources written in the editor work on Android, desktop and iOS; a JS source stored on Android arrives on iOS untouched and unrunnable, and its novel opens with synced chapters; the solver passes the test page and falls back in order; no cookie or token appears in synced files.

**Exit.** The Maintainer approves 0.3.0.

### Phase 4: Library and reading comfort (release 0.4.0)

**Goal.** Daily-use quality.

**Tasks.** Nested categories with reader settings and update interval; updates feed, multi-source feed, saved searches; duplicates, merge, migrate, switch source; incognito; scheduled backups; auto-download and delete after reading; custom gestures and keys; per-novel theme; character name list shared with a future glossary; blue-light filter; JS sources; replace rules and TXT contents rules.

**Exit.** The Maintainer approves 0.4.0. Prepare the F-Droid recipe (reproducible build, WASM built from source, Sentry and updater removed in the recipe) and submit (D14). The Maintainer writes and submits the Flathub manifest if wanted.

### Phase 5: Background and updates

**Goal.** Work continues when the app is not open, within platform limits (D6).

**Tasks.** Android WorkManager runner with conditions and progress notifications; iOS background refresh for built-in and rules sources; silent Android self-update; desktop background download with install at next launch; source updates with approval and rollback.

**Exit.** The table in D6 is true on real devices; the Maintainer approves.

### Phase 6: Self-hosted server, then Phase 7: Novikku server

**Phase 6.** Run Readest's open server code as "self-hosted" mode: server address setting, feature discovery, sign-in shown only when a server is set, CORS for our origins, source offered to users (AGPL section 13). Free, no contact with Novikku.

**Phase 7.** Novikku server and Novikku Services. Proposal per feature, to be costed then:

| Feature | Free or paid | Why | Data held |
|---|---|---|---|
| Sync and storage (Readest's code, hosted) | paid | storage and bandwidth cost | account, library metadata; book files only if the user turns it on (default: none) |
| Premium Read Aloud voices | paid | per-character speech cost | text in transit, not stored |
| Hosted AI and translation | paid | per-token cost | text in transit, not stored |
| Feature discovery, accounts | free | needed to use anything | email, entitlements |

Duties to plan then: a privacy policy and data deletion; a takedown process although no novel files are stored by default; app-store payment rules for anything sold inside a store build; AGPL source offers for modified upstream code. For the lawyer: the open and closed split (A2 question 4), payment terms, and operating in the Maintainer's country.

### App Store phase (floating)

**Recommendation.** Place it after Phase 6 and before Phase 7. The one-time purchase then unlocks on-device extras and is checked on the device through Apple, with no dependency on our server; hosted services arrive later as separate purchases.

**Must be ready first.**
- The lawyer's answer on AGPL (A2 question 5) and, if needed, written permission from Readest. Ask in Phase 1, because a "no" removes this phase.
- Apple Developer enrolment and the result of the early external TestFlight test.
- The free and paid split (A2 question 7), including own-cloud sync.
- iOS flags at the App Store column of §3.8, with the absence check passing.
- Review notes that describe exactly what ships.

### Later phases

Trackers; AI chapter translation with glossary and on-device options; export; custom speech and dictionary services; paragraph comments; browser-based source editing and an MCP server for source development; webhooks; achievements; LNReader library import; the Android home-screen shortcut.

**TestFlight opens** to the public after Phase 3 at the earliest, once the Maintainer has enrolled. The IPA stays available.

## 7. Agent team

Definitions go in `apps/readest-app/.claude/agents/` (files that exist only in the fork).

| Role | Model, effort | Tools | Worktree |
|---|---|---|---|
| Orchestrator, architect, product owner (this session) | Fable, high | all; writes plans, specs, decision records, briefs | main checkout, docs only |
| `nvk-scout` | Haiku, low | read-only search | none |
| `nvk-researcher` (licences, platform docs) | Sonnet, medium | web, read-only | none |
| `nvk-implementer` | Sonnet, medium; Opus, high for the sandbox, reader hooks, native code and the updater | edit, test | own worktree from `pnpm worktree:new` |
| `nvk-reviewer` | Opus, high | read-only plus tests | the implementer's branch, read-only |
| `nvk-security` (sandbox, broker, updater, flags) | Opus, high | read-only plus tests | same |
| `nvk-merger` (upstream merges) | Opus, medium | edit, test, `merge-upstream` skill | merge branch worktree |
| `nvk-verifier` (builds, simulator, emulator) | Sonnet, medium | build, run, screenshots; `handoff-verify` to the second Mac | the branch under test |

Rules:
- The agent that wrote the code never approves it. Review and verification are separate sessions.
- Fable is used for orchestration, the designs in §4 and reviews of security-critical specs only.
- CI is used when no emulator is needed or nothing waits on the result; local builds otherwise.
- Agents never push to, comment on, or open issues or PRs on `readest/readest`, and never run upstream's skills unless the Maintainer names one.
- Agents never ask for, read or print a private key.

**Task brief template.**

```markdown
# <ID> <title>  (size S/M/L)
Goal: one sentence on what is true when this is done.
Why: the decision or finding it serves (link to docs/novikku).
Read first: files and docs, with paths.
Do: the steps that are fixed. Everything else is your call.
Do not: files and behaviour out of scope; upstream files you may not edit.
Rules: NVK markers (3.6), strings through _nvk() (3.7), test first, no new dependency without approval.
Acceptance: checks that must pass, with commands.
Report: use the report template.
```

**Report template.**

```markdown
# <ID> report
Result: done / partly done / blocked, in one sentence.
Changed: files, and which are upstream files with NVK blocks.
Tests: the test that fails without the change and what it printed; commands run and results.
Checked in the app: platform, build, what was seen. Or: not run, and why.
Not done or not verified: plainly.
Decisions needed: anything for the orchestrator or the Maintainer.
```

## 8. Risks, gaps, decisions

### Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| 1 | AGPL blocks the App Store and perhaps TestFlight | high | high | Lawyer and Readest's permission in Phase 1; IPA remains |
| 2 | Apple rejects user sources | medium | high | Absence by build; `off` for the first App Store release; early external TestFlight test |
| 3 | Sandbox escape or data theft by a plugin | low | very high | Interpreter with no ambient access; broker allow-list; security review; red-team tests in CI |
| 4 | Positions drift when chapter lists change | medium | high | D2, spike S4, matching by key then number and title |
| 5 | Sites reject the native client after a solved check | medium | medium | Webview fetch fallback (S6) |
| 6 | Rights-holder action against the project | low to medium | very high | D10 |
| 7 | Solver named in a claim or refused by a store | low to medium | high | Flagged, removable module; off in store builds that forbid it |
| 8 | Upstream merges conflict with our hooks | medium | medium | Few marked hooks; marker lint; merges at each Readest release |
| 9 | Upstream refactors the reader or sync under us | medium | medium | Hooks only at `readerStore` open and config load/save; tests that pin them |
| 10 | F-Droid delay; Flathub refusal | high | medium | GitHub and Obtainium first; reproducible build; Maintainer-written manifest. IzzyOnDroid is skipped (D14) |
| 11 | A broken release blocks everyone behind it | medium | high | Withdrawn and urgent marks, proven before 0.1.0 |
| 12 | Android developer verification cuts sideloading | high by 2027 | medium | The Maintainer's choice: register the package and key, or document the advanced flow |
| 13 | Interpreter too slow on low-end phones | medium | medium | S1 measures; fallback in D3 |
| 14 | Linux build depends on Readest's Tauri forks and a prebuilt browser engine | medium | low | Desktop target for Phase 0 is macOS; Linux follows upstream |

### Open gaps (not verified)

- Whether the carrier file avoids every fileless special case (S7).
- How many places positions cross between memory and storage (S4).
- Interpreter speed with cheerio on a mid-range phone (S1).
- Whether native fetch passes after a solved check (S6); cookie behaviour on Linux CEF.
- Whether the bundlers drop a stubbed worker chunk, and what the unpacked app contains (S5).
- XPath over the worker's parsed HTML: which library, or a subset translator (S2).
- Live-site success rates for plugins and rules sources; only static compatibility was measured.
- The cause of the `pr-gate` start-up failure; the stable AppImage update path.
- Whether the IPA launches under free signing with extensions removed.
- Project Gutenberg's coverage in Vietnamese, Chinese and Japanese, and its OPDS 2 feed.
- Cost figures for the server phase.

### Waiting on the Maintainer

- A2 questions 1 (D11), 2 (D13), 6 (D12) and 9 (D14) are decided; see [decisions.md](decisions.md).
- A2 questions 3, 7, 8: later phases. A2 questions 4 and 5: lawyer; ask question 5 in Phase 1.
- Keys, secrets, Apple enrolment, OAuth clients (Google Drive, OneDrive, Dropbox), a tag rule on `origin` for `v*` tags, and a privacy note before the public release. The contact address is decided (the repository address).
- Android developer verification: register the package name and signing key with Google, or accept that users on certified devices will need the advanced flow or adb once enforcement reaches sideloaded apps. No deadline inside this plan depends on it.
- Whether to email Project Gutenberg (OPDS 2 access) and Standard Ebooks.
- Whether to ask Readest for an App Store permission. Agents will not contact Readest.
- Desktop platform for Phase 0: macOS is assumed.
