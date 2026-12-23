---
name: merge-upstream
description: >
  Merge Readest's latest changes (upstream/main) into Novikku: resolve the
  conflicts, then find and rename whatever the new code still calls Readest,
  in the app, its translations, links, app IDs, icons and workflows. Use when
  asked to "merge upstream", "sync with Readest", "pull in Readest's changes"
  or "update the fork", when a merge from upstream is stopped on conflicts, and
  when asked to check the rebrand or look for leftover Readest names.
user_invocable: true
---

# Merge Readest into Novikku

Novikku is a fork of [readest/readest](https://github.com/readest/readest).
Most of a merge goes through without conflicts, and that is where the rebrand
breaks: git happily merges a new string that calls the app Readest, an icon
with Readest's book on it, or a call to an app ID Novikku doesn't have.

"Novikku or Readest" in `apps/readest-app/AGENTS.md` says which name goes
where. Read it first; it wins over anything here.

For a check without a merge, go to [Audit](#4-audit-the-rebrand) and run the
script with `--all`.

## 1. Prepare

```bash
git status -sb                      # note the branch and any uncommitted work
git remote get-url upstream         # https://github.com/readest/readest
git fetch origin && git fetch upstream
git log --oneline HEAD..upstream/main
git merge-tree --write-tree --name-only HEAD upstream/main   # conflicts, without touching a file
```

- A merge already in progress (`MERGE_HEAD` exists): keep the user's work and
  start at step 3.
- Uncommitted changes that aren't yours: leave them. If the merge touches the
  same files, git refuses; ask the user rather than stashing.
- If `main` is behind `origin/main`, update it first, or say why you can't.
- Nothing new upstream: say so and stop.

Skim the incoming commits and tell the user in a few lines what is coming, and
which commits touch things the rebrand owns: app identity, icons, links,
native launch code, release workflows.

## 2. Merge

Work on a branch, so `main` stays good until the checks pass:

```bash
git switch -c merge/upstream-$(date +%F)     # skip if the user wants it on main
git -c merge.conflictStyle=zdiff3 merge --no-ff --no-commit upstream/main
git diff --cached --raw HEAD | awk '$2=="160000"{print $NF}' | xargs -r git submodule update --init --
pnpm install --frozen-lockfile
```

Take upstream's submodule commits as they are.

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
their code, then put our names back into it.

| Conflict | Usual answer |
| --- | --- |
| Readest rewrote a line we renamed | Their line, renamed |
| Readest deleted code we renamed | Delete it, after checking nothing still calls it |
| Readest edited something we commented out (their Discord, stores, nightly schedule) | Keep it commented out, with their new text |
| Readest changed a file we moved (`com/bilingify/readest` → `app/novikku`) | Make their change in the moved file |
| Locale JSON | Keep both sides' strings; rename theirs in the key and the value |
| Icons and other artwork | Ours |
| `pnpm-lock.yaml`, `Cargo.lock` | Theirs, then `pnpm install` or a cargo build to put our entries back |

Some names must match in two places, and nothing fails until the app runs: a
Rust `Java_app_novikku_…` function and its Kotlin class, the D-Bus name, the
Windows class ID in Rust and in the installer, the app group in the
entitlements and in Swift. When one side moves, look for the other.

If the right answer depends on what the user wants Novikku to be, ask them.

## 4. Audit the rebrand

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
  around them, a lost rename otherwise.
- **Artwork**: open every file. A new picture is Readest's book until you have
  seen that it isn't. Use Novikku's art, or leave the file out and tell the user.
- If the script flags a name that should stay, add it to `KEEP` in the script.

Comments that say Readest can stay. Changing them only adds conflicts.

### What the script can't judge

Read the diff of each new feature (`git log -p $BASE..upstream/main -- <path>`)
and ask:

- **Which server does it call?** Readest's cloud may refuse Novikku, or the
  feature may belong to a paid Readest service. Say so in the report.
- **What name does it send to others?** Client names, device names and user
  agents say Novikku.
- **Does it make links, notifications, files or registry entries?** They need
  `novikku://` and Novikku's own names, so both apps can be installed together.
- **Does it track anything?** Analytics stay off unless a key is set at build time.
- **Is a workflow new, or does one publish somewhere new?** A merge to `main`
  runs it in our repository. Turn off anything that uploads to Readest's hosts
  or needs their secrets.
- **Does it promote Readest?** Store, sponsor, Discord and Reddit links are
  commented out here, not deleted.

## 5. Rename strings and translations

A string is its own key, so a rename has to land everywhere at once: in the
code, and in the key and the value in every `public/locales/*/translation.json`.
A key missed in the code shows English to everyone and reports no error.

- Rename the value by hand where the language bends the name or writes it in
  its own script. Check tr, hu, ka, sl, bn, ar and fa every time: Turkish
  `Readest'te` becomes `Novikku'da`, not `Novikku'te`.
- Text outside the locale files needs the same look: Android `strings.xml`, iOS
  `Info.plist` and `.strings`, Swift and Kotlin literals, the installer, HTML
  titles and the store listings in `fastlane/`.
- Translate anything left as `__STRING_NOT_TRANSLATED__` with the `i18n` skill.
- Leave `readest.koplugin`, the Calibre and CrossPoint plugins and Send to
  Readest alone. They are Readest's.

When a service name trips `brand-name.test.ts` and really is Readest's, add it
to `SERVICE` there. When the test missed something, make the test catch it.

## 6. Check

Run these together, from `apps/readest-app`:

```bash
pnpm format:check
pnpm lint
pnpm test --run
```

They don't compile any native code. If the merge changed Rust, run what the
`rust_lint` job in `.github/workflows/pull-request.yml` runs. If it changed
`src-tauri/gen`, Kotlin or Swift, build that platform, or say plainly that you
didn't. Files under `src-tauri/gen` are ignored by git: a new one needs
`git add -f`, or the release ships without it.

When a test fails, check whether it also fails on `upstream/main` before
treating it as a rebrand problem. A Readest test that expects Readest's name or
artwork is changed to expect ours, not deleted.

Run the audit once more at the end.

## 7. Commit and report

Make two commits, so the next person can see what was a decision:

1. The merge: conflicts only, with git's own message and one line per conflict.
2. `fix(brand): …` with the renames for the new code.

Stage files by name. The user may have changes of their own in the tree.

Don't push, open a PR or move `main` unless asked. If it goes through a PR, tell
the user to choose **Create a merge commit**: GitHub's squash and rebase buttons
undo step 2.

Report:

- what came in, in a few lines
- each conflict and how it was settled
- what was renamed, and what stays Readest on purpose
- artwork or features left out, and why
- what was not built or tested
- anything the user has to decide
