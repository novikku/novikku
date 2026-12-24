# Novikku backlog

Paths are relative to `apps/readest-app/` unless they start with `/`. `F/` is `packages/foliate-js/` (a git submodule of `readest/foliate-js`). Section numbers such as "3.6" without "§" refer to [prompt.md](prompt.md) Part B, the planning prompt. "§" refers to this plan, which is split over four files: §0–§2 and §5–§8 are in [plan.md](plan.md), §3 in [architecture.md](architecture.md), §4 (D1–D14) in [decisions.md](decisions.md) and §9 in [backlog.md](backlog.md). "NV" marks what nobody verified.

Sizes are S, M or L. Status is one of: todo, doing, review, done, blocked. A task is done only when a reviewer other than its author has accepted it ([plan.md](plan.md) §7) and its acceptance checks have been run and recorded.

## Now

| ID | Task | Size | Owner | Status |
|---|---|---|---|---|
| DOC-01 | Save the plan and records to `/docs/novikku/`, add `/AGENTS.md`, `/CLAUDE.md` and the `nvk-*` subagent definitions | S | orchestrator | done (123d8ab00, on `main` 2026-12-24) |

The Maintainer started Phase 0 on 2026-12-24 with the tasks that need nothing from them: P0-01, P0-08, then P0-03.

## Phase 0: Foundation (release 0.1.0)

Goal, acceptance and exit are in [plan.md](plan.md) §6.

| ID | Task | Size | Owner | Depends on | Status |
|---|---|---|---|---|---|
| P0-00 | Disk space (about 17 GB free on 2026-12-24); ~~Rust~~ (installed 2026-12-24), ~~the Android NDK~~ (28.2.13676358, the version the workflows install, installed 2026-12-24) and ~~`ANDROID_HOME` / `NDK_HOME` for agent shells~~ (set 2026-12-24); Xcode 27.3 and the Android SDK are present; still open: the Playwright browser the e2e lane pins; create and back up the updater and Android signing keys; add Actions secrets; decide D11, D12 (~~D14~~, approved 2026-12-24); choose a contact address | – | Maintainer | – | todo |
| P0-01 | No contact with Readest's servers (brief below) | M | `nvk-implementer` on Opus | – | accepted by `nvk-reviewer` and `nvk-security` at `1b4a901e3` (branch `feat/nvk-no-readest-hosts`, 4 commits); merged into `main` on 2026-12-24 |
| P0-02 | Markers and marker lint (brief below) | M | `nvk-implementer` | D12 | todo |
| P0-03 | Version 0.1.0 and the upstream record (brief below) | S | `nvk-implementer` | P0-08 | accepted by `nvk-reviewer` at `c18e155ce` (branch `feat/nvk-version`, on top of P0-08); checked in the web app; merged into `main` on 2026-12-24 |
| P0-04 | One-version-at-a-time updater (brief below) | L | `nvk-implementer` on Opus, then `nvk-security` | P0-00 (public key), P0-02 (overlay config) | todo |
| P0-05 | Build flags, absence check, CI builds (brief below) | M | `nvk-implementer` | P0-00 (toolchains, secrets) | todo |
| P0-06 | Extend `merge-upstream`: marker check, version kept and upstream record updated, Readest-host check, `novikku.json` strings, new workflows held; fetch upstream tags into `refs/upstream-tags/*` | M | `nvk-implementer` | P0-01, P0-02, P0-03 | todo |
| P0-07 | Identity: remove the `readest://` scheme and the `web.readest.com` app link; hide Google Drive, OneDrive and Dropbox sync until the Maintainer's own OAuth client IDs are set; make the Apple team ID, bundle IDs and App Group build settings; hide purchase and Apple sign-in; stop publishing the companion plugins | M | `nvk-implementer` | P0-02 | todo |
| P0-08 | `_nvk()` and `novikku.json` with their own extraction config (brief below) | S | `nvk-implementer` | – | accepted by `nvk-reviewer` at `ab333a4c3`, plus two test-only commits to `717c1db73` read by the orchestrator (branch `feat/nvk-i18n`); checked in the web app; merged into `main` on 2026-12-24 |
| P0-09 | Workflows as decided; unsigned IPA job; store-variant Android build | M | `nvk-implementer` | D11, P0-05 | todo |
| P0-10 | Add a contact address to the OPDS User-Agent (`src/services/constants.ts:1101`) | S | `nvk-implementer` | P0-00 (address) | todo |
| P0-11 | Hide what still needs Readest's servers and now leads nowhere: Send to Readest, sharing, metadata search, the DeepL default, the `/auth`, `/user`, `/link` and `/send` pages, and texts that ask the user to sign in (list in the P0-01 review). Also make Nearby BookDrop opt-in (the Maintainer's decision, see "Found while doing Phase 0") | M | `nvk-implementer` | P0-01 | todo |

P0-01 and P0-08 touch different files and run at the same time. P0-03 needs `_nvk()` from P0-08, so it starts on top of that branch. These three start before P0-02, so each adds its own markers, and P0-02 covers only the existing rebrand changes.

`pnpm worktree:new` stops at its Android step on a machine without Rust (it runs `tauri android init`). The first three worktrees were made that way, with the script's remaining copy steps finished by hand. The Maintainer installed Rust on 2026-12-24 (1.100.1, with iOS and Android targets); with Rust alone the script still stopped there, because Tauri found the Android SDK but no NDK, and `ANDROID_HOME` and `NDK_HOME` were not set in agent shells. The integration worktree was finished by hand for that reason. Later on 2026-12-24 the NDK was installed and both variables were set for agent shells (the orchestrator checked the NDK version and the variables). A separate session then reported that `pnpm worktree:new` ran to the end with exit 0 on a throwaway branch, which it removed; the orchestrator has not rerun it. New worktrees need no hand-finishing. Not yet run: an Android app build, so the NDK compiling the app is not proven.

Task branches are local until the Maintainer approves pushing or merging them.

**Checked together (2026-12-24).** The branch `nvk/phase0-integration` (`93d5edbf3`), which `main` was then fast-forwarded to with the Maintainer's approval, is P0-01 and P0-03 (with P0-08) merged with no conflict. On it, a debug macOS desktop build compiled, launched signed out, showed version 0.1.0 with "Based on Readest 0.12.26", and made no observed connection to a Readest or Supabase host during start-up, a minute idle, two books, Settings and About (hosts seen: GitHub for the update check, Google Fonts, jsDelivr and cdnjs for CJK fonts). `pnpm fmt:check`, `pnpm clippy:check` and `pnpm test:rust` (233 tests) passed; `pnpm lint` and `pnpm format:check` passed; the unit suite passed except one intermittent Read Aloud test listed below. Limits of the network watch: connections shorter than about 0.3 s could be missed, and DNS lookups were not visible. Not checked on any build: Android, iOS, Windows, Linux, a signed or bundled macOS app.

### Found while doing Phase 0

Add each to the brief of the task named, when that task starts.

| Found in | Finding | Goes to |
|---|---|---|
| P0-03 review | On a 0.1.0 build, the release-notes window lists all of Readest's history: `release-notes.json` holds Readest's 0.12.x notes and `src/components/UpdaterWindow.tsx:426-429` shows every entry newer than the running version. "Already the latest version" no longer appears (`:624`) | P0-04 |
| P0-03 review | iOS and macOS builds without the updater show a "Check Update" button to a hard-coded App Store ID that looks like Readest's listing (`src/components/UpdaterWindow.tsx:627`) | P0-04, P0-07 |
| P0-03 review | "What's new" compares against `lastShownReleaseNotesVersion` (`src/helpers/updater.ts:229`), and `/.github/workflows/release.yml:51` finds no notes for 0.1.0, so the release text is empty | P0-04 |
| P0-03 | `pnpm update-metadata` (`scripts/sync-release-notes.sh`) replaces the release block of `/data/metainfo/appdata.xml`, markers included, with Readest's notes. Don't run it until Novikku has its own notes | P0-04 |
| P0-03 | `merge-upstream` must update `src/novikku/upstream.json` after each merge; its `SKILL.md` doesn't mention it yet. The version test can't catch a correct merge that forgot it | P0-06 |
| P0-03 review | A local `tauri ios build` rewrites `src-tauri/gen/apple/Readest_iOS/Info.plist` and strips the marker comments in the working tree. Don't commit that | P0-05, P0-09 |
| P0-08 | Upstream's own `pnpm i18n:extract` already rewrites all 34 `translation.json` files on an untouched tree (drops some keys, adds untranslated ones). It is upstream's drift, not ours; don't commit its output in a Novikku task | P0-06 (note in the skill) |
| P0-08 | The 34 translations of "Based on Readest {{version}}" were written by an agent; Tibetan, Georgian, Sinhala, Uzbek and Tamil are the least certain | Maintainer, any time |
| P0-01 | The Playwright lane pins a Chromium build that isn't installed on this Mac; installing it is a download that needs the Maintainer's approval | P0-00 |
| P0-01 security review | `/.github/workflows/release.yml` publishes four companions that contact Readest on every release: the KOReader, Calibre and CrossPoint plugins and the browser extension (jobs around lines 169-308, none with an `if:`). **No release may be published before these jobs are off** | P0-07 |
| P0-01 security review | With own-cloud sync unlocked, a restored backup that carries its own WebDAV or S3 address and login with `enabled: true` switches that provider on by itself (`src/services/backupService.ts:331-341`). Ask for confirmation that names the server on restore | P0-11 |
| P0-01 security review | A `web.readest.com` link the app doesn't recognise goes to the article clipper, which loads the page from Readest (`src/hooks/useClipUrlIngress.ts:243`, through the Android link filter). Removing the link filter fixes it; until then refuse that host in the clipper | P0-07 |
| P0-01 security review | `/auth` and `/user` still open by URL on the web build; nothing links to them signed out | P0-11 |
| P0-01 security review | Readest's Stripe publishable keys are still in `.env:13-14` (public by design, but the live one is in the web bundle); `SENTRY_ORG` and `SENTRY_PROJECT` name Readest in the workflows; other secrets are interpolated into `run:` lines in `release.yml`, `nightly.yml` and `try-appimage.yml` | P0-07, P0-09 |
| P0-01 | With Readest Cloud off, the shelf's "Upload Book" button is hidden; files reach the user's own cloud through "Upload Book Files" in the sync settings | P0-11 (decide whether to show it for own-cloud users) |
| P0-01 security review | The host scan can't see `.env*.local` files or Actions secrets, which a release build reads and which win over the tracked env files. The check on the built app must compare the resolved API, Node and Supabase addresses against the dead ones, not search for the text `readest.com` | P0-05 |
| P0-01 security review | Two small gaps in the host scan, neither live today: folders named like build output (`assets` and others) are skipped anywhere under `src-tauri/`, and a base64 address in `.env.tauri` or `.env.web` is not decoded | P0-05 |
| P0-01 security review | The Supabase library refreshes a session stored under its own key when the module loads, before any guard. No Readest-backed build can leave such a key; a build signed in to a self-hosted server at `auth.<domain>` could | Phase 6 |
| P0-01 | On the web build, Notion sync needs a Readest sign-in, so it can't work while sign-in is off. Native builds talk to Notion directly | P0-11 |
| P0-01 reviews | Don't run the unit suite and the browser lane at the same time in one worktree: they share `node_modules/.vite` and the browser lane aborts | Orchestrator |
| Desktop check | About > Check Update shows "Error checking for updates" for about 5 seconds when no release exists (the `latest.json` request answers 404); the automatic check only logs. "No release" must read as up to date | P0-04 |
| Desktop check | A binary launched through a worktree's symlinked `target` fails the updater before any request ("current_exe() that contains a symlink"). Launch it from the main checkout's `target` when testing updates | P0-04 |
| Desktop check | "Send to Readest" is still listed in Settings > Integrations; its Sign in button does nothing (`src/components/settings/IntegrationsPanel.tsx`, around line 1020) | P0-11 |
| Desktop check | Nearby BookDrop (LocalSend) listens on the local network from first launch (TCP 53318, UDP 53317), shown as "Visible as Novikku". It is upstream's default too (`src/services/localsend/devicePrefs.ts`, "Defaults to true"); the fork changed only name strings there. The Maintainer decided on 2026-12-24 to make it opt-in | P0-11, as a D15 switch |
| Desktop check | `src/__tests__/services/tts-controller.test.ts`, "a step still waiting when the session closes loads nothing", failed once in a full run (got `[2, 3]`, expected `[2]`) and passed 3 of 3 alone. Upstream's test and code, untouched by our branches; not yet tried on `main`. Find the cause before calling it load | Its own task |
| All | Several unit-test files time out at 5 s when three suites run at once on this Mac (seen in `library-search-service.test.ts` and others). They pass alone. Run one full suite at a time | Orchestrator |

## Phase 1: Spikes

Throwaway code on branches that are not merged. Pass conditions are in [plan.md](plan.md) §6.

| ID | Spike | Status |
|---|---|---|
| S1 | Plugin host: 3 real LNReader plugins in QuickJS-WASM | todo |
| S2 | Rules: 3 rules-only Legado sources with no JS engine | todo |
| S3 | Scale: a 2,000-chapter novel on a mid-range Android phone | todo |
| S4 | Positions: insert, remove, reorder and re-key chapters; two devices | todo |
| S5 | Absence: an iOS build with the plugin runtime and solver off | todo |
| S6 | Fetch: webview session plus native fetch against our own protected test page | todo |
| S7 | Carrier sync: a followed novel reaches a second device | todo |

Also in Phase 1, for the Maintainer: ask the lawyer about AGPL and the App Store (prompt A2 question 5).

## Later phases

Phases 2 to 7, the App Store phase and the later phases are listed in [plan.md](plan.md) §6. Their tasks are written into this file when the phase before them ends.

## First five task briefs (§9)

Each is written for a subagent with no other context. The brief and report templates are in [plan.md](plan.md) §7. All paths are under `apps/readest-app/` in the repository unless they start with `/`, which means the repository root. Common rules for all five: read `/AGENTS.md`, then `AGENTS.md`, `LESSONS.md` and `.claude/rules/` in `apps/readest-app/` first; write a failing test before the change; wrap every edit inside an upstream file in `NVK` markers (`// NVK -->` … `// NVK <--`; `# NVK -->` … `# NVK <--` in YAML, TOML, shell and `.env`); comment upstream code out instead of deleting it; call the project owner "Maintainer"; run `NODE_OPTIONS=--no-experimental-webstorage pnpm test --run` and `pnpm lint` before reporting; do not push.

**Task 1 (P0-01, M): no contact with Readest's servers.**
- Goal: a Novikku build makes no request to a host run by Readest, and everything still compiles.
- Do: replace the two base64 Supabase defaults in `.env` with a dead address and a dummy key (do not remove them; `src/utils/supabase.ts` throws without them). Point the web and node base URLs in `src/services/constants.ts:1055-1056` at a dead host under `.invalid`. Comment out the hosted CJK font links in `src/styles/fonts.ts:60-65`, the Word Lens pack host in `src/services/wordlens/glossPacks.ts:9` and the demo-book fetch in `src/app/library/hooks/useDemoBooks.ts:41`. Set `NEXT_PUBLIC_SELF_HOSTED=true` in `.env.tauri` and `.env.web`. Make `navigateToLogin` in `src/utils/nav.ts:134` do nothing, hide the sign-in entries in `SettingsMenu.tsx:381`, `LibraryEmptyState.tsx:42` and the Readest Cloud row in `IntegrationsPanel.tsx:855-866`, and make Readest Cloud default to off in `src/services/sync/cloudSyncProvider.ts:101`. Stop the Readest Voice catalogue fetch at `src/services/tts/TTSController.ts:420`. Fix the blank-secret fallthrough in `/.github/workflows/release.yml:497-507`.
- Add: `src/__tests__/novikku/no-readest-hosts.test.ts`, which scans `src`, `src-tauri/src` and `public` for `readest.com` hosts and fails on any that is not in an allow-list file of credits and kept names; and a Playwright check on the web build that fails on any request to `*.readest.com` during: open library, open a book, open settings.
- Record every service in `/docs/novikku/upstream-services.md`: service, endpoint, key name, file, status, planned replacement.
- Acceptance: both checks pass; the app starts signed out with no sign-in prompt; own-cloud sync settings are usable without an account.
- Notes added at the start (2026-12-24):
  - The browser check goes in the existing Playwright lane as `e2e/tests/novikku/no-readest-hosts.spec.ts` (run with `pnpm test:e2e:web`), not in a new harness.
  - Dead hosts: use names under `.invalid` (for example `https://api.novikku.invalid`), which can never resolve. The Supabase address must be one that `src/utils/supabase.ts` does not treat as a Readest Cloud host.
  - About 79 upstream test files mention `readest.com`. When an upstream test asserts behaviour this task switches off, change only that expectation, inside markers, and list each such test in the report. Don't delete or skip a test.
  - The allow-list for the host scan is a data file beside the test (`src/__tests__/novikku/readest-hosts-allowlist.json`), each entry with a one-line reason: credits, licence text, links kept on purpose, and rows that `upstream-services.md` marks for a later task (P0-07). The scan must fail on a host that is in neither the allow-list nor a comment.
  - Out of scope, left for P0-07: the `readest://` scheme, the app link, OAuth client IDs, legal links, exported annotation links, the companion plugins.

**Task 2 (P0-02, M): markers and a marker lint.**
- Goal: every fork change inside an upstream file is marked, and a script proves it.
- Do: list the files that differ from upstream beyond an app-name swap with `git diff --stat upstream/main...HEAD` (exclude `public/locales`, icons, and files that exist only in the fork). Add markers around each non-name change, using the marker style for the file type. Do not mark name-only changes or import lines. Move our Tauri settings (updater endpoint, deep-link lists) into a new `src-tauri/tauri.novikku.conf.json` and pass it from `scripts/tauri.mjs` and the CI build commands; note that Tauri replaces arrays whole.
- Add: `scripts/nvk-markers.mjs`, which checks that markers are balanced and, for each upstream file, that every changed hunk against the merge base is inside a marker, is a name-only change, or is an import line. Wire it into `pnpm lint` and CI.
- Acceptance: the script passes on `main` and fails when a marker is removed from one file (show both runs).

**Task P0-08 (S): `_nvk()` and `novikku.json`.**
- Goal: Novikku's own UI strings have their own files, function and extraction, so upstream's extraction never touches them and ours never touches upstream's.
- Why: prompt 3.7. Upstream's scanner (`i18next-scanner.config.cjs`) removes keys it thinks are unused from `public/locales/<lang>/translation.json`, so our strings can't live there.
- Read first: `docs/i18n.md`, `src/i18n/i18n.ts`, `src/hooks/useTranslation.ts` (it already takes a namespace), `i18next-scanner.config.cjs`, `i18n-langs.json`.
- Do:
  - Add `src/novikku/i18n.ts` with `useNvkTranslation()` for React (callers write `const _nvk = useNvkTranslation(); _nvk('Text')`) and `stubNvkTranslation` for non-React modules, mirroring upstream's `useTranslation` and `stubTranslation`. Use an i18next namespace `novikku`, loaded from `/locales/<lang>/novikku.json`, with the English text as the key and as the fallback, as upstream does. Reuse upstream's `useTranslation('novikku')` if that works; don't copy its cache.
  - The namespace must load without editing `src/i18n/i18n.ts` if possible (for example `i18n.loadNamespaces('novikku')` from our module). If an edit there is unavoidable, keep it to one marked line.
  - Add `i18next-scanner.nvk.config.cjs` (function list `_nvk` only, namespace `novikku`, same languages file) and a script `i18n:extract:nvk` in `package.json`. Show that upstream's `pnpm i18n:extract` leaves `novikku.json` alone and does not pick up `_nvk(...)` strings, and that ours leaves `translation.json` alone.
  - Create `public/locales/<lang>/novikku.json` for every language through the extraction, with one real string so the path is exercised: `Based on Readest {{version}}` (P0-03 uses it). Translate it for every language; keep "Readest" as it is, since here it names the upstream project.
  - Document usage in a comment at the top of `src/novikku/i18n.ts`. No separate document.
- Tests (write first, under `src/__tests__/novikku/`): `_nvk` returns the English text when a language has no entry; returns the translation when it has one; interpolation works; and a static check that every `_nvk('...')` literal in `src/` has a key in every `novikku.json`, with no `__STRING_NOT_TRANSLATED__` left. The last one is what `merge-upstream` will run after a merge (P0-06).
- Do not: add any string to `translation.json`; change upstream's scanner config beyond what is needed (ideally nothing); add a dependency.
- Acceptance: the tests above; `pnpm i18n:extract` produces no diff; `pnpm i18n:extract:nvk` produces no diff after the commit; `src/__tests__/i18n/brand-name.test.ts` still passes; `pnpm lint` passes.

**Task 3 (P0-03, S): version 0.1.0 and the upstream record.**
- Goal: Novikku is 0.1.0 everywhere, and About shows the Readest version it is based on.
- Do: set the version in `package.json:3`, `src-tauri/gen/apple/Readest_iOS/Info.plist:220,258`, the share extension plist and `data/metainfo/appdata.xml:71`. Create `src/novikku/upstream.json` with the Readest version (0.12.26) and the merged upstream commit. Show "Based on Readest 0.12.26" in `src/components/AboutWindow.tsx` through a new string in `public/locales/en/novikku.json` read by `_nvk()`; if `_nvk()` does not exist yet, add a minimal `src/novikku/i18n.ts` that loads `novikku.json` and falls back to the key. Leave `release-notes.json` untouched.
- Acceptance: a test reads both versions; About shows both; the Android version code for 0.1.0 is 1000; the brand test still passes. Note in the report that existing 0.12.26 test builds must be uninstalled.

**Task 4 (P0-04, L, Opus): one-version-at-a-time updater.**
- Goal: the app offers the next release after the installed one, skips withdrawn releases, jumps to an urgent one, and never shows "no update" as an error.
- Do: in `src/novikku/updater/`, define the release index type (version, date, status `normal | withdrawn | urgent`, notes, per-platform `latest.json` URL) and write `selectNextRelease(installed, index, platformKey)` as a pure function with tests for: step by step, skip withdrawn, jump to the newest urgent, nothing newer, platform missing. Verify the index signature before use, reusing the verification in `src-tauri/src/nightly_update.rs`. Change `src/helpers/updater.ts` and `src/components/UpdaterWindow.tsx` so every flow (Tauri plugin, Android, Windows portable, AppImage) resolves the release through this function and uses that release's `latest.json`; pass the chosen endpoint to the Tauri updater through a Rust command in `src-tauri/src/novikku/`. Verify the artifact signature in the three custom flows. Show only the offered release's notes. Hide the nightly toggle (`ControlPanel.tsx:1015-1030`). Read the index address and the public key from the overlay config and one constant; use placeholders that the Maintainer replaces, and add a build check that fails if Readest's key is still present. Add a CI step that appends a finished release to the index on the `updates` branch.
- Do not: generate, request or print any private key.
- Acceptance: unit tests for the five cases; a written procedure, run against a test index, that shows 0.1.0 → 0.1.1 → 0.1.2, a withdrawn skip and an urgent jump on Android and one desktop.

**Task 5 (P0-05, M): build flags, absence check, CI builds.**
- Goal: features can be left out of a build, and a check proves it.
- Do: write `scripts/nvk-build-env.mjs`, which sets every `NEXT_PUBLIC_NVK_*` flag explicitly for a named channel (table in `/docs/novikku/architecture.md`, §3.8 of the plan) and fails on an unknown channel. Add `src/novikku/flags.ts` as the only reader of those values, failing the build when one is unset. Add the stub-alias mechanism to `next.config.mjs` for both bundlers, following the existing turso alias, with one placeholder module (`src/novikku/source/sandbox/`) that exports a unique marker string. Write `scripts/nvk-check-absent.mjs`, which fails if a disabled feature's marker appears in `out/` or in the unpacked app assets. Add CI jobs: GitHub Android, store-variant Android (updater off; fail if the binary contains a Sentry DSN or PostHog key), unsigned IPA, and one desktop bundle.
- Acceptance: the absence check passes for the iOS channel and fails when the alias is removed (show both); the four CI jobs are green; `src/__tests__/next-config.test.ts` covers the new alias.
