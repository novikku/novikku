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
| P0-00 | Disk space (about 18 GB free on 2026-12-24 after the four merged worktrees were removed); ~~Rust~~ (installed 2026-12-24), ~~the Android NDK~~ (28.2.13676358, the version the workflows install, installed 2026-12-24) and ~~`ANDROID_HOME` / `NDK_HOME` for agent shells~~ (set 2026-12-24); Xcode 27.3 and the Android SDK are present; ~~D11, D12, D14~~ and ~~the contact address~~ (decided 2026-12-24, see [decisions.md](decisions.md)); ~~the Playwright browser the e2e lane pins~~ (not installed, by decision: that lane runs in CI only). Still open, none blocking a task: create and back up the updater and Android signing keys; add Actions secrets; add a tag rule on `origin` so only the Maintainer creates `v*` tags; write a privacy note before the public release | – | Maintainer | – | open items needed only for the first real release |
| P0-01 | No contact with Readest's servers (brief below) | M | `nvk-implementer` on Opus | – | accepted by `nvk-reviewer` and `nvk-security` at `1b4a901e3` (branch `feat/nvk-no-readest-hosts`, 4 commits); merged into `main` on 2026-12-24 |
| P0-02 | Markers, marker lint and the Tauri overlay config (brief in "Briefs for the rest of Phase 0") | M | `nvk-implementer` on Opus, medium | D12 (approved 2026-12-24) | accepted by `nvk-reviewer` after three rounds at `bcef574f2` (branch `feat/nvk-markers`); merged into `nvk/phase0-rest` on 2026-12-24 (`8fd018fe4`), where `pnpm nvk:markers` passes on 351 files. One small fix to the lint is still to come on the branch (a changed `${{ … }}` expression inside a marker passes). The macOS check of the overlay is owed at the wave 1 checkpoint; `build.rs` was compiled by the implementer only |
| P0-03 | Version 0.1.0 and the upstream record (brief below) | S | `nvk-implementer` | P0-08 | accepted by `nvk-reviewer` at `c18e155ce` (branch `feat/nvk-version`, on top of P0-08); checked in the web app; merged into `main` on 2026-12-24 |
| P0-04 | One-version-at-a-time updater. Split on 2026-12-24 into P0-04a and P0-04b | L | – | – | split |
| P0-04a | The release index, `selectNextRelease` and the index signature check, in new files only (brief below) | M | `nvk-implementer` on Opus, high, then `nvk-security` | – | todo |
| P0-04b | The updater in the app: every flow through the index, signatures checked, notes, "no release" as up to date (brief below) | L | `nvk-implementer` on Opus, high, then `nvk-security` | P0-02, P0-04a, P0-05; placeholders for the key and index address | todo |
| P0-05 | Build flags, absence check and the built-app check; its CI jobs moved to P0-09b (brief below) | M | `nvk-implementer`, then `nvk-security` | – | accepted by `nvk-reviewer` and, after three rounds, by `nvk-security` at `d168e3411` (branch `feat/nvk-build-flags`); merged into `nvk/phase0-rest` on 2026-12-24 (`4c7dc6f74`). Real Turbopack builds for the iOS and GitHub channels were run by the implementer and a webpack build by the security reviewer in a scratch copy; the verifier's own build check is owed at the wave 1 checkpoint |
| P0-06 | Extend `merge-upstream`: marker check, version kept and upstream record updated, Readest-host check, `novikku.json` strings, new workflows held; fetch upstream tags into `refs/upstream-tags/*` (brief below) | M | `nvk-implementer`; `nvk-merger` for the dry run | P0-02 | todo |
| P0-07 | Identity: stop registering the `readest://` scheme, the `web.readest.com` app link and Readest's OAuth redirect schemes; offer Google Drive, OneDrive and Dropbox only with our own client IDs; Apple team ID as a build setting; remove the Terms and Privacy links; Discord stays (brief below). Workflow edits moved to P0-09a; the `/auth` and `/user` screens moved to P0-11 | L | `nvk-implementer` on Opus, high, then `nvk-security` | P0-02, P0-11 | todo |
| P0-08 | `_nvk()` and `novikku.json` with their own extraction config (brief below) | S | `nvk-implementer` | – | accepted by `nvk-reviewer` at `ab333a4c3`, plus two test-only commits to `717c1db73` read by the orchestrator (branch `feat/nvk-i18n`); checked in the web app; merged into `main` on 2026-12-24 |
| P0-09 | Workflows. Split on 2026-12-24 into P0-09a and P0-09b | M | – | – | split |
| P0-09a | Workflow triggers as D11 decides, the four companion jobs off, secrets out of `run:` lines (brief below) | S | `nvk-implementer`, then `nvk-security` | P0-02; D11 (approved 2026-12-24) | todo |
| P0-09b | CI builds of the four Phase 0 artifacts and the release workflow with its index step (brief below) | M | `nvk-implementer`, then `nvk-security` | P0-04b, P0-05, P0-07, P0-09a | todo |
| P0-10 | Add a contact to the OPDS User-Agent (`src/services/constants.ts:1108`): the repository address, decided 2026-12-24 (brief below) | S | `nvk-implementer` | after P0-04b, which also edits `constants.ts` | todo |
| P0-11 | Hide what still needs Readest's servers or a Readest account and now leads nowhere: Send to Readest, sharing by web link, metadata search, translation providers that need a sign-in, the `/auth`, `/user`, `/link`, `/send` and `/s` pages, and texts that name a Readest account (brief below). Nearby BookDrop moved to P0-14 and the backup restore to P0-13, so each change has one goal | M | `nvk-implementer` | P0-01 | accepted by `nvk-reviewer` at `7d8566a25`, then 17 comment lines for the marker lint at `0afe2ecc7` (branch `feat/nvk-hide-account`); walked in the web app by `nvk-verifier` in light, dark, e-ink, Arabic and phone width, which found the "Premium" badge fixed afterwards; merged into `nvk/phase0-rest` on 2026-12-24 (`55f9c4df5`). Owed at the wave 1 checkpoint: the macOS check (book context menu, Read Aloud with the default voice, the badge on screen). The Playwright lane was not run (CI only) |
| P0-12 | Find the cause of the intermittent Read Aloud test `tts-controller.test.ts` and stop it recurring (brief below) | S | `nvk-implementer` | – | todo |
| P0-13 | A restored backup asks before it connects to a server (brief below) | S | `nvk-implementer`, then `nvk-security` | – | todo |
| P0-14 | Nearby BookDrop is off until the user turns it on (brief below) | S | `nvk-implementer` | – | todo |
| P0-15 | Full-book translation keeps bold and italics when the stored provider is not the one that translates (found in the P0-11 review; one hook, `src/hooks/useTextTranslation.ts:240`) | S | `nvk-implementer` | P0-11 | todo |

P0-01 and P0-08 touch different files and run at the same time. P0-03 needs `_nvk()` from P0-08, so it starts on top of that branch. These three start before P0-02, so each adds its own markers, and P0-02 covers only the existing rebrand changes.

`pnpm worktree:new` stops at its Android step on a machine without Rust (it runs `tauri android init`). The first three worktrees were made that way, with the script's remaining copy steps finished by hand. The Maintainer installed Rust on 2026-12-24 (1.100.1, with iOS and Android targets); with Rust alone the script still stopped there, because Tauri found the Android SDK but no NDK, and `ANDROID_HOME` and `NDK_HOME` were not set in agent shells. The integration worktree was finished by hand for that reason. Later on 2026-12-24 the NDK was installed and both variables were set for agent shells (the orchestrator checked the NDK version and the variables). A separate session then reported that `pnpm worktree:new` ran to the end with exit 0 on a throwaway branch, which it removed; the orchestrator has not rerun it. New worktrees need no hand-finishing. Not yet run: an Android app build, so the NDK compiling the app is not proven.

Task branches are local until the Maintainer approves pushing or merging them.

**Checked together (2026-12-24).** The branch `nvk/phase0-integration` (`93d5edbf3`), which `main` was then fast-forwarded to with the Maintainer's approval, is P0-01 and P0-03 (with P0-08) merged with no conflict. On it, a debug macOS desktop build compiled, launched signed out, showed version 0.1.0 with "Based on Readest 0.12.26", and made no observed connection to a Readest or Supabase host during start-up, a minute idle, two books, Settings and About (hosts seen: GitHub for the update check, Google Fonts, jsDelivr and cdnjs for CJK fonts). `pnpm fmt:check`, `pnpm clippy:check` and `pnpm test:rust` (233 tests) passed; `pnpm lint` and `pnpm format:check` passed; the unit suite passed except one intermittent Read Aloud test listed below. Limits of the network watch: connections shorter than about 0.3 s could be missed, and DNS lookups were not visible. Not checked on any build: Android, iOS, Windows, Linux, a signed or bundled macOS app.

### Order for the rest of Phase 0 (plan approved by the Maintainer on 2026-12-24)

No remaining task waits on the Maintainer. The real keys and the Actions secrets are needed only for the first real release.

- **Wave 1**, tasks that touch different files: P0-02, P0-11 and P0-05 start together; P0-04a, P0-13, P0-14 and P0-12 follow as worktrees free up.
- **Wave 2**, after P0-02 is merged into the integration branch: P0-09a first, then P0-07 beside P0-04b, then P0-06 and P0-10.
- **Wave 3:** P0-09b, a dry run of the extended `merge-upstream` skill by `nvk-merger`, then the proof of Phase 0's acceptance list ([plan.md](plan.md) §6).

One owner per shared file, so branches merge without hand-resolving:

| Shared file | Owner |
|---|---|
| `/.github/workflows/*`, `/.github/dependabot.yml` | P0-02 (markers and the overlay flag only), then P0-09a, then P0-09b |
| `src-tauri/tauri.conf.json`, new `src-tauri/tauri.novikku.conf.json` | P0-02 creates the overlay; P0-07 owns `deep-link` and `bundle`; P0-04b owns `updater` |
| `src/components/settings/IntegrationsPanel.tsx` | P0-11, then P0-07 |
| `src/components/UpdaterWindow.tsx`, `AboutWindow.tsx`, `src/helpers/updater.ts`, `ControlPanel.tsx` | P0-04b (P0-02 marks them first) |
| `src/services/constants.ts` | P0-04b (updater lines), then P0-10 (User-Agent line) |
| `src/services/backupService.ts`, `BackupWindow.tsx` | P0-13 |
| `src/services/localsend/` | P0-14 |
| `package.json` scripts | P0-02 first; later tasks merge the integration branch before review |

Machine rules:
- **Integration branch:** `nvk/phase0-rest`. An accepted task branch is merged there with a merge commit. Its worktree was made once with `pnpm worktree:new`; don't run that script on the branch again, because for an existing branch it rebases onto `origin/main`, which would flatten the merges. Plans and records are committed on local `main` and merged into the integration branch. `main` gets no code until the Maintainer approves at the end of the phase.
- **Worktrees:** `pnpm worktree:new feat/nvk-<task>`, then `git merge nvk/phase0-rest` inside it. At most three task worktrees in wave 1 and two later, each removed with `pnpm worktree:rm` once merged.
- **One heavy job at a time.** Before a full `pnpm test --run`, `pnpm test:browser`, the e2e lane, or any cargo, Tauri, Gradle or Xcode build, an agent takes the lock `mkdir target/.nvk-heavy.lock` at the repository root (the shared cargo folder, the same one from every worktree) and removes it afterwards. While developing, implementers run only the test files they touch.
- **Disk:** if free space falls under 6 GB the orchestrator stops and asks before deleting any build output. Android is built for one ABI (`-t aarch64`).
- **Pushes:** none, except `nvk/phase0-rest` as a draft PR on `novikku/novikku` after P0-09a, which the Maintainer approved for the CI proof.
- **Not run on this Mac:** the Playwright lane (`pnpm test:e2e:web`), because the Chromium build it pins is not installed, by the Maintainer's decision. It runs in CI on the draft PR.

Who reviews and what is checked in the running app:

| Task | `nvk-security` as well as `nvk-reviewer` | `nvk-verifier` checks |
|---|---|---|
| P0-02 | no | macOS debug build from the integration branch: launches, `novikku://` opens it, the built config has our updater endpoint |
| P0-11 | no | Web and macOS: Settings > Integrations, book menu, reader menu, Book Details, Edit Metadata, translation popup, Language panel; `/auth` `/user` `/link` `/send` `/s` by address; light, dark, e-ink, RTL, phone width |
| P0-13 | yes | macOS: restore our own fixture backup that carries a WebDAV address; the prompt names the server; declining keeps the device's settings and starts no sync |
| P0-14 | no | macOS, fresh profile: nothing listens on TCP 53318 to 53327 or UDP 53317 at first launch; turning it on in Settings starts it, turning it off stops it; the iOS simulator shows no Local Network prompt at first launch |
| P0-05 | yes | `out/` built for the iOS channel and the GitHub channel: marker absent in one, present in the other; an unknown channel fails |
| P0-04a | yes | none (pure code): unit and Rust tests |
| P0-04b | yes | The written procedure against a local test index: 0.1.0 → 0.1.1 → 0.1.2, withdrawn skip, urgent jump, "no release" reads as up to date; macOS, then the Android emulator |
| P0-07 | yes | macOS, Android emulator, iOS simulator: `novikku://` opens the app; `readest://` and `https://web.readest.com/…` do not; sync settings offer WebDAV and S3 (iCloud on Apple) only; About has no readest.com link |
| P0-09a | yes | none; after the approved push, the Actions tab shows only the kept workflows ran |
| P0-09b | yes | CI on the pushed branch; each artifact downloaded and put through the absence and key checks |
| P0-06 | no | `nvk-merger` runs the skill as a dry run against `upstream/main` on a throwaway branch |
| P0-10 | no | macOS: a catalogue at a local echo server; read the header it received |
| P0-12 | no | none |

Cannot be proven on this Mac: a real Android phone or iPhone (the Maintainer's device check; whether the unsigned IPA launches on a device is unverified); Windows and Linux beyond a CI build; a signed or notarised macOS app and iCloud sync on an unsigned build; updates signed with the Maintainer's real key; requests the web server makes, DNS lookups and connections shorter than about 0.3 s.

Decided by the orchestrator, reversible: the shelf's cover "Upload Book" button stays hidden for own-cloud users, as upstream has it; the context menu and Book Details already offer the upload.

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
| P0-01 security review | `/.github/workflows/release.yml` publishes four companions that contact Readest on every release: the KOReader, Calibre and CrossPoint plugins and the browser extension (jobs around lines 169-308, none with an `if:`). **No release may be published before these jobs are off** | P0-09a |
| P0-01 security review | With own-cloud sync unlocked, a restored backup that carries its own WebDAV or S3 address and login with `enabled: true` switches that provider on by itself (`src/services/backupService.ts:331-341`). Ask for confirmation that names the server on restore | P0-13 |
| P0-01 security review | A `web.readest.com` link the app doesn't recognise goes to the article clipper, which loads the page from Readest (`src/hooks/useClipUrlIngress.ts:243`, through the Android link filter). Removing the link filter fixes it; until then refuse that host in the clipper | P0-07 |
| P0-01 security review | `/auth` and `/user` still open by URL on the web build; nothing links to them signed out | P0-11 |
| P0-01 security review | Readest's Stripe publishable keys are still in `.env:13-14` (public by design, but the live one is in the web bundle); `SENTRY_ORG` and `SENTRY_PROJECT` name Readest in the workflows; other secrets are interpolated into `run:` lines in `release.yml`, `nightly.yml` and `try-appimage.yml` | P0-07 (the Stripe keys), P0-09a (the rest) |
| P0-01 | With Readest Cloud off, the shelf's "Upload Book" button is hidden; files reach the user's own cloud through "Upload Book Files" in the sync settings | P0-11 (decide whether to show it for own-cloud users) |
| P0-01 security review | The host scan can't see `.env*.local` files or Actions secrets, which a release build reads and which win over the tracked env files. The check on the built app must compare the resolved API, Node and Supabase addresses against the dead ones, not search for the text `readest.com` | P0-05 |
| P0-01 security review | Two small gaps in the host scan, neither live today: folders named like build output (`assets` and others) are skipped anywhere under `src-tauri/`, and a base64 address in `.env.tauri` or `.env.web` is not decoded | P0-05 |
| P0-01 security review | The Supabase library refreshes a session stored under its own key when the module loads, before any guard. No Readest-backed build can leave such a key; a build signed in to a self-hosted server at `auth.<domain>` could | Phase 6 |
| P0-01 | On the web build, Notion sync needs a Readest sign-in, so it can't work while sign-in is off. Native builds talk to Notion directly | P0-11 |
| P0-01 reviews | Don't run the unit suite and the browser lane at the same time in one worktree: they share `node_modules/.vite` and the browser lane aborts | Orchestrator |
| Desktop check | About > Check Update shows "Error checking for updates" for about 5 seconds when no release exists (the `latest.json` request answers 404); the automatic check only logs. "No release" must read as up to date | P0-04 |
| Desktop check | A binary launched through a worktree's symlinked `target` fails the updater before any request ("current_exe() that contains a symlink"). Launch it from the main checkout's `target` when testing updates | P0-04 |
| Desktop check | "Send to Readest" is still listed in Settings > Integrations; its Sign in button does nothing (`src/components/settings/IntegrationsPanel.tsx`, around line 1020) | P0-11 |
| Desktop check | Nearby BookDrop (LocalSend) listens on the local network from first launch (TCP 53318, UDP 53317), shown as "Visible as Novikku". It is upstream's default too (`src/services/localsend/devicePrefs.ts`, "Defaults to true"); the fork changed only name strings there. The Maintainer decided on 2026-12-24 to make it opt-in | P0-14 (its own task since the plan of 2026-12-24) |
| Desktop check | `src/__tests__/services/tts-controller.test.ts`, "a step still waiting when the session closes loads nothing", failed once in a full run (got `[2, 3]`, expected `[2]`) and passed 3 of 3 alone. Upstream's test and code, untouched by our branches; not yet tried on `main`. Find the cause before calling it load | P0-12 |
| All | Several unit-test files time out at 5 s when three suites run at once on this Mac (seen in `library-search-service.test.ts` and others). They pass alone. Run one full suite at a time | Orchestrator |
| P0-11 review | Full-book translation drops bold and italics for every Novikku user on default settings: the stored provider is `deepl`, which is never available, and `src/hooks/useTextTranslation.ts:240` looks up markup support by the stored name, not by the provider that does the work (Azure or Google). Not caused by P0-11: the output was the same with its filter removed. Fix: use the translator `useTranslator` already returns | P0-15 |
| P0-11 review | Left on the web build, which is not a Phase 0 release target: `generateMetadata` in `src/app/s/page.tsx` still runs on the server for `/s/<token>` and throws `supabaseKey is required` (the answer is 200 with no title; no Readest host is contacted); with Notion enabled by a restored backup the reader sidebar still offers "Notion Sync > Push Notes" (`BookMenu.tsx:305`), which needs a Readest sign-in; the OPDS dialog says "proxied through Readest servers" (`CatalogManager.tsx:544,1064`); `/user` keeps the tab title "Account & Sign In" until the redirect | Phase 6 (the web build), sooner if the Maintainer wants a web build in 0.1.0 |
| P0-11 review | Pull-to-refresh with no sync source set up does nothing, silently (`src/app/library/hooks/useLibraryRefresh.ts:29-31`). Upstream opens the sign-in page there | Maintainer (say what it should do, or leave it) |
| P0-11 review | The AI, Language, TTS voices, Anki, offline-download and Nearby callers of `navigateToLogin` are unreachable only because `NEXT_PUBLIC_SELF_HOSTED=true` unlocks those features. A build without that variable brings the dead buttons back | P0-05 or P0-09b (the built-app check should fail when it is not `true`) |
| P0-02 review | The marker lint cannot see a later edit to a JSON or text file that `upstream-services.md` §6 already lists (`package.json`, `tauri.conf.json` and others): a listed file passes whatever it holds. A checksum or a recorded diff per row would close it | P0-06 |
| P0-02 review | Two things stay a reviewer's job, because the lint cannot judge them: a marker wider than its change, and a renamed storage key or other stored name that looks like the app-name swap (renaming one loses user data) | Every review of a change inside Readest's files |
| P0-02 review | `src-tauri/build.rs` now holds the check that fails a build still carrying Readest's updater key. It was reviewed by `nvk-reviewer` only | P0-04b (its security review covers `build.rs` and `src-tauri/src/novikku/build_config.rs`) |
| P0-02 | The lint takes the Readest base from `git merge-base HEAD upstream/main` locally and from the commit in `src/novikku/upstream.json` in CI, and fails when they differ. A merge must update that file | P0-06 |
| P0-02 | When a scheme is dropped from the overlay, add it to `REMOVED` in `src/__tests__/novikku/tauri-overlay.test.ts` | P0-07 |
| P0-02 | `README.md` still says Novikku syncs through Readest's servers, which stopped being true with P0-01 | P0-07 |
| P0-02 review | Orchestrator's decision, reversible by the Maintainer: an import made for its side effect (`import './x'`, no names) is a hook and gets a marker; only imports that bring in names are exempt. `/AGENTS.md` is reworded in P0-02 | All tasks |
| P0-05 review | With P0-05 every production build must name a channel (`node scripts/nvk-build-env.mjs <channel> -- <command>`), and with P0-02 every native build must pass the overlay (`pnpm tauri …` does). Until they are wrapped, these fail: `pnpm build`, `pnpm tauri build`, `build-tauri`, `build-check`, `dev-android`, `dev-ios`, `dev-ios-sim`, `dev-macos`, `tauri:build:test`, the `build-*` and release scripts, `preview`, `deploy`, `upload`; `release.yml`, `nightly.yml`, `try-appimage.yml`, `android-e2e.yml`; `nix/package.nix`, so `nix-build.yml` is red on a push to `main` until P0-09a switches it off; `apps/readest-lite/scripts/build-frontend.sh`; the build steps of the `release-qa` and `handoff-verify` skills. `pnpm build-web`, the Dockerfile and the dev servers keep working | P0-09a (must be merged before `main` is pushed), P0-09b (wrap the workflows), verifiers (use the wrapper) |
| P0-05 review | `flags.ts` throws on import when no flag is set, and no vitest setup sets flags. The first task that imports it from app code must add the flags to the unit and browser test setups | P0-04b |
| P0-05 review | `nvk-check-absent.mjs web` cannot read `pnpm build-web` output (`.next/static`, no `out/`); `nvk-check-built.mjs` cannot read a file above about 512 MB; `nvk-build-env.mjs` uses `shell: true` without quoting on Windows | P0-09b |
| P0-05 security review | Nothing ties the shipped binary to the `out/` that was checked. `tauri ios xcode-script`, which an archive made in Xcode runs, has no `beforeBuildCommand` and embeds whatever `out/` holds, so a leftover export of another channel would go into an iOS app. Run both checks after the native build in the same job, and check that the binary contains the hashed chunk names from that `out/` (Tauri emits asset paths as plain keys; not confirmed on a binary) | P0-09b |
| P0-05 security review | The module table covers JS imports only. Files in `public/` are copied into every channel, and Rust, Kotlin and Swift code never sees the flags: the QuickJS `.wasm` and the native solver need their own way of being left out | Phase 2 (the sandbox), Phase 3 (the solver) |
| P0-05 security review | Every build, iOS included, already ships `out/vendor/pdfjs/quickjs-eval.wasm`, a QuickJS interpreter that `scripts/setup-pdfjs.mjs:11` copies from pdf.js for PDF scripting; no `enableScripting` was found in `src/libs` or `src/utils`. It matters if anyone argues that the iOS app holds no JavaScript interpreter | App Store phase; the Maintainer and the lawyer (A2 question 5) |
| P0-05 security review | The target guard cannot tell the iOS channels apart: an `ios-ipa` build (solver on, user sources full) would pass for an App Store upload. `scripts/release-ios-appstore.sh:8` names no channel, so today it fails closed; it must name `ios-appstore` itself | App Store phase |
| P0-05 reviews | `pnpm build-web:vinext` bypasses the flag check and the stubs (vinext always loads the config in the dev phase and ignores the webpack hook). The script is experimental and no workflow uses it | Phase 6 (the web build); never ship a vinext build before then |
| P0-11 web check | In the built-in browser, Read Aloud with the default voice (Edge TTS "Aria") made no sound: every WebSocket to `api.msedgeservices.com` failed, the player still showed as playing and turned pages, no toast appeared, and a chapter download stayed at "Downloading 0/130". Not shown to be caused by P0-11, and not tried in Chrome, on `main` or in a native build | The macOS check on the integration branch (start Read Aloud with the default voice and listen); its own task if it fails there |
| P0-11 web check | The web build has no book context menu, so "Share Book" there, "Send" and "Send to Nearby Device" were not seen | The macOS check on the integration branch |
| P0-11 web check | With no sync provider set up, the reader menu's "Never synced" row does nothing when clicked. Upstream's behaviour | Maintainer, with the silent pull-to-refresh above |
| P0-05 security review, last round | Left in the two check scripts, none blocking: a source map that has both `sections` and `sources` has its `sources` ignored (`scripts/nvk-check-absent.mjs:54-57`); the literal-marker rule has no test that fails without it (`build-modules.test.ts:218`); `nvk-check-built.mjs` gives a green result for a plain `.tar` holding an app, a 7z self-extractor, a script followed by gzip, a flatpak bundle, a raw disc image, the export named in another letter case on macOS, and the export's parent folder; printed addresses keep a `#fragment` | P0-09b, when it next edits the scripts |
| P0-05 security review, last round | How CI must run the checks: `nvk-check-absent.mjs` in the build job, straight after the build and before `upload-sourcemaps`, from a checkout of the exact commit built and with the same line endings; fail the job if the output says `the copy check did not run` (and decide the same for the map check); give `nvk-check-built.mjs` the unpacked app, never an installer, an archive or a folder that contains `out`. Likely false failures on real apps: native or `.dex` files under 64 KB or whose last 64 KB hold `0x06054b50`, JS with raw `PK\x05\x06` bytes, bundled zip, jar or tar.gz assets, `.map` files that are not source maps | P0-09b |
| P0-05 security review | A scratch `next build` made Next run `yarn add` by itself and download four type packages into the scratch app, against the rule to download nothing. The folder was deleted; copies may remain in the Yarn cache. Before any scratch build, make package managers unusable for that process | Orchestrator (in every brief that allows a scratch build) |
| P0-02 review, second round | Run from a git push hook in a linked worktree, the first version of `src/__tests__/novikku/nvk-markers.test.ts` wrote to the real repository, because git exports `GIT_DIR` to hooks and the pre-push hook runs `pnpm test` (seen in a clone: a commit deleting 6,211 files, a detached HEAD, a moved `upstream/main`, `core.bare = true`). Fixed at `bcef574f2`: every git call in the test and the script runs with `GIT_*` removed and an explicit folder. Any new test or script that calls git must do the same; upstream's own pattern is in `src/__tests__/scripts/worktree-merge-main.test.ts:13-42` | Every task that adds a test or script calling git; reviewers check it |
| P0-02 | A hook on this Mac refuses switching commit signing off, so the marker lint's test makes its throwaway commits, in temporary repositories, with the machine's own signing setup. On a machine with signing on and no usable key the test fails, and a key that asks for a passphrase would make it wait | Maintainer (say if the test's fixtures should be built without commits) |
| P0-02 review, last round | Left in the marker lint: with `src/novikku/upstream.json` hand-edited to an early fork commit, the lint takes it as the base and fails with unrelated problems without naming the cause | P0-06 |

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

**Task 2 (P0-02, M): markers and a marker lint.** Superseded on 2026-12-24 by the brief in "Briefs for the rest of Phase 0"; kept for the record.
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

**Task 4 (P0-04, L, Opus): one-version-at-a-time updater.** Superseded on 2026-12-24 by the brief in "Briefs for the rest of Phase 0"; kept for the record.
- Goal: the app offers the next release after the installed one, skips withdrawn releases, jumps to an urgent one, and never shows "no update" as an error.
- Do: in `src/novikku/updater/`, define the release index type (version, date, status `normal | withdrawn | urgent`, notes, per-platform `latest.json` URL) and write `selectNextRelease(installed, index, platformKey)` as a pure function with tests for: step by step, skip withdrawn, jump to the newest urgent, nothing newer, platform missing. Verify the index signature before use, reusing the verification in `src-tauri/src/nightly_update.rs`. Change `src/helpers/updater.ts` and `src/components/UpdaterWindow.tsx` so every flow (Tauri plugin, Android, Windows portable, AppImage) resolves the release through this function and uses that release's `latest.json`; pass the chosen endpoint to the Tauri updater through a Rust command in `src-tauri/src/novikku/`. Verify the artifact signature in the three custom flows. Show only the offered release's notes. Hide the nightly toggle (`ControlPanel.tsx:1015-1030`). Read the index address and the public key from the overlay config and one constant; use placeholders that the Maintainer replaces, and add a build check that fails if Readest's key is still present. Add a CI step that appends a finished release to the index on the `updates` branch.
- Do not: generate, request or print any private key.
- Acceptance: unit tests for the five cases; a written procedure, run against a test index, that shows 0.1.0 → 0.1.1 → 0.1.2, a withdrawn skip and an urgent jump on Android and one desktop.

**Task 5 (P0-05, M): build flags, absence check, CI builds.** Superseded on 2026-12-24 by the brief in "Briefs for the rest of Phase 0"; kept for the record.
- Goal: features can be left out of a build, and a check proves it.
- Do: write `scripts/nvk-build-env.mjs`, which sets every `NEXT_PUBLIC_NVK_*` flag explicitly for a named channel (table in `/docs/novikku/architecture.md`, §3.8 of the plan) and fails on an unknown channel. Add `src/novikku/flags.ts` as the only reader of those values, failing the build when one is unset. Add the stub-alias mechanism to `next.config.mjs` for both bundlers, following the existing turso alias, with one placeholder module (`src/novikku/source/sandbox/`) that exports a unique marker string. Write `scripts/nvk-check-absent.mjs`, which fails if a disabled feature's marker appears in `out/` or in the unpacked app assets. Add CI jobs: GitHub Android, store-variant Android (updater off; fail if the binary contains a Sentry DSN or PostHog key), unsigned IPA, and one desktop bundle.
- Acceptance: the absence check passes for the iOS channel and fails when the alias is removed (show both); the four CI jobs are green; `src/__tests__/next-config.test.ts` covers the new alias.

## Briefs for the rest of Phase 0 (2026-12-24)

Written after P0-01, P0-03 and P0-08 were merged; line numbers were read from `004653572`. Each brief includes the findings routed to its task in "Found while doing Phase 0". Common rules, as for the first five: read `/AGENTS.md`, then `AGENTS.md`, `LESSONS.md` and `.claude/rules/` in `apps/readest-app/` first; write a failing test before the change; wrap every edit inside an upstream file in `NVK` markers; new UI strings go through `_nvk()` into `novikku.json`; switch off behaviour with a guard on a switch in `src/novikku/readestServices.ts` (D15), and addresses and keys by commenting out; keep `/docs/novikku/upstream-services.md` current in the same change; call the project owner "Maintainer"; take the heavy-work lock before a full suite or a native build; merge `nvk/phase0-rest` into the branch before reporting; no new dependency; do not push.

**Task 2 (P0-02, M, Opus medium): markers, a marker lint and the overlay config.** Replaces the brief in `backlog.md`.
- Goal: every fork change inside an upstream file is marked, a script proves it, and our Tauri settings live in an overlay that no build can skip.
- Read first: `decisions.md` D12 and D15; `plan.md` §2.8; `upstream-services.md` §6.
- Do:
  - Compare with the merge base (`git merge-base HEAD upstream/main`, today `73287e885`). 73 upstream files have a changed line that is not a name swap; 34 files carry markers already, about 40 of the 73 have none. Mark each non-name change in the style for its file type. Name-only changes, fork-only files and import lines get no marker. Comment out, don't delete.
  - Known unmarked cases: the nightly `schedule` in `/.github/workflows/nightly.yml:12-14`; the `upload-to-r2` job in `release.yml:799-807`; `ControlPanel.tsx`, `Providers.tsx`, `SupportLinks.tsx`, `src/app/o/page.tsx`, `src/utils/share.ts`, `PHContext.tsx`, `AndroidManifest.xml`, `README.md`.
  - JSON has no comments: list every JSON edit in `upstream-services.md` §6, including exactly what changed in `src-tauri/capabilities/default.json` and `public/manifest.json`.
  - Create `src-tauri/tauri.novikku.conf.json` with the updater endpoint and the deep-link lists, and return `tauri.conf.json` to upstream's content for those keys. `.gitignore:43-45` ignores `tauri.*.conf.json`: add an exception line. Tauri replaces arrays whole, so the overlay repeats upstream's entries it keeps.
  - Every build must pass the overlay. `scripts/tauri.mjs` adds no `--config` today, and many package scripts call `tauri` directly (`package.json:19-22, 47-48, 59-66`), as do `release.yml:354,550`, `nightly.yml:86` and the release scripts. Choose one mechanism and add a check that **fails the build**, not only a test, when the resolved config still has Readest's updater key or lacks our endpoint.
  - In workflow files touch only markers and the overlay flag.
- Add: `scripts/nvk-markers.mjs` (script `nvk:markers`): markers balanced; for each upstream file, every hunk changed against the merge base is inside a marker, is name-only, or is an import line; a JSON file passes only if listed in `upstream-services.md` §6. Wire it into `pnpm lint` and the `build_web_app` job. Add a test that every scheme in `tauri.conf.json`'s deep-link lists is in the overlay or in a "removed on purpose" list, so a scheme upstream adds later is noticed.
- Do not: change behaviour; rename anything; reformat upstream files; edit the locale files.
- Acceptance: `pnpm nvk:markers` passes on the branch and fails when one marker is removed (show both runs); `pnpm lint`, the unit suite and the brand test pass; a macOS debug build launches with our endpoint and schemes; a build without the overlay fails with a message that says why.

**Task P0-11 (M, Sonnet medium): hide what needs a Readest account.**
- Goal: no screen a Novikku user can reach offers, names or silently fails on a feature that needs Readest's servers or a Readest account.
- Why: `/AGENTS.md` ("hidden, not only labelled"); the list from the P0-01 reviews and the desktop check.
- Read first: `src/novikku/readestServices.ts`, `src/__tests__/novikku/readest-services-off.test.tsx`, `vitest.setup.ts:8`, `decisions.md` D15.
- Do, each behind an existing switch where one fits (`SIGN_IN_OFFERED` covers account features; add a switch only if none fits):
  - **Send to Readest:** the row at `src/components/settings/IntegrationsPanel.tsx:1018-1023`, its sub-page (`:574-579`, `requestedSubPage === 'send'` at `:266`) and the `/send` page.
  - **Share by web link:** "Share Book" in `src/app/library/components/BookshelfItem.tsx:281-287`, `src/app/reader/components/ViewMenu.tsx:705` and `src/components/metadata/BookDetailView.tsx:334-347`; an incoming share link (`src/hooks/useOpenShareLink.ts:55-61`) does nothing instead of showing "Sign in to import shared books". Leave OS sharing alone: text, image, QR, "Send", "Send to Nearby Device".
  - **Metadata search:** "Auto-Retrieve" at `src/components/metadata/BookDetailEdit.tsx:361-374`. "Refresh Metadata" stays.
  - **Translation:** a provider that needs a Readest sign-in is not listed (`src/services/translators/providers/index.ts:26-32,66`, `src/components/settings/LangPanel.tsx:181-195`), and the popup names the provider that did the work (`TranslatorPopup.tsx:71,263,268` shows "DeepL (Login Required)" today while Azure or Google translated). The user's own DeepL key (`src/services/translators/custom/deepl.ts`) stays.
  - **Pages:** `/auth` (with `callback`, `error`, `recovery`, `update`), `/user` (with `subscription/success`), `/link`, `/send` and `/s` show nothing and go to the library when sign-in is off, through one small guard in `src/novikku/` hooked into each page by one marked line. The device-link handler (`src/hooks/useOpenDeviceLink.ts:34`) ignores links. `/o` stays.
  - **Dead buttons:** "Sign in" in `SendToReadestForm.tsx:216` and "Sign in to continue" in `src/app/link/LinkDevice.tsx:107` go with their screens.
  - **Texts:** "…still sync through your Readest account while signed in" at `IntegrationsPanel.tsx:329,359,391,433,463,491` (only the copy at `:989-995` is gated); the Forget dialogs in `integrations/WebDAVForm.tsx:120` and `S3Form.tsx:130` ("from Readest Cloud…"); "In Readest Cloud" in `src/services/bookshelves/fields.ts:170,193`, which also covers books in the user's own cloud; "Please log in to use advanced TTS features" at `src/app/reader/hooks/useTTSControl.ts:466`. Replacement wording goes through `_nvk()`.
  - **Notion on the web build:** hide the row (`IntegrationsPanel.tsx:830-835`) there, since it needs a Readest sign-in (`src/services/notion/NotionClient.ts:507-511`). Native builds keep it.
  - Web-only leftovers ("(Login Required)" on Azure and Yandex, "proxied through Readest servers" in `CatalogManager.tsx:544,1064`): fix where a one-line guard does it, otherwise list them in the report.
- Do not: edit the files P0-02 marks (the 40 unmarked files in its list), `backupService.ts`, `src/services/localsend/` (P0-14), the sync provider rows and the Discord row (P0-07), or the cover "Upload Book" button; delete upstream code; change a default in stored settings.
- Tests (first, under `src/__tests__/novikku/`): with the switches off, each surface above is absent and each page redirects; with them on (upstream's tests) nothing changes. No upstream test is edited unless the report says which and why.
- Acceptance: the tests; the unit suite, `pnpm lint`, `pnpm nvk:markers` (once P0-02 is merged) and the brand test pass; `e2e/tests/novikku/no-readest-hosts.spec.ts` is listed as not run locally (Chromium 1223 is not installed, by the Maintainer's decision) and runs in CI on the draft PR; the verifier's walk finds no Readest account text in light, dark, e-ink, RTL and phone width.

**Task P0-14 (S, Sonnet medium): Nearby BookDrop is off until the user turns it on.**
- Goal: a fresh install opens no port and announces nothing on the local network.
- Why: the Maintainer's decision of 2026-12-24. Today the app listens on TCP 53318 and UDP 53317 from first launch, shown as "Visible as Novikku"; on-by-default is upstream's behaviour (`src/services/localsend/devicePrefs.ts:37`, "the default (enabled) stands").
- Do: make the default off as a D15 switch: a constant in `src/novikku/` read by one marked guard in `isLocalSendEnabled()` (`src/services/localsend/devicePrefs.ts:25`, which returns true unless the stored value is `'false'`, and true when storage throws). The unit and browser test setups turn the switch on, so upstream's tests keep upstream's default; a stored `true` or `false` is respected either way. Check every reader of that default (the settings row in `IntegrationsPanel.tsx`, "Send to Nearby Device" in `BookshelfItem.tsx:302`, the native start-up path in `src-tauri/src/localsend/`) so nothing starts the listener while it is off, and sending either works or asks the user to turn BookDrop on. Record the changed default in `/docs/novikku/upstream-services.md`.
- Do not: remove the feature; rename the storage key; edit the files P0-02 marks.
- Acceptance: a Novikku test that fails today (a profile with no stored value reports enabled) and one for turning it on in Settings; tests for stored on and stored off; on a first run the verifier finds nothing listening on TCP 53318 to 53327 or UDP 53317, and iOS shows no Local Network prompt at first launch.

**Task P0-13 (S, Sonnet medium, security review): a restored backup asks before it connects to a server.**
- Goal: restoring a backup never switches on or replaces a server connection without the user seeing which server.
- Why: with own-cloud sync unlocked, `mergeRestoredSettings` (`src/services/backupService.ts:331-362`) lets a backup that carries credentials replace the whole group, `enabled: true` and address included (S3 `:172-175`, WebDAV `:178-181`; the same pattern for KOSync, BookOrbit, Grimmory, Readwise, Hardcover, Pagebound, Notion and NeoDB at `:137-190`). `BackupWindow.tsx:163-204` applies the settings and starts a library pull at once.
- Do: before applying, `BackupWindow` lists each connection the backup would add or change (kind and host, never the password) and asks. Declined groups are dropped from the restore, so the device keeps its own. Nothing syncs before the answer. Treat `icloud.enabled`, which is not on the blacklist (`:109-113`), the same way. Strings through `_nvk()`.
- Acceptance: a test that fails today (a backup with a WebDAV group enables it with no question); tests for accept, decline and a backup with no connections (no prompt); e-ink, dark and RTL hold for the dialog; the unit suite and lint pass.

**Task 5 (P0-05, M, Sonnet medium, security review): build flags and the absence check.** Replaces the brief in `backlog.md`; the CI jobs moved to P0-09b.
- Goal: a feature can be left out of a build, and a check on the built files proves it.
- Read first: `architecture.md` §3.8, `decisions.md` D7, `next.config.mjs:81-120`, `src/__tests__/next-config.test.ts:69-95`.
- Do:
  - `scripts/nvk-build-env.mjs <channel> -- <command>`: sets every `NEXT_PUBLIC_NVK_*` flag for the channel in the command's environment and fails on an unknown channel. It must set them in the shell environment: a value in `.env.tauri` (loaded by `dotenv -e`) beats `.env.local`, where CI writes.
  - `src/novikku/flags.ts`: the only reader of those values; the build fails when one is unset.
  - The stub alias in `next.config.mjs` for both bundlers, following the turso alias (webpack takes `false`, Turbopack needs a project-relative stub file, and `src/utils/stub.ts` only fits modules without named imports). One placeholder module, `src/novikku/source/sandbox/`, exporting a unique marker string.
  - `scripts/nvk-check-absent.mjs`: fails if a disabled feature's marker is in `out/` or in an unpacked app's assets. Say in the report how the packed assets can be inspected on each platform; Tauri embeds them in the binary, so don't claim more than was checked.
  - `scripts/nvk-check-built.mjs`: on a built app, compare the resolved web, Node and Supabase addresses with the dead ones and fail on a Sentry DSN or PostHog key. It must not rely on searching for `readest.com`: `.env*.local` files and Actions secrets win over tracked env files and are invisible to the source scan.
  - Close the two gaps in `src/__tests__/novikku/no-readest-hosts.test.ts`: folders named like build output are skipped anywhere under `src-tauri/` (`:64-67,101`), and a base64 address in `.env.tauri` or `.env.web` is not decoded.
- Do not: add CI jobs; touch workflows; set `SENTRY_DSN` or a PostHog key; remove what the `foss` flavor contains (the Sentry SDK stays linked; only a DSN must be absent). A local `tauri ios build` rewrites `src-tauri/gen/apple/Readest_iOS/Info.plist` and strips its markers: restore the file, never commit it.
- Acceptance: the absence check passes for the iOS channel and fails when the alias is removed (show both); a new test under `src/__tests__/novikku/` covers the alias in both bundlers; an unknown channel and an unset flag each fail the build; the unit suite and lint pass.

**Task 4a (P0-04a, M, Opus high, security review): the release index and choosing the next release.**
- Goal: one tested function decides which release an installed version is offered, from a signed index.
- Read first: `architecture.md` §3.7, `decisions.md` D8, `src-tauri/src/nightly_update.rs:50-86`, `src/helpers/updater.ts`.
- Do, in new files only (`src/novikku/updater/`, `src-tauri/src/novikku/`, plus one marked `mod novikku;` line in `src-tauri/src/lib.rs`):
  - The index type: version, date, status `normal | withdrawn | urgent`, notes, and per platform the address of that release's `latest.json`.
  - `selectNextRelease(installed, index, platformKey)`, pure: among releases newer than the installed one that have this platform and are not withdrawn, the newest urgent one if any, otherwise the oldest. No candidate means up to date, never an error. A malformed index is an error, not "up to date".
  - Index signature verification, reusing `verify_signature_impl` (`nightly_update.rs:70-86`, `minisign_verify`). A bad or missing signature rejects the index.
  - `scripts/nvk-release-index.mjs`: add a release to an index file, mark one withdrawn or urgent, and refuse a duplicate or lower version. P0-09b calls it from the release workflow.
- Keys: never request, read or print the Maintainer's key. Test fixtures may be signed once with a throwaway key made for the test, kept outside the repository and deleted afterwards, as `scripts/nightly-verify-harness` does (allowed by the Maintainer on 2026-12-24); only the fixture, its signature and the throwaway public key are committed, labelled as test data.
- Do not: edit the updater's upstream files.
- Acceptance: unit tests for step by step, skip withdrawn, jump to the newest urgent, nothing newer, platform missing, malformed index, bad signature; `pnpm test:rust`, `pnpm fmt:check`, `pnpm clippy:check` pass.

**Task 4b (P0-04b, L, Opus high, security review): the updater in the app.** Replaces the rest of the P0-04 brief in `backlog.md`.
- Goal: every update flow offers the release `selectNextRelease` chose, verifies what it downloads, shows only that release's notes, and reads "no release" as up to date.
- Do:
  - Route all flows through the index: the Tauri plugin (`UpdaterWindow.tsx:131-136`, and `check()` at `src/helpers/updater.ts:179`), Android (`:137-197`), Windows portable (`:226-261`), AppImage (`:262-302`). Desktop gets the chosen `latest.json` through a Rust command in `src-tauri/src/novikku/`, as `install_nightly_update` does with `updater_builder().endpoints(...)` (`nightly_update.rs:103-159`).
  - Verify the artifact signature in the three custom flows; today only the nightly path does (`UpdaterWindow.tsx:347`).
  - Notes: show only the offered release's notes, from the index. Today `fetchChangelogs` (`UpdaterWindow.tsx:419-439`) lists every `release-notes.json` entry newer than the running version, which on 0.1.0 is all of Readest's history, and "Already the latest version" (`:650`) never shows. "What's new" (`updater.ts:226-244`) and `release.yml:50` find no notes for 0.1.0.
  - "No release yet" (the request answers 404) is up to date: About shows "Error checking for updates" for 5 seconds today (`AboutWindow.tsx:108-111,205-207`). A newer version with no build for this platform is also up to date (`updater.ts:193-196` returns true and opens nothing).
  - Remove the "Check Update" link to Readest's App Store listing (`UpdaterWindow.tsx:626-635`) and hide the Play link (`:637-646`) until Novikku is listed.
  - Hide the nightly toggle (`ControlPanel.tsx:1015-1030`).
  - The index address and public key: `updater` in `tauri.novikku.conf.json` and one constant (`src/services/constants.ts:1100-1101`), as placeholders the Maintainer replaces, with a build check that fails while Readest's key is present. Give the updater module a marker string and register it in P0-05's flag table, so a channel with the updater off leaves it out.
  - Don't run `pnpm update-metadata`: `scripts/sync-release-notes.sh` replaces the release block of `/data/metainfo/appdata.xml`, markers included, with Readest's notes. Say in the report what replaces it.
  - If small, also: save the 24-hour timestamp after the check instead of before (`updater.ts:152-156`), and the AppImage download's missing `Accept` header (`UpdaterWindow.tsx:281`). Otherwise list them.
  - Hand to P0-09b in the report: the workflow steps the release needs (index step, where `latest.json` is written).
- Keys: the proof's test builds are signed with a throwaway key made for the test, kept outside the repository and deleted afterwards (allowed by the Maintainer). Never request, read or print the Maintainer's key; no private key is ever committed.
- Do not: touch workflows; change `tauri.conf.json`'s `deep-link`.
- Acceptance: tests for each flow choosing through the index and rejecting a bad signature; a written procedure in `/docs/novikku/`, run against a local test index, showing 0.1.0 → 0.1.1 → 0.1.2, a withdrawn skip and an urgent jump on macOS and the Android emulator. Launch the binary from the main checkout's `target` by its real path: through a worktree's symlink the updater fails before any request.

**Task P0-07 (L, Opus high, security review): identity.**
- Goal: nothing in a Novikku build claims Readest's links, schemes, OAuth clients, Apple team or pages.
- Read first: `upstream-services.md` §3 and the note "Not fully met until P0-07"; `apps/readest-app/AGENTS.md` "Novikku or Readest".
- Do:
  - **Scheme:** stop registering `readest://` (overlay `deep-link`; `AndroidManifest.xml:136-141,214-226`; `src-tauri/Info-ios.plist:78`; `gen/apple/Readest_iOS/Info.plist:230`). Parsing of `readest:` links inside the app (`src/utils/deeplink.ts:21-22`) and the sign-in redirect (`src/app/auth/page.tsx:42`, `safari_auth.rs:193`, `NativeBridgePlugin.swift:1112`) stay for Phase 6.
  - **App link:** remove `web.readest.com` (overlay; `AndroidManifest.xml:188-200`, the only `autoVerify` filter; `Readest_iOS.entitlements:9-12`). A `web.readest.com` link that reaches the app by any route is never fetched: today `useClipUrlIngress.ts:205-244` sends anything it doesn't recognise, `/o/book/{hash}` included, to the article clipper with no host check. Fix the Android fallback in `src/app/o/page.tsx:72`, which points at the dead web address.
  - **OAuth:** remove the redirect schemes `readest-onedrive`, `readest-dropbox` and Readest's Google client scheme from the overlay, `AndroidManifest.xml:150-168,233-259` and both plists (a second app claiming them could receive Readest's sign-in answers). Offer Google Drive, OneDrive and Dropbox only when our own client ID is set: the getters fall back to Readest's ID on an empty value (`buildGoogleDriveProvider.ts:30-49`, `buildOneDriveProvider.ts:28-31`, `dropboxOAuthConfig.ts:17-20`), and the Dropbox row has no gate at all (`IntegrationsPanel.tsx:946-960`). Cover the rows (`:874-960`), the `requestedSubPage` links (`:232-275`), `getEnabledFileSyncBackends` (`cloudSyncProvider.ts:77-88`), `connectors.ts:224-226` and the three callback pages. WebDAV, S3 and iCloud stay.
  - **Apple:** no Readest team ID in a file a build reads (`gen/apple/project.yml:19,193,236`, `tauri.conf.json:99`, the Xcode project); the value comes from a build setting and a simulator build needs none. Comment out the Apple sign-in entitlement (`Readest_iOS.entitlements:5-8`). The macOS build no longer embeds Readest's provisioning profile (`tauri.macos-nonestore.conf.json:6`); tell P0-09b which overlay the workflows pass.
  - **Links and keys:** remove the Terms and Privacy links to readest.com (`src/components/LegalLinks.tsx:12,20`, `src-tauri/src/macos/menu.rs:60`), as the Maintainer decided; they return when Novikku has its own page. The web build's page address (`src/app/layout.tsx:10,61`); comment out Readest's Stripe keys (`.env:13-14`).
  - **Discord stays as it is** (the Maintainer's decision): don't touch the toggle (`IntegrationsPanel.tsx:1032-1047`) or the ID (`discord_rpc.rs:7`); record in `upstream-services.md` that the inherited ID is kept on purpose.
  - Update the allow-list `src/__tests__/novikku/readest-hosts-allowlist.json` for every row this closes.
- Do not: touch workflows (give P0-09b the list: companion jobs, `SENTRY_ORG`/`SENTRY_PROJECT`); rename stored data, code symbols or in-app purchase IDs; edit `UpdaterWindow.tsx`.
- Tests: schemes and hosts absent from each registration file; a provider without our client ID is not offered and not built; a `web.readest.com` URL is not clipped. Upstream tests that assert `readest://` still parses stay green.
- Acceptance: the tests; unit suite, lint, marker lint, `pnpm fmt:check`, `pnpm clippy:check`, `pnpm test:rust`; the verifier's link checks on macOS, the Android emulator (`adb shell am start`, and no domain listed for verification) and the iOS simulator (`xcrun simctl openurl`).

**Task P0-09a (S, Sonnet medium, security review): workflows as decided.**
- Goal: a push to `main` runs only the workflows the Maintainer kept, and no workflow can publish something that contacts Readest.
- Do, each inside `# NVK` markers, by commenting out:
  - Triggers per D11: `docker-image` (push), `nix-build`, `nix-deps-check`, `nix-update-inputs`, `android-e2e` (schedule), `pr-gate`, `scorecard`, `vercel-merge`, and `/.github/dependabot.yml`. Keep `pull-request`, `codeql`, `docker-deps-check`, `try-appimage`; `nightly` and `upload-to-r2` stay manual and unused.
  - `release.yml`: switch off the four companion jobs (`build-koreader-plugin` `:169-213`, `build-calibre-plugin` `:215-240`, `build-crosspoint-plugin` `:242-276`, `build-browser-extension` `:278-308`) and the same job in `nightly.yml:543-601`. Nothing depends on them.
  - Secrets written straight into `run:` lines go through `env:` (`release.yml:505-506,519-520,542-544`; `nightly.yml`; `try-appimage.yml`; `docker-image.yml:117`). Apply the empty-secret guard from `release.yml:507-517` to `nightly.yml:224-225` and `try-appimage.yml:117-118`. Remove `readest` as Sentry organisation and project (`release.yml:521-522,558`, `nightly.yml:229-230,298`, `try-appimage.yml:122-123`): no upload without our own values.
  - Confirm the `gate` job of `pull-request.yml` (`:13-27`) passes for the Maintainer's own PR without an attribution line.
- Acceptance: a test under `src/__tests__/novikku/` reads the workflow files and fails if a disabled trigger or a companion job is live, or a secret is interpolated in a `run:` line; every file still parses as YAML; `pnpm nvk:markers` passes.

**Task P0-09b (M, Sonnet medium, security review): CI builds and the release workflow.**
- Goal: CI builds the four Phase 0 artifacts, and the release workflow publishes a Novikku release with its index entry.
- Do: jobs for the GitHub Android APK, the store-variant APK (updater off), an unsigned IPA and one macOS bundle, each built through `scripts/nvk-build-env.mjs` with the overlay and followed by `nvk-check-absent.mjs` and `nvk-check-built.mjs`. Adapt `release.yml`: our secrets only, the index step from P0-04b, `latest.json` written from the release being built instead of `releases/latest` (`:703-745,760-797`), the overlay P0-07 names for macOS, an IPA job. Unsigned or debug-signed builds when the signing secrets are absent.
- Acceptance: the jobs are green on the pushed integration branch (the Maintainer approved pushing this branch as a draft PR on 2026-12-24); the downloaded artifacts pass both checks; the store-variant APK has no updater module marker and no Sentry or PostHog key.

**Task P0-06 (M, Sonnet medium): extend `merge-upstream`.**
- Goal: after a merge the skill leaves Novikku's rules intact without anyone remembering them.
- Do, in `.claude/skills/merge-upstream/` and small scripts beside it:
  - New check steps: `pnpm nvk:markers`; the Readest-host scan and the switches test; `src/__tests__/novikku/i18n-keys.test.ts` for `novikku.json`; the version test.
  - Version: keep ours in `package.json` at the one-line conflict. Write `src/novikku/upstream.json` (Readest's version from upstream's `package.json` at the merged commit, and the commit) with a script, since no test can catch a correct merge that forgot it.
  - New workflows: a workflow that arrives with a push or schedule trigger has it commented out in markers on the merge branch and is listed for the Maintainer.
  - Tags: fetch upstream's tags into `refs/upstream-tags/*`, not `refs/tags/*`; set this up in `scripts/worktree-new.ts` (marked) and the skill's first step. Move the 113 upstream tags already in `refs/tags/`, only those that exist on `upstream`; any other tag, such as `backup/rebrand-before-rebase`, is left alone. Test the move in a scratch repository; the real one runs once in the dry run.
  - Notes in the skill: upstream's own `pnpm i18n:extract` rewrites all 34 `translation.json` files on an untouched tree, so never commit its output in a Novikku task; follow Readest's releases, not `upstream/main` (D9); the PR is merged with "Create a merge commit".
- Acceptance: tests for the upstream-record script and the tag move; `nvk-merger` runs the skill as a dry run against `upstream/main` on a throwaway branch and every new step runs; the branch is deleted afterwards.

**Task P0-10 (S, Sonnet medium): a contact in the OPDS User-Agent.**
- Goal: OPDS requests carry a contact, as Project Gutenberg's terms ask of OPDS apps.
- Do: `READEST_OPDS_USER_AGENT` (`src/services/constants.ts:1108`, today `'Novikku/1.0 (OPDS Browser)'`) gains the contact the Maintainer chose, the repository address: `(+https://github.com/novikku/novikku)`. It is used in nine places under `src/app/opds`, `src/app/api/opds` and `src/services/opds`; change the constant only. The catalogue list is not changed (D13).
- Acceptance: `src/__tests__/services/constants.test.ts:74,917-919` updated inside markers and passing; the verifier reads the header at a local echo server.

**Task P0-12 (S, Sonnet medium): the intermittent Read Aloud test.**
- Goal: know why `src/__tests__/services/tts-controller.test.ts:2507-2515` ("a step still waiting when the session closes loads nothing") failed once with `[2, 3]`, and stop it recurring.
- What is known: the test and `TTSController.ts` are upstream's, unchanged by us and by upstream since the merge base. A first reading says it is a race between real timers in the test, not a product fault: page 2's load takes a real 30 ms and `shutdown()` must run inside that window, so a stall of about 28 ms lets the queued step load page 3 (`TTSController.ts:2046-2062`, `:3594`).
- Do: reproduce it (the file in a loop under load, with the heavy-work lock). If the reading holds, make page 2's load a promise the test resolves after `shutdown()`, inside markers, and write three lines the Maintainer can send upstream themself. If it is a product fault, stop and report.
- Acceptance: the failure reproduced before and absent after over the same number of runs, with the counts; no test skipped or deleted.
