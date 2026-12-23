# Novikku backlog

Paths are relative to `apps/readest-app/` unless they start with `/`. `F/` is `packages/foliate-js/` (a git submodule of `readest/foliate-js`). Section numbers such as "3.6" without "§" refer to [prompt.md](prompt.md) Part B, the planning prompt. "§" refers to this plan, which is split over four files: §0–§2 and §5–§8 are in [plan.md](plan.md), §3 in [architecture.md](architecture.md), §4 (D1–D14) in [decisions.md](decisions.md) and §9 in [backlog.md](backlog.md). "NV" marks what nobody verified.

Sizes are S, M or L. Status is one of: todo, doing, review, done, blocked. A task is done only when a reviewer other than its author has accepted it ([plan.md](plan.md) §7) and its acceptance checks have been run and recorded.

## Now

| ID | Task | Size | Owner | Status |
|---|---|---|---|---|
| DOC-01 | Save the plan and records to `/docs/novikku/`, add `/AGENTS.md`, `/CLAUDE.md` and the `nvk-*` subagent definitions | S | orchestrator | review (waiting for the Maintainer) |

Phase 0 starts only after the Maintainer has seen DOC-01.

## Phase 0: Foundation (release 0.1.0)

Goal, acceptance and exit are in [plan.md](plan.md) §6.

| ID | Task | Size | Owner | Depends on | Status |
|---|---|---|---|---|---|
| P0-00 | Disk space; approve installing Rust, the Android SDK and NDK, and Xcode tools; create and back up the updater and Android signing keys; add Actions secrets; decide D11, D12, D14; choose a contact address | – | Maintainer | – | todo |
| P0-01 | No contact with Readest's servers (brief below) | M | `nvk-implementer` | – | todo |
| P0-02 | Markers and marker lint (brief below) | M | `nvk-implementer` | D12 | todo |
| P0-03 | Version 0.1.0 and the upstream record (brief below) | S | `nvk-implementer` | – | todo |
| P0-04 | One-version-at-a-time updater (brief below) | L | `nvk-implementer` on Opus, then `nvk-security` | P0-00 (public key), P0-02 (overlay config) | todo |
| P0-05 | Build flags, absence check, CI builds (brief below) | M | `nvk-implementer` | P0-00 (toolchains, secrets) | todo |
| P0-06 | Extend `merge-upstream`: marker check, version kept and upstream record updated, Readest-host check, `novikku.json` strings, new workflows held; fetch upstream tags into `refs/upstream-tags/*` | M | `nvk-implementer` | P0-01, P0-02, P0-03 | todo |
| P0-07 | Identity: remove the `readest://` scheme and the `web.readest.com` app link; hide Google Drive, OneDrive and Dropbox sync until the Maintainer's own OAuth client IDs are set; make the Apple team ID, bundle IDs and App Group build settings; hide purchase and Apple sign-in; stop publishing the companion plugins | M | `nvk-implementer` | P0-02 | todo |
| P0-08 | `_nvk()` and `novikku.json` with their own extraction config | S | `nvk-implementer` | – | todo |
| P0-09 | Workflows as decided; unsigned IPA job; store-variant Android build | M | `nvk-implementer` | D11, P0-05 | todo |
| P0-10 | Add a contact address to the OPDS User-Agent (`src/services/constants.ts:1101`) | S | `nvk-implementer` | P0-00 (address) | todo |

P0-01, P0-03 and P0-08 touch different files and can run at the same time. P0-02 should land before the others add more edits to upstream files, or they must add their own markers and P0-02 only covers the existing rebrand changes.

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

**Task 2 (P0-02, M): markers and a marker lint.**
- Goal: every fork change inside an upstream file is marked, and a script proves it.
- Do: list the files that differ from upstream beyond an app-name swap with `git diff --stat upstream/main...HEAD` (exclude `public/locales`, icons, and files that exist only in the fork). Add markers around each non-name change, using the marker style for the file type. Do not mark name-only changes or import lines. Move our Tauri settings (updater endpoint, deep-link lists) into a new `src-tauri/tauri.novikku.conf.json` and pass it from `scripts/tauri.mjs` and the CI build commands; note that Tauri replaces arrays whole.
- Add: `scripts/nvk-markers.mjs`, which checks that markers are balanced and, for each upstream file, that every changed hunk against the merge base is inside a marker, is a name-only change, or is an import line. Wire it into `pnpm lint` and CI.
- Acceptance: the script passes on `main` and fails when a marker is removed from one file (show both runs).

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
