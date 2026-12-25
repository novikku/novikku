---
name: merge-upstream
description: >
  Merge Readest's latest release into Novikku: resolve the conflicts, keep
  Novikku's version and record Readest's, rename whatever the new code still
  calls Readest, then check that Novikku's rules still hold. Use when asked to
  "merge upstream", "sync with Readest", "pull in Readest's changes" or "update
  the fork", when a merge from upstream is stopped on conflicts, and when asked
  to check the rebrand or look for leftover Readest names.
user_invocable: true
---

# Merge Readest into Novikku

Novikku is a fork of [readest/readest](https://github.com/readest/readest).
Most of a merge goes through without conflicts, and that is where it breaks:
git happily merges a new string that calls the app Readest, an icon with
Readest's book on it, a workflow that publishes on every push, or a call to a
server Readest runs.

The root `AGENTS.md` wins over anything here. "Novikku or Readest" in
`apps/readest-app/AGENTS.md` says which name goes where.

`upstream` is read-only: never push to it, and never open or comment on
anything under `readest/*`. Give every `gh` command `--repo novikku/novikku`.

Do the steps in order. Commands run from the repository root unless a step says
`apps/readest-app`. Where they say `$TARGET` or `$BASE`, write the value out:
shell variables don't last from one command to the next.

For a check without a merge, go to [Audit](#5-audit-the-rebrand) and run the
script with `--all`.

## 1. Prepare

First keep Readest's tags out of `refs/tags/`, which is for ours. Do this before
any fetch from `upstream`:

```bash
git remote get-url upstream         # https://github.com/readest/readest
# Stop if `upstream` is another address, and tell the Maintainer.
node apps/readest-app/scripts/nvk-upstream-tags.mjs --move
```

It makes `git fetch upstream` write tags to `refs/upstream-tags/`, and moves
any of Readest's still in `refs/tags/`. Expected: `moved N tag(s), left M`; a
second run moves 0. A tag it reports as having another object on `upstream` is
left alone: tell the Maintainer. If `upstream` can't be reached it moves
nothing and fails. Never run `git fetch --tags upstream`.

```bash
git status -sb                      # note the branch and any uncommitted work
git fetch origin && git fetch --no-recurse-submodules upstream   # recursing fails: `not our ref`
git for-each-ref --sort=-version:refname --format='%(refname)' 'refs/upstream-tags/v*' | head -5
cat apps/readest-app/src/novikku/upstream.json     # what we are based on
```

**Follow Readest's releases, not `upstream/main`** (decision D9). `$TARGET` is
the newest release tag, such as `refs/upstream-tags/v1.2.3` (skip
pre-releases). Use another commit only when the Maintainer asks, or for a
security fix that no release holds yet.

```bash
git merge-base --is-ancestor $TARGET HEAD && echo "nothing new"
git log --oneline HEAD..$TARGET
git merge-tree --write-tree --name-only HEAD $TARGET   # conflicts, without touching a file
```

- A merge already in progress (`MERGE_HEAD` exists): keep the work in it and
  start at step 3. `$OURS` is `HEAD`.
- Uncommitted changes that aren't yours: leave them. If the merge touches the
  same files, git refuses; ask the Maintainer rather than stashing.
- If `main` is behind `origin/main`, update it first, or say why you can't.
- Nothing new: say so and stop.

Skim the incoming commits and tell the Maintainer in a few lines what is coming,
and which commits touch things the fork owns: app identity, icons, links,
native launch code, release workflows, and the files under
[Read with care](#read-with-care).

## 2. Merge

Work on a branch of its own, so `main` stays good until the checks pass. It
starts at `main`, or at the branch your brief names. If you were given a worktree
and a branch, use them. Write down `git rev-parse HEAD` from that branch before
merging: it is `$OURS`.

```bash
git switch -c merge/upstream-$(date +%F) main   # or the brief's branch; skip if on the merge branch
git -c rerere.enabled=false -c merge.conflictStyle=zdiff3 merge --no-ff --no-commit "$TARGET^{commit}"
git diff --cached --raw HEAD | awk '$2=="160000"{print $NF}' | xargs -r git submodule update --init --
```

Take upstream's submodule commits as they are.

`rerere` is on in this repository, and would silently replay a resolution from an
abandoned or wrong merge: keep it off for the merge and its commit.

In a worktree made by `worktree:new`, a submodule's `origin` is a local path, and
the update can fail with `transport 'file' not allowed`. Then fetch from the URL
in `.gitmodules` and check out what was fetched:

```bash
git -C <path> fetch --no-tags <url from .gitmodules> <full sha>   # sha: git ls-files -s <path>
git submodule update --no-fetch -- <path>
```

`--no-commit` leaves room to look before anything is recorded. It has to end as
a real merge commit. A squash or a rebase loses the link to upstream, and the
next merge would bring every old conflict back.

## 3. Resolve the conflicts

For each file, find out what both sides wanted before choosing:

```bash
BASE=$(git merge-base HEAD MERGE_HEAD)
git diff $BASE HEAD -- <file>            # Novikku's change
git diff $BASE MERGE_HEAD -- <file>      # Readest's change
git log --oneline $BASE..MERGE_HEAD -- <file>
```

The answer is nearly always **Readest's behavior with Novikku's names**. Take
their code, then put our names and our marked hooks back into it.

| Conflict | Usual answer |
| --- | --- |
| Readest rewrote a line we renamed | Their line, renamed |
| Readest deleted code we renamed | Delete it, after checking nothing still calls it |
| Readest edited something we commented out (their Discord, stores, nightly schedule) | Keep it commented out, with their new text |
| Readest changed a file we moved (`com/bilingify/readest` → `app/novikku`) | Make their change in the moved file |
| Locale JSON | Keep both sides' strings; rename theirs in the key and the value |
| Icons and other artwork | Ours |
| `pnpm-lock.yaml`, `Cargo.lock` | Theirs, then the install of this step or a cargo build to put our entries back |
| `package.json` `version` | **Ours.** It is a one-line conflict at each release of theirs |
| Other places with the version (`Info.plist`, `project.yml`) | Ours |
| `data/metainfo/appdata.xml` | Ours is the newest live `<release>`. Put their new entries inside the commented `Readest releases` block, then write the checksum again (below) |
| A line we switched off with a switch or a guard | Theirs, with our guard kept in front of it |
| Readest fixed what we had patched | Theirs, and drop our marked block |

After an edit to `appdata.xml`, from `apps/readest-app`:

```bash
shasum -a 256 ../../data/metainfo/appdata.xml > ../../data/metainfo/appdata.xml.sha256
```

Don't run `pnpm update-metadata`: it replaces the release block with Readest's
notes. Don't commit marker lines that a local iOS build stripped from
`Info.plist`.

Some names must match in two places, and nothing fails until the app runs: a
Rust `Java_app_novikku_…` function and its Kotlin class, the D-Bus name, the
Windows class ID in Rust and in the installer, the app group in the
entitlements and in Swift. When one side moves, look for the other.

If the right answer depends on what the Maintainer wants Novikku to be, ask.

### Read with care

**Stop at a guard.** If a conflict or a change of Readest's falls inside or
around one of our guards, and it is not plain that every path is still guarded,
leave it unresolved, stop and report.

Stopping means: the merge stays open, with no commit. Report the new data or
setting and where it meets the guard. An implementer writes the rule on this
branch, with a security review, before the merge is committed.

Read Readest's change in **every file that holds an `NVK` marker and that the
merge touches**, whether or not it conflicted:

```bash
comm -12 <(git diff --name-only --no-renames HEAD...MERGE_HEAD | sort) \
  <(git grep -l 'NVK -->' HEAD -- . | sed 's/^HEAD://' | sort)
```

These also carry guards of ours, some without a marker in them. They are
examples, not the whole list:

```bash
git diff --stat HEAD...MERGE_HEAD -- \
  apps/readest-app/src/services/transformers/proofread.ts \
  apps/readest-app/src/services/backupService.ts \
  apps/readest-app/src/app/library/components/BackupWindow.tsx \
  apps/readest-app/src/services/settingsService.ts \
  apps/readest-app/src/services/constants.ts \
  apps/readest-app/src/helpers/updater.ts \
  apps/readest-app/src/components/UpdaterWindow.tsx \
  apps/readest-app/src/components/AboutWindow.tsx \
  apps/readest-app/src-tauri/build.rs \
  apps/readest-app/src-tauri/capabilities \
  apps/readest-app/src-tauri/capabilities-extra \
  'apps/readest-app/src-tauri/tauri*.conf.json'
```

- `proofread.ts`: a marked limit on what rules may add to a page, and an empty
  match must advance.
- The restore code (`backupService.ts`, `BackupWindow.tsx`, with
  `src/novikku/restore*.ts`): a backup is data from a stranger. A new kind of
  data that a restore writes, or a new setting, needs a rule there.
- The settings loader (`settingsService.ts`): its guard (`repairSettings` and
  `dropWrongTypes`, in `src/novikku/settingsTypes.ts`) runs **before** Readest's migrations. When the merge changes
  a default from text or a number to an object or a list (look at
  `git diff HEAD...MERGE_HEAD` of the two settings files above), check both
  functions, or the user's old value is replaced by the default without a word.
- The updater files and `build.rs`: our address and key only.
- The capabilities and Tauri configs: our deny list for Readest's addresses, our
  opener addresses, no new permission taken unread.

Install only once every conflict is resolved (pnpm can't read conflict markers),
and only if the merge changed the lock file or a `package.json`:

```bash
git diff --cached --stat HEAD -- pnpm-lock.yaml '*package.json'
git diff --cached HEAD -- pnpm-lock.yaml '*package.json'
pnpm install --frozen-lockfile
```

A new or bumped package needs the Maintainer's approval: when the lock file
changed, list them with their licences and stop before the install.

When neither file changed, skip the install, and put
`pnpm_config_verify_deps_before_run=false` in front of every `pnpm` command and
of the merge commit (its hook runs pnpm). Otherwise this pnpm may install by
itself before `pnpm exec` or `pnpm test`.

## 4. Record the merge

With every conflict resolved and `git add`ed, and before committing:

**The version.** Ours stays.

```bash
git show HEAD:apps/readest-app/package.json | grep '"version"'
grep '"version"' apps/readest-app/package.json          # the same line
```

**The upstream record.** Never edit `upstream.json` by hand. About shows its
version, and `pnpm nvk:markers` compares Readest's files with its commit. No
test catches a merge that forgot it.

```bash
node apps/readest-app/scripts/nvk-upstream-record.mjs
git add apps/readest-app/src/novikku/upstream.json
```

Expected: it names Readest's version at `$TARGET` and the merged commit. After
the merge commit was made, name the commit: `... nvk-upstream-record.mjs $TARGET`.

**New workflows.** A workflow of Readest's must not start by itself before the
Maintainer has decided on it.

```bash
git diff --cached --name-status HEAD -- .github
```

For each added workflow with a `push` or `schedule` trigger (or any other that
starts by itself, such as `release` or `pull_request_target`), comment the
trigger out between `# NVK -->` and `# NVK <--`. If none is left, add
`workflow_dispatch:` inside the same marker. Add the workflow with its triggers
to `TRIGGERS` in `src/__tests__/novikku/workflows.test.ts`, and list it in your
report for the Maintainer. Do the same for a new trigger on an old workflow.

**Commit the merge.** The pre-commit hook formats the staged files, so it may
rewrite a badly formatted file of Readest's in this commit. Check 1 then lists a
file that nobody edited: that is the cause. Stage files by name; the tree may
hold changes that aren't yours.

Set the subject, or it reads `Merge commit 'refs/...^{commit}'`: `Merge Readest
vX.Y.Z`, or `Merge Readest main at <short sha>` when the brief asked for main.
Add one line per conflict:

```bash
git -c rerere.enabled=false commit -m "Merge Readest vX.Y.Z" -m "<one line per conflict>"
```

## 5. Audit the rebrand

```bash
node apps/readest-app/.claude/skills/merge-upstream/brand-audit.mjs
```

It is read-only and compares the working tree with Novikku before the merge.
Run it during the merge, or after the merge commit. `--all` checks every
tracked line instead and is much longer, because it also lists names that were
kept on purpose. `VERBOSE=1` adds comments, tests and developer docs.

- **Must fix**: fix every one that this merge brought in. In an `--all` run,
  the store IDs and `.well-known` files for Readest's own app are meant to be there.
- **Look at**: decide each one by the rule in AGENTS.md. Don't rename a
  service Readest runs, stored data or a code symbol: renaming those breaks
  sync, or makes the next merge harder.
- **Novikku lines the merge removed**: fine when Readest removed the code
  around them, a lost rename otherwise. A moved file shows here too: check the
  new path. A string we commented out shows as missing from the locale files.
- **Artwork**: open every file. A new picture is Readest's book until you have
  seen that it isn't. Use Novikku's art, or leave the file out and tell the Maintainer.
- If the script flags a name that should stay, add it to `KEEP` in the script.

Comments that say Readest can stay. Changing them only adds conflicts.

### What the script can't judge

Read the diff of each new feature (`git log -p $BASE..$TARGET -- <path>`)
and ask:

- **Which server does it call?** Readest's cloud may refuse Novikku, or the
  feature may belong to a paid Readest service. Say so in the report.
- **What name does it send to others?** Client names, device names and user
  agents say Novikku.
- **Does it make links, notifications, files or registry entries?** They need
  `novikku://` and Novikku's own names, so both apps can be installed together.
- **Does it track anything?** Analytics stay off unless a key is set at build time.
- **Does a workflow publish somewhere new?** A merge to `main` runs it in our
  repository. Turn off anything that uploads to Readest's hosts or needs their
  secrets. New workflows are held in step 4.
- **Does it use a client ID, key, server or store listing of Readest's?** Then it
  is switched off (decision D15) and recorded in
  `docs/novikku/upstream-services.md`. Neither the audit nor the tests catch every
  one, such as a new tracker that signs in with Readest's OAuth client.
- **Does it promote Readest?** Store, sponsor, Discord and Reddit links are
  switched off, not deleted. Where Readest's tests cover the link, put it behind a
  switch in `src/novikku/readestServices.ts`, which the test setups turn on for
  them (D15); commenting it out breaks those tests. Otherwise comment it out. An
  address, ID or key that no such test needs is commented out.

## 6. Rename strings and translations

A string is its own key, so a rename has to land everywhere at once: in the
code, and in the key and the value in every `public/locales/*/translation.json`.
A key missed in the code shows English to everyone and reports no error.

- Rename the value by hand where the language bends the name or writes it in
  its own script. Check tr, hu, ka, sl, bn, ar and fa every time: Turkish
  `Readest'te` becomes `Novikku'da`, not `Novikku'te`.
- Text outside the locale files needs the same look: Android `strings.xml`, iOS
  `Info.plist` and `.strings`, Swift and Kotlin literals, the installer, HTML
  titles and the store listings in `fastlane/`.
- Translate by hand anything left as `__STRING_NOT_TRANSLATED__`, in
  `novikku.json` and in the keys you renamed.
- **Never commit the output of `pnpm i18n:extract`.** It is Readest's own
  extraction, and on an untouched tree it already rewrites all 34
  `translation.json` files (it drops some keys and adds untranslated ones).
  Readest's locale files come in by the merge. Edit them only for keys and
  values that carry the name.
- Our own strings are in `novikku.json`. Extract those with
  `pnpm i18n:extract:nvk`, never put them in `translation.json`.
- Leave `readest.koplugin`, the Calibre and CrossPoint plugins and Send to
  Readest alone. They are Readest's.

When a service name trips `brand-name.test.ts` and really is Readest's, add it
to `SERVICE` there. When the test missed something, make the test catch it.

## 7. Check

Run all of these from `apps/readest-app`, after the merge commit
(`pnpm nvk:markers` compares with the merged commit, so it fails before it).

| # | Command | Expected | When it fails |
|---|---|---|---|
| 1 | `pnpm nvk:markers` | `all marked` | Mark our change, keeping Readest's line as a comment; a listed JSON or text file needs its row in `docs/novikku/upstream-services.md` section 6, and if Readest moved or renamed a listed file, update its path there. Complaints about fingerprints are expected here, where Readest changed a listed file near our edits: row 3 settles them. For `upstream.json`, see below the table |
| 2 | `node scripts/nvk-listed-diff.mjs $OURS` | `0 of N listed files ... differ` | It shows how our changes to the section 6 files differ from before the merge, which the lint can't see. `no longer: +…` is an edit of ours that was lost: put it back. `now: +…` is new: rename it, undo it, or record it in the section 6 row. A changed `-` line means Readest changed a line we replace: check our value still fits. A name renamed with a suffix or in another script also shows: say so in the report. It can't show a lost name (Readest's app ID, binary name or opener address back in place): the audit of step 5 does |
| 3 | `pnpm nvk:markers --write`, only once row 2 has shown that our edits survived; then `git diff src/novikku/listed-fingerprints.json`, and commit that file on the merge branch, with the merge | Changed lines only for listed files that Readest changed or that you edited for row 2, and `pnpm nvk:markers` now says `all marked` | It records whatever the files hold now, a lost edit too: never run it before row 2 is settled. A changed line for any other file is an edit nobody has looked at: find it |
| 4 | tests A, below | all pass | See the next table |
| 5 | `pnpm format:check` and `pnpm lint` | clean | Format only files the fork changed |
| 6 | `NODE_OPTIONS=--no-experimental-webstorage pnpm test --run` | all pass | See below |

When the lint says the recorded commit `is not a commit of Readest`, check that
`upstream.json` names `$TARGET`'s commit (`git rev-parse $TARGET^{commit}`), and
that `upstream/main` or a tag in `refs/upstream-tags/` holds it (`git fetch
upstream`). When it says another commit was the last one merged, and our base
was already past the point where the release tag branched off `upstream/main`,
stop and report.

Tests A (`NODE_OPTIONS=--no-experimental-webstorage` is needed on Node 26):

```bash
NODE_OPTIONS=--no-experimental-webstorage pnpm test --run \
  src/__tests__/novikku/no-readest-hosts.test.ts \
  src/__tests__/novikku/readest-services-off.test.tsx \
  src/__tests__/novikku/i18n-keys.test.ts \
  src/__tests__/i18n/brand-name.test.ts \
  src/__tests__/novikku/version.test.ts \
  src/__tests__/novikku/workflows.test.ts \
  src/__tests__/novikku/identity.test.ts \
  src/__tests__/novikku/tauri-overlay.test.ts
```

| Test | When it fails |
|---|---|
| `no-readest-hosts` | Readest added or moved a server address. Comment the address out or switch the feature off with the smallest edit, and record it in `upstream-services.md`. Add to `readest-hosts-allowlist.json` only what the app can't contact, with the reason |
| `readest-services-off` | A switch in `src/novikku/readestServices.ts` no longer covers its service. Put the guard back in front of the new code path |
| `i18n-keys` (`novikku.json`) | An `_nvk()` string lost or lacks a translation: `pnpm i18n:extract:nvk`, then translate |
| `brand-name` | Step 6 |
| `version` | `package.json` or a file with the version took Readest's number, or `upstream.json` is behind |
| `workflows` | Step 4: a new workflow, trigger, job or secret. A job that publishes Readest's companions or needs their secrets gets `if: false` in markers, and goes in the report |
| `identity`, `tauri-overlay` | A new link scheme, app link, team ID or entitlement: leave ours in the overlay, and drop or list Readest's |

The `restore-*` tests run in the full suite. When `restore-css` fails, Readest
added a setting that reaches a style sheet, or a file that writes one: name the
setting and its check in `src/novikku/restoreCss.ts`, then the file in the test.

No test covers the rest of a restore, so read for it:

- A new account or connection setting of Readest's needs a group in
  `src/novikku/restoreConnections.ts`, a name in `ConnectionsQuestion.tsx` and a
  line in `offeredKinds.ts`.
- New data that a backup carries (a new file in a book's folder, a new field that
  holds text, an address or styles) needs a restore rule before it may be
  restored. Until then it is left out, and this is a "stop at a guard" case.

They don't compile any native code. If the merge changed Rust, run what the
`rust_lint` job in `.github/workflows/pull-request.yml` runs. If it changed
`src-tauri/gen`, Kotlin or Swift, build that platform, or say plainly that you
didn't. Files under `src-tauri/gen` are ignored by git: a new one needs
`git add -f`, or the release ships without it.

`pnpm test:rust` does not check Readest's other crates, such as Readest Lite
(`apps/readest-lite/src-tauri`) and the native TTS plugin
(`src-tauri/plugins/tauri-plugin-native-tts`). Say so in the report, and when the
merge touched one, run `cargo clippy` and `cargo test` for it if disk allows.

When a test fails, check whether it also fails on `$TARGET` before treating it
as a rebrand problem. A Readest test that expects Readest's name, artwork,
address or app ID is changed to expect ours, not deleted, and the change to the
test is marked.

Run the audit and checks 1 and 2 once more at the end. If that led to another edit of a listed file, do check 3 again.

## 8. Commit and report

Keep what was a decision visible:

1. The merge: conflicts, the upstream record and held workflows, with the
   subject and conflict lines of step 4.
2. `fix(brand): …` with the renames for the new code, and other commits for
   what the checks found.

Don't push, open a PR or move `main` unless asked. A PR that brings in upstream
is merged with **Create a merge commit**: say so in the PR text and in the
report. GitHub's squash and rebase buttons undo step 2.

Report:

- what came in, in a few lines, and the Readest version and commit recorded
- each conflict and how it was settled
- what was renamed, and what stays Readest on purpose
- new workflows held, artwork or features left out, and why
- each check of step 7 with what it printed
- what was not built or tested, and which steps of this skill the run did not
  exercise
- what needs a product decision from the Maintainer (a new service to register
  for or leave off, data left out of restores for now), and anything else they
  have to decide
