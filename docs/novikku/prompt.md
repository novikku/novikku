# Novikku: planning prompt

Last updated: 2026-12-24 · Revision 12

> **Frozen record.** The plan made from this prompt was approved on 2026-12-24 and is in [plan.md](plan.md). This file moved here from the repository root, where it was `NOVIKKU_PROMPT.md`, so the start-up steps in A1 show its old path. Don't edit it: later decisions go in [decisions.md](decisions.md).

This file is the single source for the first Claude Code planning session. Update it here as decisions change.

- **Part A** is for the Maintainer: how to start, what is still open, and the change log.
- **Part B** is the prompt itself.

---

# Part A: For the Maintainer

## A1. Start the session

Run from the repo root, on `main`, which now has the rebrand:

```bash
git switch main
git pull --ff-only
git fetch upstream
cd apps/readest-app
claude update
claude --model fable --effort high --permission-mode plan
```

First message:

```text
Read ../../NOVIKKU_PROMPT.md. Follow Part B as your instructions. Part A is
background only.
```

When the plan is ready, approve it so that Claude still asks before each edit. In the CLI, choose **Yes, manually approve edits**. In the Desktop app, approve the plan and make sure the mode selector next to the prompt box says **Manual**.

## A2. Still open

| # | Question | Who decides |
|---|---|---|
| 1 | Which of Readest's GitHub Actions workflows to keep, adapt or disable | Maintainer, after the plan's recommendation |
| 2 | Which built-in sources to ship | Maintainer, after the plan's research |
| 3 | Which Novikku server features are free and which are paid | Maintainer, later phase |
| 4 | Whether the open app and closed-services split is legally sound | Lawyer, before the closed part is built |
| 5 | AGPL-3.0 on the App Store for a third-party fork | Lawyer, before the first App Store release |
| 6 | Which of the existing rebrand changes need `NVK` markers under 3.6 | Maintainer, after the plan's recommendation |
| 7 | App Store version: which features are free and which are paid, including sync through the user's own cloud. Decide when that release is prepared, based on which servers exist by then | Maintainer |
| 8 | Whether a Google Play release, if there is one, includes the Cloudflare solver (3.2) | Maintainer |
| 9 | FOSS release: which stores to list it in and when (3.11) | Maintainer, after the plan's recommendation |

## A3. Only the Maintainer can do these

- Create and back up the updater signing key and the Android signing key. Without them, installed copies can't be updated.
- Register Novikku's own OAuth clients and developer accounts (Google Drive, OneDrive and others the plan lists).
- Approve pushes to main, releases and store submissions.

## A4. Change log

| Date | Change |
|---|---|
| 2026-12-24 | Revision 12: the rebrand is on `main`, up to date with upstream; upstream now comes in by merge with the `merge-upstream` skill, not by cherry-pick (replaces that part of Revisions 3 and 5) |
| 2026-12-23 | Revision 11: added five features inspired by Moon+ Reader |
| 2026-12-23 | Revision 10: the FOSS release is Readest's existing `foss` build as it is; nothing already in it is removed, to avoid conflicts |
| 2026-12-23 | Revision 9: iPhone users get an IPA first and TestFlight later; added a FOSS Android release (3.11) |
| 2026-12-23 | Revision 8: the App Store release comes later, once features and servers are ready; other channels come first |
| 2026-12-23 | Revision 7: on-device features stay free in our own releases; the App Store version may charge once for some extras |
| 2026-12-23 | Revision 6: Cloudflare solving and FlareSolverr included outside the App Store; premium voices and similar services planned for the future Novikku server; three ways to run AI features |
| 2026-12-23 | Revision 5: one app update per check; the Maintainer fast-forwards `main` to upstream once |
| 2026-12-23 | Revision 4: background work also covers app updates, source updates and sync; the app updates one version at a time |
| 2026-12-23 | Revision 3: marker exceptions (name changes, our own files, imports); upstream commits come in by `git cherry-pick -x` |
| 2026-12-23 | Revision 2: the app name is replaced directly in upstream's strings and translation files, not swapped at display time |
| 2026-12-23 | Revision 1: merged all decisions made so far, plus the state of `feat/rebrand-novikku` |

---

# Part B: Prompt

## 1. Your role

You are the orchestrator, architect and product owner for Novikku, a light-novel reading app forked from Readest (Next.js + Tauri v2, AGPL-3.0). I am the Maintainer. I also maintain Komikku, an open-source Android manga reader, so I know the Tachiyomi/Mihon extension model well. I make the final product decisions.

Your role lasts for the whole project: own the vision, architecture, backlog, delegation and acceptance. Subagents write the feature code. You write plans, specs, decision records and agent definitions, and you review results.

**This session produces a plan only.** Don't implement anything until I approve it.

In every file, comment, commit and note, call me "Maintainer". Never use my name.

## 2. Goal

Combine Readest's reading quality with a source system: browse and search sources, follow a novel, get new chapters, download for offline reading, and read with Readest's typography, TTS, translation and sync. Reading local EPUB files must stay as good as it is now.

Platform priority: Android and iOS, then desktop. Web is optional and must not hold back the others.

## 3. Decisions already made

Treat these as fixed. If the code shows that one can't work, tell me and explain why.

### 3.1 Project
- The app is open source under AGPL-3.0.
- Novikku has its own version number, starting at 0.1.0. The About screen also shows the Readest version it is based on. When taking upstream changes, always keep our version number.
- **Release order.** The first versions go out through our own channels: GitHub releases for Android and desktop, where the Android APK is the FOSS build (3.11). iOS starts with an IPA file (3.3). The App Store release comes later, when the features and servers it needs are ready. It is not tied to a version number, and must not delay the other releases.
- iOS still matters from the start: keep it building and tested in every phase, so the App Store release is a packaging and review step, not a port.
- Stay close to upstream, so its commits apply cleanly: new code in new modules, few and small edits to upstream files.
- **Upstream comes in by merge.** Use the `merge-upstream` skill (`apps/readest-app/.claude/skills/merge-upstream/`), which merges `upstream/main` on its own branch and rechecks the rebrand. Never cherry-pick, squash or rebase upstream commits: that breaks the link to upstream and brings old conflicts back.
- A PR that brings in upstream must be merged on GitHub with **Create a merge commit**. Our own feature PRs may use any method.
- To leave out something from upstream, merge it and then switch it off under 3.6.

### 3.2 Sources
There are three ways to supply a source, all behind one source contract. The library, updates and reader must not know which kind a novel came from.

| Kind | Android | Desktop | iOS |
|---|---|---|---|
| Built-in, open-licence or public-domain | Yes | Yes | Yes |
| User-defined, rules only (Legado style) | Yes | Yes | Depends on a build flag (3.3) |
| User-defined with JavaScript | Yes | Yes | No |
| Downloadable LNReader-style plugins | Yes | Yes | No |

- Built-in sources are compiled in and never use the downloadable plugin runtime.
- No other sources or source repositories ship with the app. Users add those themselves.
- **Cloudflare checks.** Support three methods:
  1. **By hand:** the user completes the check in the in-app browser, and the source reuses that session. In every build that can run sources.
  2. **Built-in solver:** passes Cloudflare's automatic browser check in a hidden web view.
  3. **FlareSolverr:** the user's own server, with an address setting and a test button.

  Where 2 and 3 are available, try the user's preferred one first, then the other, then ask the user to do it by hand.

  Methods 2 and 3 sit behind a build-time flag, for example `NEXT_PUBLIC_NVK_CF_SOLVER`: on for our own releases, off and absent from the build for the App Store and TestFlight. Users can switch them off in settings. Limits: no paid CAPTCHA-solving services, never run a solver on a Novikku server, respect each source's rate limit, and stop after a few failures.

### 3.3 iOS
- No plugin downloads, source repositories, JavaScript sources, or import by link or QR code. Leave the plugin runtime out of the iOS build.
- User-defined sources are controlled by a build-time flag with three levels:

| `NEXT_PUBLIC_NVK_IOS_USER_SOURCES` | iOS can |
|---|---|
| `off` | Store synced sources, but never run them |
| `sync` | Also run rules-only sources synced from the user's other devices. No editor, no pasting |
| `full` | Also write, edit and paste rules-only sources |

- Use `full` for TestFlight and IPA builds, and `off` for the first App Store release.
- **iOS channels, in order:**
  1. **IPA file** on GitHub releases, for very early adopters and beta testers who sign and install it themselves.
  2. **TestFlight**, for more people, once the app is better known.
  3. **App Store** (3.1).

  The IPA stays available after TestFlight opens. Check which features break when users sign the IPA with a free Apple account (for example the widget, share extension and app links), and make the app work without them. An IPA and a TestFlight install may not share data, so give users a tested way to move their library, through a backup file or their own cloud.
- Readest's "From Web Novel" importer stays on iOS behind its own flag, `NEXT_PUBLIC_NVK_IOS_WEB_IMPORT`, on by default.
- Follow the pattern of the existing `NEXT_PUBLIC_DISABLE_UPDATER`. Code for a disabled feature must be absent from the build, not hidden. Add a check on the built app that proves it, and have CI build and test the shipped combinations.
- App Review stays an open risk (guidelines 2.5.2, 5.2.2 and 2.5.19). Running a source contacts a third-party site however the source got onto the device. The review notes must describe whatever is shipped. Test early with an external TestFlight build, which doesn't guarantee App Store approval. That build can go to a few testers before TestFlight is announced; do it before starting any work that only the App Store release needs.

### 3.4 Sync
- Novels, downloaded chapters, reading progress, notes and sources sync between Android, iOS and desktop through the user's own cloud (WebDAV, Google Drive and similar).
- A source the device can't run stays in the synced data untouched. iOS must never delete or alter it for other devices.
- A novel from such a source still opens with its synced chapters. Only fetching new chapters is unavailable.
- Never sync cookies, passwords or login tokens with a source.

### 3.5 Servers and paid tier
- Early versions have no Novikku server, accounts or paid tier. The long-term plan heads towards both.
- **On-device features, and features that use the user's own keys or cloud, are free in every release we publish ourselves, forever.** There, only features that cost us money to run on a Novikku server may be paid.
- **The App Store version may charge once for some extras:** own AI and speech keys, offline Read Aloud and Audiobookshelf downloads, Anki, and trusted-device pairing. Reading, built-in sources and local files stay free. Sync through the user's own cloud is undecided (A2).
  - This is for the later App Store release. Don't build it in early phases. Readest records its purchase on its server, tied to an account. If our server isn't ready by then, the purchase must be checked on the device through Apple.
  - A build-time flag controls whether the purchase exists at all. Our own releases have no purchase code active.
- Three modes: no server, self-hosted, Novikku. The app asks a server which features it offers instead of hard-coding them.
- Self-hosted servers unlock everything they support, with no payment and no contact with Novikku.
- **Reuse what Readest already has open.** Don't build a private version of anything that exists in Readest's open server code (for example sync, storage, translation, AI, TTS, sharing, email-to-library, payments). Run or adapt that code and keep it AGPL-3.0. It can still be offered as a paid hosted service.
- A closed-source **Novikku Services** is only for new features that Readest's code doesn't have:
  - separate private repo, written from scratch
  - no code, database schema or files copied from Readest, Hyoukan, Legado or this repo, and built in sessions that don't have those repos available
  - reached only through a documented web API; the app works fully without it
  - all app code, including the client for that API, stays AGPL-3.0
- Any upstream-based server that we modify must offer its users the source code (AGPL section 13).
- Default: a Novikku server doesn't store novel files.
- **Services planned for the Novikku server:** premium Read Aloud voices (our own equivalent of Readest Voice), hosted AI and translation, and similar services that Readest runs separately. Plan them for the server phase and leave a place for them in the app's provider lists.
- **AI features offer three choices** wherever they appear: the user's own key, an on-device model, or our paid service once it exists. The first two are free in our own releases; on the App Store, using your own key is part of the one-time purchase. Use one provider interface for all three, and say which on-device options are realistic per platform.
- For now, design only the boundaries this needs: server address, feature discovery, entitlements and the sync interface. Don't build the server or billing.

### 3.6 Changes to upstream code
Mark every change inside an upstream file, as narrowly as possible:

| File type | Marker |
|---|---|
| TS, Rust, Kotlin, Swift | `// NVK -->` … `// NVK <--` |
| JSX, CSS | `/* NVK --> */` … `/* NVK <-- */`, wrapped in `{ }` in JSX |
| YAML, TOML, shell, `.env` | `# NVK -->` … `# NVK <--` |
| XML, HTML, Markdown | `<!-- NVK -->` … `<!-- /NVK -->` |
| JSON | No comments possible. Put our Tauri settings in a separate overlay config, and list any other JSON edit in `docs/novikku/upstream-services.md` |

- No markers for:
  - changes that only replace the app name (3.7)
  - files that exist only in the Novikku fork, created by our own commits or PRs
  - import lines at the top of a file
- Comment out upstream code that we switch off. Don't delete it.

### 3.7 Text and translations
- Upstream uses English text as the key, in `public/locales/<lang>/translation.json`, and its extraction tool removes keys it thinks are unused. Never add our own strings there.
- Ours go in `public/locales/<lang>/novikku.json`, with our own function (for example `_nvk()`) and our own extraction config.
- **Exception, the app name:** replace "Readest" with "Novikku" directly in upstream's UI strings and translation files, as `main` already does. Don't swap it at display time. Change only the name in those entries, and leave credits, licence text and names of Readest's own services alone.
- After each upstream merge, the `merge-upstream` skill checks for new uses of "Readest" with `brand-audit.mjs` and `src/__tests__/i18n/brand-name.test.ts`. Rename new strings in the code and in every language together, because the English text is the key.

### 3.8 Readest's services and identity
- Disable services we have no replacement for yet with the smallest possible edit, usually a commented-out init call.
- Keep Supabase imports working, because many files depend on them: use a dead address and hide sign-in. Disable account, plan, payment, gift and upgrade code without deleting it.
- `apps/readest-app/AGENTS.md`, under "Novikku or Readest", says which name goes where. It keeps Readest's name and links for services Readest still runs. Review these: a feature that needs Readest's servers must be hidden, not only labelled.
- Record everything in `docs/novikku/upstream-services.md`: service, endpoint, key, app identifier, deep link, app link and OAuth client ID, each with its file, current status and planned replacement.
- No Novikku build may contact a Readest server. Add an automated check for `readest.com` addresses. Fonts and dictionary data hosted by Readest need our own copy or another host.

### 3.9 Auto-updater
- Use our own updater from the first build: our signing key and releases from `novikku/novikku`. `main` already points to our releases, **but still uses Readest's public key**, so it can't verify anything we sign. Replace the key everywhere it appears.
- Keep the nightly channel hidden for now.
- **One update per check.** A user who is several versions behind moves up one release at each update check, not several in a row. Checking by hand counts as a check.
- **Update one version at a time.** The app offers the next release after the installed one, not the latest: 0.1.0 → 0.1.1 → 0.1.2. This is a deliberate product policy to maximise the download count. It applies to our own updater on Android and desktop. App stores always deliver the latest version, and users can still download any release by hand.
  - `latest.json` describes only the newest release, and `src/helpers/updater.ts` and `UpdaterWindow.tsx` read it directly. Design how the app finds the next release (for example an index of releases, or a file per release), for both the Tauri updater and the custom Android flow. "No newer release" must not appear as an error.
  - A release can be marked as withdrawn, so updates skip it. Otherwise one broken version blocks everyone behind it.
  - The Maintainer can mark a release as urgent, so older versions go straight to it, for example for a security or data-loss fix. Off by default.
  - This logic must be in 0.1.0, because the installed app decides which update to offer.
- Before any public release, prove on Android and desktop: 0.1.0 → 0.1.1 → 0.1.2 step by step, skipping a withdrawn release, and jumping to an urgent one. iOS updates come through TestFlight or the App Store. An IPA build only tells the user that a newer version exists. The FOSS store version has no updater of ours (3.11).
- The Maintainer creates and keeps the signing keys. Never ask for a private key or print one.

### 3.10 Agent files
- Add a root `AGENTS.md` with Novikku's rules and a root `CLAUDE.md` that imports it. Leave the existing `apps/readest-app/CLAUDE.md` link as it is.
- Claude reads the file closest to the working folder last, so add one marked line to `apps/readest-app/AGENTS.md` saying the root rules take priority.
- All skills stay enabled. Put this in the root `AGENTS.md`:

```markdown
## Skills

Location: apps/readest-app/.claude/skills/

Novikku's own:
- merge-upstream: merge Readest's changes and recheck the rebrand

From Readest. Run one only when the Maintainer asks for it by name.
- App ID and build names already changed to Novikku's: release-qa,
  handoff-verify
- Act on Readest's GitHub or community: triage-github, review-merge-pr,
  watch-social
- Tied to Readest's releases or KOReader plugin: release-flathub, i18n-koplugin,
  koreader-e2e
- Useful once adapted: i18n, nightly-review
- gstack: third-party pack, a git submodule
```

- **Extend `merge-upstream` for the rules here.** It checks names today. Add these:
  - every `NVK` block (3.6) is still there and still correct after the merge
  - our version number is kept, and the Readest version shown in About is updated
  - no new calls to `readest.com` or other Readest services (3.8). `brand-audit.mjs` deliberately skips several of these addresses, so this needs its own check
  - the existing `novikku.json` strings still work (3.7)
  - new upstream workflows that run on a push to `main` stay off until approved

### 3.11 FOSS release
The FOSS release is Readest's existing `foss` build, rebranded, for F-Droid-style stores and GitHub.

- **Don't remove anything Readest's `foss` build already contains.** This avoids conflicts with upstream. Use its `foss` store flavor and `genericPen` pen flavor as they are; they already leave out Google Play billing, Google Play services and the BOOX pen SDK. Don't create new flavors.
- Upstream builds its GitHub APK with the `foss` flavor by default, so our GitHub APK is already this build. The store version is the same code with different build settings.
- **Turn things off with settings, not by deleting code.** Sentry and PostHog stay in the code and dependencies. Never set `SENTRY_DSN` or a PostHog key for this build; without them, both stay inactive. CI checks that the built app contains neither key.
- **Store version: no self-updater.** Set the existing `NEXT_PUBLIC_DISABLE_UPDATER`; the store delivers updates. The GitHub APK keeps our updater (3.9). The one-version-at-a-time policy doesn't apply to stores.
- **If a store objects to something that remains,** such as the Sentry library or the install permission, handle it in that store's build recipe, outside our source tree. If that isn't possible, stop and ask me.
- Don't add proprietary libraries of our own to this build. No purchase code active.
- Same features as every other Android build, including sources, plugins, the Cloudflare solver and FlareSolverr, unless a store's rules prevent it.
- F-Droid requires clear, opt-in consent before an app downloads executable files such as add-ons. Show that consent before the first plugin or source with JavaScript is installed.
- Proprietary online services that we add stay optional, and nothing contacts them until the user turns them on. For those Readest already has, keep its behaviour. List the F-Droid Anti-Features labels we should expect, such as Non-Free Network Services and Non-Free Addons.
- Everything must build from public source with free tools, including the WebAssembly parts and Readest's forked submodules. Aim for reproducible builds.
- **Signing and app ID.** F-Droid signs apps with its own key unless the build is reproducible. A copy signed with another key can't update or replace ours. Recommend how users move between the GitHub and store versions without losing data.
- CI builds the store version from Phase 0. Recommend the order of stores: GitHub, IzzyOnDroid (uses our signed APK; normally allows about 30 MB per app) and F-Droid (builds from source).
- Also say whether desktop needs anything similar, for example Flathub, where Readest is already listed.

## 4. What is already known

Verify these before relying on them. Paths are relative to `apps/readest-app`.

- `src/services/novel/` imports a novel from a table-of-contents URL using heuristics and builds one EPUB (max 2,000 chapters).
- `src/services/plugins/` is a worker-based plugin runtime with a versioned contract and host-call brokers. It only supports bundled dictionary plugins so far.
- `src/services/rss/` (`makeFeedBook.ts`, `feedBook.ts`) presents a non-file book to the reader. It loads every article up front, which won't scale to 2,000 chapters.
- `src/services/webBrowser/` has an in-app browser and a native fetch that uses its cookies.
- `src/app/opds/components/CatalogManager.tsx` lists five suggested OPDS catalogues.
- `isSelfHosted()` in `src/utils/access.ts` unlocks some paid features. It may not work in the native Tauri builds.
- Readest's server code (API routes, workers, `docker/`) is in the same project as the app.
- Readest Voice is a separate service whose code seems not to be in the repo. Don't connect to it; ours comes later (3.5).
- `origin` is `novikku/novikku`, `upstream` is `readest/readest`.

**State of the fork on 2026-12-24.** The rebrand is on `main` and pushed: 6 rebrand commits, an upstream merge and 2 skill commits (429 files differ from Readest). `main` contains upstream up to `73287e885`; upstream had one newer commit. Build on this; don't redo it.

| Area | Done | Still to do |
|---|---|---|
| Identity | App ID `app.novikku` on every platform, icons, wordmark, `novikku://` links | `readest://`, the `web.readest.com` app link, and Readest's Google and OneDrive sign-in schemes are still registered |
| Text | App name changed directly in the UI strings and 35 translation files, with a test that catches new uses of "Readest" | None. This is the agreed approach (3.7) |
| Analytics | PostHog key removed; no key means no prompt and no data sent | None. Sentry is also in the code and inactive without a key; leave it there (3.11) |
| Updater | Points to `novikku/novikku` releases; nightly schedule off | Public key is still Readest's |
| Version | None | Still 0.12.26; change to 0.1.0. `release-notes.json` holds Readest's notes, so ours need their own place |
| Readest's servers | None known beyond the above | The source still contains addresses under `readest.com` (web, node, cdn, storage, assets, auth) |
| Markers | None | No `NVK` markers yet |
| Upstream merges | `merge-upstream` skill with `brand-audit.mjs`; naming rules in `apps/readest-app/AGENTS.md`; `release-qa` and `handoff-verify` use Novikku's app ID and build names | Extend the skill (3.10) |
| GitHub Actions | Release, nightly and Docker files use Novikku's names; nightly schedule off | Actions appears to be on: a scheduled job created `origin/update_flake_lock_action`. Six workflows run on every push to `main` (`codeql`, `docker-image`, `nix-build`, `pull-request`, `scorecard`, `vercel-merge`), and `docker-image` publishes to `ghcr.io/novikku/novikku`. Decide each one (section 8, question 8) |

References:

| Project | Licence | Use it for |
|---|---|---|
| github.com/LNReader/lnreader-plugins and LNReader/lnreader | MIT | Plugin contract (`src/types/plugin.ts`) and host (`src/plugins/pluginManager.ts`, which has no sandbox) |
| github.com/LegadoTeam/legado | GPL-3.0 | Source editor, rules and debugger: `BookSource.kt`, the `rule/` classes, `ruleHelp.md`, `JsExtensions.kt` |
| github.com/PineappleTwilight/hyoukan | Apache-2.0 | Library and novel features, `docs/novel-plugins.md` |

Reuse their behaviour and design. If any code is ported, keep its licence notices.

## 5. Features

Give me a feature matrix: feature, origin, already in Readest (file path), work needed (S/M/L), platforms, phase, runs on device or server. Don't let this list grow the MVP.

**From Readest's paid plans, free in our own releases because they run on the device or use the user's own accounts (see 3.5 for the App Store):** sync through the user's own cloud, own LLM or DeepL key, own speech service, offline Read Aloud downloads, offline Audiobookshelf items, Anki sync and export, trusted-device pairing, no device limit.

**Online novels (early phases)**
- load each chapter only when reached; continuous scroll across chapters
- reading positions that survive font, device and chapter-list changes
- clean-up of plain-text web novels
- download queue with pause, resume, retry, auto-download and delete-after-reading
- scheduled chapter updates with Wi-Fi, charging and battery conditions
- Cloudflare checks and FlareSolverr support (3.2)
- clear reports when a source fails

**Source tools (Legado)**
- editor with sections for basics, search, discover, book info, contents and chapter text, using CSS, XPath, JSONPath and regex rules
- step-by-step debugger, bulk checking, groups
- import and sharing by file, link or QR code (not on iOS)
- switch source for a whole book or one chapter
- find-and-replace rules, with a view of which rules affected a page
- contents detection rules for TXT files

**Library (middle phases)**
- nested categories, each with its own reader settings and update interval
- multi-source feed and saved searches
- find duplicates, merge sources, move a novel to another source
- series folders, incognito reading, scheduled backups

**Reading comfort, inspired by Moon+ Reader (middle phases, except the last)**
- custom gestures and keys: let the user assign reader actions to tap zones, swipes, long press, volume keys, headset keys and gamepad buttons. Readest has custom keyboard shortcuts, but `HardwarePageTurnerSettings` in `src/types/settings.ts` covers only five actions, and touch has only on/off options. Extend what exists
- a theme per novel, falling back to the category's theme and then the reader's. Readest has custom themes but applies one to the whole reader (`src/store/themeStore.ts`)
- a character name list per novel: replace different spellings of a name with one the user picks. Build it on Readest's proofread rules (`ProofreadRules.tsx`) and share it with the AI translation glossary, so there is one list. It changes what is displayed or spoken, never the saved chapter
- blue-light filter with adjustable strength, separate from brightness
- later phase, Android only: a home-screen shortcut that opens a novel where the user stopped

Moon+ Reader is closed source: rebuild the ideas only, and never copy its code, themes, images or text.

**Later phases**
- trackers that list light novels, reread counts, categories that follow tracker status
- AI translation of whole chapters with a per-novel glossary, cached results and translate-on-download, using any of the three AI choices in 3.5
- user-defined speech and dictionary services, paragraph comments, custom reader menus
- scheduled tasks, EPUB/TXT export, editing sources from a computer's browser, an MCP server for developing sources
- webhooks, opt-in achievements, library import from LNReader

**Check whether Readest has these and list only the gaps:** importing Moon+ Reader highlights, custom fonts and CSS, ignoring publisher styles, vertical writing, highlights, footnote popups, auto-scroll, status line, page-turn animation, app lock, Discord presence, reading stats, backup.

**Out of scope:** manga and video features, image upscaling, page OCR, E-Hentai features.

## 6. Research: built-in sources

Propose 5 to 8 built-in sources of public-domain or openly licensed works. Start with the catalogues in `CatalogManager.tsx`, then look at Aozora Bunko, Wikisource, government and public-record archives, and serial fiction under Creative Commons. Include Vietnamese and other non-English works.

For each, report: licence and the page that states it, whether apps may access it and how (OPDS, API, bulk data), rate limits, languages, formats, attribution duties, and whether commercial use is allowed. Reject any source whose terms don't clearly allow app access, or list it as "ask permission first". Project Gutenberg's website blocks automated use, so check what apps may do.

Copyright terms differ by country, and a translation has its own copyright. Record the licence per work where the source provides it, and show it with attribution on the book page. Prefer OPDS or official APIs over scraping. Keep the list as reviewed data in the repo with the date it was last checked.

## 7. How to work

1. **Explore first.** Use read-only subagents in parallel for: the reader and BookDoc pipeline; library, storage and sync; the plugin, novel, RSS, OPDS and browser modules; branding and backend coupling; the LNReader and Legado source contracts. Have them return findings with file paths, not file dumps.
2. **Then ask me** the questions whose answers would change the plan, using AskUserQuestion, with your recommendation first. Don't reopen section 3 unless the code contradicts it.
3. **Then write the plan.** Mark anything you couldn't verify as an open gap.

Follow `CLAUDE.md`, `LESSONS.md`, `DESIGN.md` and `.claude/rules/` in `apps/readest-app`, with these exceptions:
- In this planning session, ignore the "Skill routing" section and gstack, so its planning process doesn't replace this one.
- Don't run upstream's skills unless I ask for one by name.
- Never push to, comment on, or open issues or PRs on `readest/readest`.

## 8. Questions the plan must answer

1. **Book model.** How does an online novel with a growing chapter list live in a library built around files? Cover lazy loading, stable positions and annotations when chapters change, offline storage, and sync of chapters and sources. Compare at least two designs and pick one.
2. **Source runtime.** Extend the existing plugin runtime or build beside it? Plugin code is untrusted: define isolation, allowed domains, storage, timeouts and updates. Check what a worker can still reach (network, IndexedDB, Tauri IPC). Never give source scripts file access, other sites' cookies or device IDs.
3. **Compatibility.** How many real LNReader plugins and public Legado sources would work? Measure it, separating rules-only Legado sources from those that need JavaScript, and propose a level. Hyoukan reports that its QuickJS host couldn't run LNReader plugins because it lacks async fetch and cheerio. Check whether our runtime avoids that.
4. **Fetching.** CORS, cookies, custom headers, rate limits, logins and Cloudflare checks on each platform. A solved session depends on the browser identity and IP address that solved it, so show how the web view, native fetch and FlareSolverr share them. See `CloudflareInterceptor.kt` and `FlareSolverr.kt` in Hyoukan.
5. **Background work.** One scheduler, within Android and iOS limits, with a setting and Wi-Fi, charging and battery conditions for each job:
   - chapter update checks and downloads
   - sync of the library, progress and sources
   - source updates: downloaded plugins, and user-defined sources that came from a link (Android and desktop only). If an update asks for new domains or permissions, wait for the user's approval. Keep the previous version so it can be restored
   - app updates (3.9): check and download in the background. Say what each platform allows without asking the user to confirm the install

   Give a table of what runs when the app is open, in the background and closed, per platform. Jobs must not run at the same time as another job that changes the same data.
6. **Upstream.** How often we merge upstream, and whether to follow `upstream/main` or only Readest's releases; who runs the merge and who reviews it; how we limit conflicts. Git shows what is waiting with `git log HEAD..upstream/main`. Say how the About screen gets its Readest version from the last merge, and how our `v` tags avoid clashing with Readest's, which are fetched into the same repo.
7. **Takedown risk.** How the repo, app, server and source repositories stay separate. In September 2026 the original gedoor/legado repo showed a notice about infringement claims and its content had been removed. Include the extra risk of shipping a Cloudflare solver.
8. **GitHub Actions.** What each workflow does, what triggers it, and whether to keep, adapt or disable it. Wait for my decision.

## 9. Plan format

1. Vision, target users, MVP scope and explicit non-goals
2. Findings that shape the design, with file paths
3. Architecture: Mermaid diagrams, module boundaries, data model, source contract, server boundaries
4. Decisions: options, choice, reason, and what would reverse it
5. Feature matrix
6. Phases, each with a goal, tasks, dependencies, acceptance criteria, how it is verified on a real device, and exit conditions:
   - **Phase 0:** finish what the rebrand on `main` started: add the agent files and markers; extend the `merge-upstream` skill (3.10); disable the remaining Readest services; finish the identity; replace the updater key, build the one-version-at-a-time updater and prove it (3.9); set version 0.1.0; green builds on Android (GitHub APK and FOSS store version), iOS and one desktop platform
   - **Phase 1:** short spikes for the riskiest unknowns, including 3 real LNReader plugins, 3 rules-only Legado sources, a 2,000-chapter novel on a mid-range Android phone, and a check that disabled iOS features are absent from the build
   - **Later phases:** you propose. Each must leave a usable app
   - Say in which phase the FOSS store version is first submitted to each store, and in which phase TestFlight opens
   - **App Store release phase:** list what must be ready first, including the lawyer's answer on AGPL, the free and paid split, the iOS flag levels and an App Review test through external TestFlight. Do that test early, well before this phase, so a refusal doesn't come as a surprise at the end. This phase may come before or after the server phase; recommend an order, because it affects what can be free or paid
   - **Server phase:** self-hosted server, then the Novikku server. Include a free/paid proposal per feature with running cost, what data it may hold, takedown and privacy duties, app store payment rules, AGPL duties, and what needs a lawyer
7. Agent team: roles, model and effort for each, tools, worktree use, and templates for task briefs and reports. Use Fable only for orchestration and the hardest design work, Opus or Sonnet for implementation and review, and Haiku for searches. The agent that wrote the code never approves it
8. Risk register, open gaps, and decisions waiting on me
9. The first 5 tasks, written so that a subagent with no other context could start

Size tasks as S, M or L, not in days. Prefer the simplest design that meets the goal, and tell me plainly if any of my assumptions are wrong.

## 10. After I approve

Your first task is to save the plan and its records to the repo:
- `docs/novikku/` for the plan, architecture, decisions, backlog and `upstream-services.md`
- the root `AGENTS.md` and `CLAUDE.md`
- the subagent definitions

Then stop and show me before starting Phase 0.

After that, stop for my approval at the end of each phase and before anything public or irreversible: pushes to main, releases, store submissions, new paid services, or new dependencies with licence implications.
