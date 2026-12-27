# Novikku decisions

Paths are relative to `apps/readest-app/` unless they start with `/`. `F/` is `packages/foliate-js/` (a git submodule of `readest/foliate-js`). Section numbers such as "3.6" without "§" refer to [prompt.md](prompt.md) Part B, the planning prompt. "§" refers to this plan, which is split over four files: §0–§2 and §5–§8 are in [plan.md](plan.md), §3 in [architecture.md](architecture.md), §4 (D1–D14) in [decisions.md](decisions.md) and §9 in [backlog.md](backlog.md). "NV" marks what nobody verified.

## Decided by the Maintainer

| Date | Decision | Affects |
|---|---|---|
| 2026-12-24 | First sources beside the built-in ones: LNReader plugins. Rules-only sources follow in the next phase. | Phases 2 and 3 |
| 2026-12-24 | Background work in the first usable release: jobs run while the app is open and catch up at launch. True background work comes later. | D6, Phase 5 |
| 2026-12-24 | Builds: set up this Mac for local builds and automated tests (iOS especially); use the second Mac through the `handoff-verify` skill; use CI when no emulator is needed or nothing waits on the result. | §7, P0-00 |
| 2026-12-24 | Apple account: the Maintainer will enrol later. Until then iOS ships as an unsigned IPA and macOS as an unsigned build. | Phase 0, App Store phase |
| 2026-12-24 | Keep all five OPDS catalogues Readest suggests (Project Gutenberg, Standard Ebooks, ManyBooks, Unglue.it, Fireside Folio), unchanged. | D13, P0-10 |
| 2026-12-24 | Android developer verification is the Maintainer's choice, not a requirement of the plan. Not decided yet. | §0 item 10, risk 12 |
| 2026-12-24 | Plan approved. | All |
| 2026-12-24 | D14 approved with two choices: F-Droid builds are reproducible, so the F-Droid copy carries our signature; IzzyOnDroid is skipped, and no request is sent to it. | D14, Phases 2 and 4, risk 10 |
| 2026-12-24 | D15 confirmed: upstream behaviour that Novikku switches off stays live behind a marked guard that reads a switch, where upstream's tests cover it. Addresses and keys are still commented out. | D15, every task that switches off upstream behaviour |
| 2026-12-24 | Nearby BookDrop is opt-in in Novikku: off until the user turns it on in Settings, so a first launch opens no listener on the local network and announces nothing. Upstream Readest has it on by default. | P0-14 (first recorded under P0-11) |
| 2026-12-24 | D11 approved as recommended: keep `pull-request`, `codeql`, `docker-deps-check` and `try-appimage`; switch off the Docker push on every commit, the three Nix workflows, the daily Android e2e schedule, `pr-gate`, `scorecard` and Dependabot; `nightly`, `upload-to-r2` and `vercel-merge` stay off. | D11, P0-09a |
| 2026-12-24 | D12 approved as written: mark the about 40 upstream files changed beyond a name swap, add the marker lint, and move our Tauri settings into `src-tauri/tauri.novikku.conf.json`. | D12, P0-02 |
| 2026-12-24 | Plan for the rest of Phase 0 approved: the order, the parallel groups and the briefs in [backlog.md](backlog.md). P0-04 and P0-09 are each split in two; P0-12, P0-13 and P0-14 are new. | Phase 0 |
| 2026-12-24 | The contact in the OPDS User-Agent is the repository address (`+https://github.com/novikku/novikku`). A mailbox can replace it when a takedown contact is published. | P0-10, D13 |
| 2026-12-24 | The update proof may use a throwaway key: generated for the test only, kept outside the repository and deleted afterwards. The Maintainer's own key is never involved, and no private key is committed. | P0-04a, P0-04b |
| 2026-12-24 | For the CI proof, the integration branch `nvk/phase0-rest` (not `main`) may be pushed to `novikku/novikku` as a draft PR once P0-09a is merged into it. | P0-09b |
| 2026-12-24 | The Chromium build the Playwright lane pins is not downloaded to this Mac. The scripted no-Readest-request session runs in CI only and is listed as not run locally. | P0-11, Phase 0 acceptance |
| 2026-12-24 | Discord presence stays as upstream has it, under the inherited application ID. | P0-07 |
| 2026-12-24 | The Terms and Privacy links to readest.com are removed. The Maintainer writes a privacy note before the public release, and the link returns pointing there. | P0-07 |
| 2026-12-24 | Agents may delete build output when disk runs short: the shared cargo `target` folder and the worktrees' `.next` and `out` caches, never a tracked file. Each deletion costs a rebuild. | Every task that builds; the wave checkpoints |
| 2026-12-24 | A published release does not push a Docker image until the server phase (`docker-image` is manual only). Decided by the orchestrator under D11's "until the server phase"; the Maintainer can reverse it. | D11, P0-09a |
| 2026-12-24 | The Hardcover connection is offered only with our own client ID, like Google Drive, OneDrive and Dropbox: it signs in through a client registered on Readest's own Hardcover account. Decided by the orchestrator as the same case the Maintainer already decided for the three sync providers; the Maintainer can reverse it. | P0-07 |
| 2026-12-24 | Beyond the P0-07 brief, accepted by the orchestrator and reversible: every `readest.com` address is refused wherever the app would fetch it (the clipper, the in-app browser, the web novel importer, feeds, catalogue downloads, server addresses), and the legal links component shows nothing, so Apple's standard licence link on iOS and macOS is gone until the App Store phase. | P0-07 |
| 2026-12-27 | Read Aloud's default voice is a system voice (the device's own speech engine). An online voice, such as Microsoft's Edge voices that Readest reads with by default, is used only after the user has chosen it, because it sends the book's text to that service. Found by the second native checkpoint. | P0-27; the privacy note |
| 2026-12-27 | Phase 0 approved as it stands on draft PR #5, with what was not shown listed in the proof record in [backlog.md](backlog.md). The approval merges nothing to `main` and releases nothing; each of those is a separate step the Maintainer asks for. | Phase 0; the release of 0.1.0 |

No decision in this file is open. What the Maintainer still has to do is in [plan.md](plan.md) §8, "Waiting on the Maintainer".

## How to record a decision

- A decision by the Maintainer gets a row in the table above, with the date.
- A design decision gets a "D" entry below with: options, choice, reason, and what would reverse it. Number new ones D15, D16 and so on. Never renumber.
- When a spike or new fact reverses a decision, keep the old entry, mark it "Reversed on <date>" with the reason, and add the new one.

## Design decisions (§4)

Each has the options considered, the choice, the reason, and what would reverse it. D1–D5 are confirmed or reversed by the Phase 1 spikes.

**D1. Book model (question 1).**
- Options: (A) keep rebuilding one EPUB as chapters arrive; (B) a fileless book like RSS feeds; (C) a normal book whose file is a small unchanging carrier, with chapters beside it.
- Choice: **C**.
- Reason: A changes the hash on every update, re-uploads the whole file, and cannot load lazily. B needs about 15 upstream special cases and does not reach other devices through the user's cloud (§2.2). C makes upstream treat the novel as an ordinary book for sync, backup, covers and deletion, and only the open path branches.
- Reverse if: the carrier confuses upstream features (share, send, search) more than the fileless special cases would cost. Then use B.

**D2. Stable positions (question 1).**
- Options: (P1) spine number = an append-only slot; (P2) save positions with a permanent chapter id and translate to spine numbers when a book's config is loaded or saved.
- Choice: **P2**, with chapters matched first by key, then by number and normalised title, so a site that changes its URLs does not orphan positions.
- Reason: P1 breaks when a source inserts or reorders chapters, and two unsynced devices can assign the same slot to different chapters. With P2 the reader always sees an ordinary spine in reading order, so every upstream consumer of CFIs keeps working, and removed chapters keep their notes.
- Reverse if: the spike finds more than about five places where positions cross between memory and storage. Then start with P1, whose saved form is compatible with P2 later.

**D3. Source runtime (question 2).**
- Options: extend `src/services/plugins/`; a same-origin worker with dangerous globals deleted; a hardened-JavaScript compartment; QuickJS in WebAssembly.
- Choice: **build beside the existing runtime; run untrusted code in QuickJS-WASM inside our engine worker.**
- Reason: the existing runtime is a closed dictionary contract that assumes trusted, bundled code, and it ships on iOS (§2.3). A worker or compartment still shares the app origin, where one escape reaches the network, storage and library files. An interpreter has no ambient access by construction, gives time and memory limits, and behaves the same on every webview.
- Cost: slower parsing than the native engine. Network rate limits dominate, but the spike measures it on a mid-range phone.
- Reverse if: a typical chapter takes more than about 2 seconds to parse there, or real plugins fail for engine reasons. Then use a hardened compartment with the network and storage globals removed.
- Rules: no file access, no cookies of other sites, no device identifiers, no direct network. Installs and updates record a hash; a version that adds a domain waits for approval; the previous version is kept.

**D4. Compatibility level (question 3).**
- LNReader: support every plugin that uses the standard helper set, which is 383 of 389 by static scan (§2.7). `fetchViaWebview` and AES-GCM follow later; `eval` is never offered.
- Legado, rules only (all platforms, per the iOS flag): the full rule language without JS, plus built-ins for `{{key}}`, `{{page}}`, page arithmetic and simple variables. A decorative field that needs JS is skipped. Static estimate: 39–50% of public sources (§2.11).
- Legado with JS (Android and desktop): an explicit host API of rule helpers, pure helpers and brokered network calls; no Java interop, files or remote scripts.
- Each source is labelled at import: works, works without some details, needs JS, or not supported.
- Hyoukan's limit (no async fetch, no cheerio) does not apply: QuickJS supports promises backed by host functions, and cheerio is pure JavaScript loaded inside the interpreter. Spike S1 proves it with three real plugins.

**D5. Fetching (question 4).**
- Choice: native fetch that shares the webview's cookies and real User-Agent; a per-source option to fetch through a hidden webview when a site rejects the native client.
- Reason: the cookie bridge already exists on every platform. FlareSolverr returns its own User-Agent, which the broker adopts for that host while those cookies are in use.
- Per platform: Android, iOS and desktop use `nvk_fetch`. Windows and Linux need the solver window made truly hidden. The web build has no sources.
- Logins: in the in-app browser; the source reuses that session. Custom headers come from the source and are checked by the broker.
- Reverse if: spike S6 shows the native client is rejected even with a valid session. Then webview fetch becomes the default for challenged hosts.

**D6. Background work (question 5).**
- Choice: one scheduler. MVP runs it only while the app is open. Phase 5 adds an Android WorkManager job that drives the engine bundle in a headless runner, and an iOS `BGAppRefreshTask` that runs built-in and rules sources in `JSContext`.
- Reason: no background mechanism exists today and all logic is webview JavaScript (§2.5). Keeping the engine free of DOM and Tauri imports is what makes the later step possible.

| Job | Android open / background / closed | iOS open / background / closed | Desktop open / minimised / closed |
|---|---|---|---|
| Chapter check | yes / Phase 5, within quotas / Phase 5 unless force-stopped | yes / Phase 5, about daily at best / no after force-quit | yes / yes / no |
| Chapter download | yes / Phase 5 with a notification / no | yes / Phase 5 if started by the user / no | yes / yes / no |
| Sync | yes / Phase 5 / Phase 5 | yes / Phase 5, opportunistic / no | yes / yes / no |
| Source updates | yes / Phase 5 / Phase 5 | not applicable (no downloaded code) | yes / yes / no |
| App update check | yes / Phase 5 / Phase 5 | notice only | yes / yes / no |

- Install without confirmation: Android can update itself silently on Android 12+ after the first approved install (Phase 5); otherwise the system dialog. Windows installs in passive mode but the app must exit. macOS and AppImage replace the app and relaunch. Linux deb and rpm ask for a password. iOS never.

**D7. Build flags and absence.**
- Choice: §3.8. Stub aliases plus a marker check on `out/` and on the unpacked app.
- Reason: 3.3 requires absence, Apple's 2.5.19 punishes dormant features, and an unset `NEXT_PUBLIC_*` value is not inlined (§2.3).

**D8. Updater (3.9).**
- Choice: §3.7.
- Reason: per-release `latest.json` files already exist; only choosing the release is new. Signing the index prevents a tampered index from pointing at an old signed build.
- Reverse if: GitHub raw hosting proves unreliable for the index. Then serve the same file from release assets.

**D9. Upstream (question 6).**
- Follow Readest's releases, not `upstream/main`: merge at each Readest release, and sooner for a security fix. Always merge before cutting a Novikku release.
- A merger agent runs `merge-upstream` on its own branch; a different agent reviews; the Maintainer merges the PR with "Create a merge commit".
- Limiting conflicts: new code in new folders, marked hooks, a marker lint, and no reformatting of upstream files.
- About screen: the merge skill writes `src/novikku/upstream.json` (`readest` version from upstream's `package.json` at the merged commit, and the commit). About shows "Based on Readest x.y.z".
- Version: `package.json` holds ours. The one-line conflict at each upstream bump is resolved to ours by the skill.
- Tags: ours stay `v0.1.0`, `v0.1.1`. Upstream's tags are fetched into `refs/upstream-tags/*` instead of `refs/tags/*`, set up by the worktree script, and a tag rule on `origin` lets only the Maintainer create `v*` tags. The first possible clash would have been v0.7.9.

**D10. Takedown risk (question 7).**
- The app repository ships no third-party source, repository address, source list or search for them, in code, docs, tests, issues or screenshots. Tests use our own fixtures and public-domain sites.
- We run, fund, link to and moderate no source repository or channel. Issues that name infringing sites are closed. A takedown contact is published.
- No revenue is tied to sources. Paid features are server-cost features only (3.5).
- Novikku Services lives in a separate private repository and account, stores no novel files, and never proxies source content.
- The solver is a separate, flagged, removable module. It contains no Cloudflare code, handles only the automatic check, never logins, paywalls or CAPTCHAs, and is described neutrally. Its extra risk is a possible anti-circumvention claim (unsettled law) and store refusals (Play, Flathub).
- Keep a mirror and the signing keys outside GitHub.
- For the lawyer: the Maintainer's exposure in their own country, given the Legado case.

**D11. GitHub Actions (question 8).** Approved by the Maintainer on 2026-12-24 as recommended.

| Workflow | Does | Trigger | Recommendation |
|---|---|---|---|
| `pull-request` | Lint, tests, builds | push, PR | **Keep.** Add our checks (markers, Readest hosts, flag builds) |
| `release` | Builds and publishes releases | release, manual | **Adapt** in Phase 0: our secrets, index step, no companion plugins, unsigned IPA job |
| `codeql` | Code scanning | push, PR, weekly | **Keep** |
| `docker-deps-check` | Checks Docker deps | PR (paths) | **Keep** while the self-host image stays |
| `docker-image` | Publishes `ghcr.io/novikku/novikku` | push, release | **Disable the push trigger** until the server phase; keep manual |
| `nix-build` | Nix package build | push | **Disable** until someone packages Novikku for Nix |
| `nix-deps-check` | Nix hash check | PR (paths) | **Disable** with `nix-build` |
| `nix-update-inputs` | Opens a weekly PR | schedule | **Disable** (it created the stray branch) |
| `android-e2e` | Emulator tests | daily, label | **Disable the schedule**; keep the label and manual run |
| `pr-gate` | Gate for outside PRs | `pull_request_target` | **Disable** now (fails at start-up); fix when outside PRs are accepted |
| `scorecard` | Publishes a security score | push, weekly | **Disable** until public launch |
| `nightly` | Nightly builds to Readest's storage | manual | **Keep off**; adapt later for our pre-releases |
| `upload-to-r2` | Uploads to Readest's storage | manual | **Keep off**, never run |
| `try-appimage` | Test AppImage | manual | **Keep** |
| `vercel-merge` | Web deploy | push | **Keep off** |
| Dependabot | Action version PRs | weekly | **Disable**; upstream's bumps arrive by merge |

Disabling means commenting out the trigger inside `# NVK` markers, as was done for the nightly schedule. For a new upstream workflow that runs on push or schedule, the merge skill comments out its trigger in the merge branch and lists it for decision.

**D12. Markers on existing rebrand changes (A2 question 6).** Approved by the Maintainer on 2026-12-24. Mark the roughly 40 upstream files changed beyond a name swap (§2.8). Move our Tauri settings (updater endpoint and key, deep-link lists) into `src-tauri/tauri.novikku.conf.json`, passed by `scripts/tauri.mjs` and CI, with a build check that fails if the built config still holds Readest's key. List other JSON edits in `upstream-services.md`.

**D13. Built-in sources (A2 question 2).**
- New built-in sources, shipped first: Project Gutenberg (OPDS), Wikisource through one adapter (Vietnamese, Chinese, French, English), Aozora Bunko, Wolne Lektury. The reviewed list lives in `/docs/novikku/sources/builtin.md` with the check date, and each work's rights are shown on its page (§2.12).
- **Decided by the Maintainer: keep all five catalogues Readest suggests** (Project Gutenberg, Standard Ebooks, ManyBooks, Unglue.it, Fireside Folio). `CatalogManager.tsx:62-98` stays as upstream has it, which also means no fork edit there. They remain suggestions the user adds, hidden on App Store builds as upstream already does.
- Notes to keep in the reviewed list, for later decisions only: Standard Ebooks' full feed needs the user's own patron login; ManyBooks' terms could not be read (bot check); Unglue.it's terms limit its service to personal, non-commercial use, which matters only if a paid App Store version shows it; Fireside Folio aggregates works with mixed rights.

**D14. FOSS and store order (A2 question 9).** Approved by the Maintainer on 2026-12-24.
- GitHub APK from Phase 0, with an Obtainium entry in the README.
- F-Droid submission after Phase 4, built reproducibly so our signature is used. The Maintainer chose reproducible builds, so GitHub and F-Droid builds share one signature and a user can move between them without backup and restore.
- IzzyOnDroid: skipped by the Maintainer's decision. No request is sent. The recommendation had been to ask once with full disclosure and expect no.
- Flathub: after Phase 4, if the Maintainer wants it, with a manifest and submission written by the Maintainer.

**D15. Switching off upstream behaviour: a switch, not a commented-out block, where upstream's tests cover it (2026-12-24, proposed by the orchestrator; confirmed by the Maintainer the same day).**
- Context: prompt 3.6 says to comment out upstream code that we switch off. P0-01 did that for Readest Cloud's default and for sign-in. Upstream's tests assert that behaviour, so 30 upstream test files needed 48 marked edits, 19 more tests failed in the CI browser lane, and several test names ended up contradicting their assertions. Every one of those edits is a future merge conflict.
- Options: (A) comment the code out and edit every upstream test that covered it; (B) leave upstream's code as it is and put one marked guard in front of it, reading a switch in `src/novikku/readestServices.ts`. The unit and browser test setups mock the switches on, so upstream's tests run untouched against upstream's behaviour, and Novikku's own tests under `src/__tests__/novikku/` cover what we ship, with the switches off.
- Choice: **B** where upstream's tests cover the behaviour. **A** stays the rule for data and addresses (hosts, keys, `.env`, workflow lines), where a switch would leave a live Readest address in the code.
- Reason: the reviewer prototyped B on P0-01: 45 of the 48 test edits, in 27 of 30 files, went away; the three left are the base-URL expectations. Upstream changes inside a guarded block merge cleanly, while a commented-out copy conflicts or goes stale. Nothing is deleted, which is what 3.6 protects.
- Cost: upstream's tests no longer describe what Novikku ships, so every switch needs a Novikku test for the off state, and a guard must not make the formatter re-indent a large upstream block.
- Reverse if: the Maintainer prefers the literal rule, or a switch turns out to hide a merge problem that a conflict would have shown. The commented-out version of P0-01 is kept as commit `9ee40aab6`.

**D16. The release index binds what it offers (2026-12-24, decided by the orchestrator after the P0-04a security review; the Maintainer can reverse it).**
- Context: D8 chose a signed index so that a tampered index cannot point at an old signed build. The review of P0-04a found the index alone does not achieve that. Each release's `latest.json` is not signed, and an artifact's signature covers only its bytes, so a replaced `latest.json` can name a new version while carrying an old signed artifact. An old index with its own valid signature could be served again, hiding newer releases or bringing back a withdrawn one. And nothing in the signed bytes said they were a release index, while the same key signs the update artifacts.
- Choice:
  - The signed index carries `kind` (`novikku-release-index`), a `serial` that only goes up, and for each platform the SHA-256 of that platform's update artifact beside the address of its `latest.json`.
  - The app checks the downloaded artifact against that hash and against its signature before it is made executable, launched or handed to an installer.
  - The app remembers the highest serial it has accepted, in a file kept by the native side and left out of sync and backups, and treats a lower one as a failed check. A build also carries a floor, the serial published when it was built.
  - Every failure of the request is a failed check, a 404 included. This replaces "no release yet reads as up to date" in the first P0-04b brief: a signed empty index is published before the first release, so "no release yet" is a valid empty list.
  - The native install command takes a version, not an address, and rebuilds the address itself. The update commands and permissions inherited from Readest that take an address or a key from the page are removed from Novikku builds.
- Reason: with these, someone who controls the network or the release files but not the Maintainer's key cannot install an older build as a newer one, cannot serve an index older than one the device has accepted, and cannot make a failed request read as up to date.
- What it does not stop (corrected on 2026-12-24 after the second security round; the first wording claimed more): the same index the device accepted last can be served again for as long as an attacker likes. Its serial is equal, so it is accepted, and the app reads "up to date" although a newer index has since withdrawn a release or added one. A new install has the same gap from its built-in floor onwards. No serial can detect this; only an expiry date in the signed index can, and that needs the index to be signed again on a schedule. **Decided by the Maintainer on 2026-12-25: no expiry for 0.1.0.** The app shows the date of the release list and never words an unchanged list as proof that nothing newer exists. An expiry can be added later as an extra field in the same format, which older apps ignore by a reading of the page-side parser (the native side was not checked for this); only versions from the one that adds it would enforce it. It would need the list to be signed again on a schedule, by hand or by a key kept in CI.
- What it does not stop, added on 2026-12-25 after the security reviews of the updater in the app (P0-04b):
  - **Loss of the stored list.** The app keeps the last accepted list with its signature and verifies it at every read. If it is missing, damaged or cannot be written, the build's floor applies, and any genuine list from that serial on is accepted, including one that still offers a release withdrawn later. Script running in the app's page can cause this by deleting the app's config folder. It cannot make the app accept a list that we did not sign, or one below the floor.
  - **An install without a click.** Script running in the main or update window, or in a window it opens under that name, can start the install of any release that the accepted list offers, and can pass over steps. It gets only a signed release that is newer than the app and not withdrawn. Granting commands to windows by their label is therefore not a barrier against script from a book; the barrier is that book script does not reach the page ("Allow JavaScript" is off by default and a restore cannot switch it on).
  - **The download page.** Where the app only tells of an update (deb, rpm, iOS), or after a failure, it links to our releases on GitHub. The app verifies nothing that is downloaded there by hand, so whoever controls the GitHub account controls it.
  - **Blocking.** Whoever controls the network can make every check or download fail. The app says so when asked, and shows when the last check succeeded.
- How it was built (P0-04b): index and signature are published as one file, `index.signed` (signature in the first line), so that a cache cannot pair a new index with an old signature; a stored list that is broken or forged counts as the build's floor rather than blocking updates (the first brief said to block; the security review showed that blocking protects nothing, since whoever can break the file can delete the folder).
- Cost: the Maintainer signs and publishes an empty index before any 0.1.0 build is used. A device that is new or long offline cannot tell that newer releases exist if every request fails; only an expiry date in the index could, and that needs scheduled re-signing, which is not chosen. The app shows when the last successful check was.
- Reverse if: the Maintainer prefers the simpler first design and accepts those three attacks, or GitHub's hosting makes the separate signature file unreliable (then publish index and signature as one file).

