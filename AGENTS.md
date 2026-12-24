# Novikku

Novikku is a light-novel reading app forked from [Readest](https://github.com/readest/readest) (Next.js + Tauri v2, AGPL-3.0). It adds a source system for online novels to Readest's reader, and keeps merging Readest's changes.

These rules take priority over `apps/readest-app/AGENTS.md` and the files it points to, which were written for Readest. Where they disagree, follow this file.

## Always

- Call the project owner **"Maintainer"** in every file, comment, commit and note. Never use their name, their account names or a path that contains one.
- Never push to, comment on, or open issues or PRs on `readest/readest` or any other `readest/*` repository. Our repository is `novikku/novikku` (`origin`). `upstream` is read-only.
- Don't run a skill that came from Readest unless the Maintainer asks for it by name (see Skills). The "Skill routing" and "Maintenance loops" sections of `apps/readest-app/AGENTS.md` don't apply to Novikku.
- The Maintainer creates and keeps the signing keys. Never ask for, read or print a private key.
- Stop for the Maintainer's approval at the end of each phase, and before anything public or irreversible: pushes to `main`, releases, store submissions, new paid services, or a new dependency with licence implications.
- No internal or personal data in public text (commits, PRs, issues).

## Where things are

| Path | Holds |
|---|---|
| `docs/novikku/plan.md` | Vision, findings, feature matrix, phases, agent team, risks |
| `docs/novikku/architecture.md` | Module layout, source contract, data model, build flags |
| `docs/novikku/decisions.md` | The Maintainer's decisions and design decisions D1 onwards |
| `docs/novikku/backlog.md` | Tasks, their status and the task briefs |
| `docs/novikku/upstream-services.md` | Every Readest service, ID and link we inherited, and its status |
| `docs/novikku/sources/builtin.md` | The reviewed list of built-in sources |
| `docs/novikku/prompt.md` | The planning prompt (Revision 12, frozen). Its section 3 holds the decisions the plan treats as fixed |
| `apps/readest-app/` | The app. Its `AGENTS.md`, `LESSONS.md`, `DESIGN.md` and `.claude/rules/` still apply, under this file |
| `apps/readest-app/.claude/agents/nvk-*.md` | Subagent definitions |

New code goes in new folders so merges from Readest rarely touch it: `src/novikku/`, `src/app/sources/`, `src/app/novel/`, `src/app/updates/`, `src-tauri/src/novikku/`, `src-tauri/plugins/tauri-plugin-novikku/` and `public/locales/<lang>/novikku.json`, all under `apps/readest-app/`. Edits inside Readest's files are small hooks that call into these folders.

## Upstream

- Readest's changes come in **by merge**, with the `merge-upstream` skill, on its own branch. Never cherry-pick, squash or rebase upstream commits.
- A PR that brings in upstream is merged on GitHub with **Create a merge commit**. Our own feature PRs may use any method.
- To leave out something from upstream, merge it and then switch it off with a marked edit.
- Keep Novikku's version number in every merge. The Readest version we are based on is recorded separately and shown in About.
- Don't reformat or tidy Readest's files.

## Changes inside Readest's files

Mark every change inside a file that exists upstream, as narrowly as possible:

| File type | Marker |
|---|---|
| TS, Rust, Kotlin, Swift | `// NVK -->` … `// NVK <--` |
| JSX, CSS | `/* NVK --> */` … `/* NVK <-- */`, wrapped in `{ }` in JSX |
| YAML, TOML, shell, `.env` | `# NVK -->` … `# NVK <--` |
| Lua, SQL | `-- NVK -->` … `-- NVK <--` |
| XML, HTML, Markdown | `<!-- NVK -->` … `<!-- /NVK -->` |
| JSON | No comments possible. Tauri settings go in our overlay config; list any other JSON edit in `docs/novikku/upstream-services.md` |

- No markers for: changes that only replace the app's name, files that exist only in this fork, and imports at the top of a file that only bring in names (an import made for its side effect is marked).
- Comment out upstream lines that we switch off or replace. Don't delete them.
- `pnpm nvk:markers`, which is part of `pnpm lint`, checks this against the Readest commit we are based on.

## Text and translations

- Never add our strings to `public/locales/<lang>/translation.json`: upstream's extraction removes keys it thinks are unused. Ours go in `public/locales/<lang>/novikku.json`, read through `_nvk()`.
- The one exception is the app's name: replace "Readest" with "Novikku" directly in upstream's UI strings and in every locale file, because the English text is the key. Leave credits, licence text and the names of Readest's own services alone.

## Readest's services

- No Novikku build may contact a server run by Readest. A feature that needs one is hidden, not only labelled.
- Switch a service off with the smallest edit, and keep the code. Keep `docs/novikku/upstream-services.md` current in the same change.
- On-device features, and features that use the user's own keys or cloud, are free in every release we publish ourselves.

## Sources and takedown risk

- The app, its repository, docs, tests, issues and screenshots contain no third-party source, source repository address or source list. Only the reviewed built-in sources in `docs/novikku/sources/builtin.md` ship. Tests use our own fixtures and public-domain sites.
- Source code from users or plugins is untrusted. It gets no file access, no cookies of other sites, no device identifiers and no network access of its own.
- Never sync cookies, passwords or login tokens. A source the device can't run stays in synced data untouched.
- The Cloudflare solver handles only the automatic browser check. No paid CAPTCHA services, never on a Novikku server, within each source's rate limit, and it stops after a few failures.

## Builds

- A feature that a build leaves out must be absent from the built app, not hidden. Build flags are `NEXT_PUBLIC_NVK_*`; the table per channel is in `docs/novikku/architecture.md`.
- iOS builds contain no plugin runtime, no JavaScript sources and no import by link or QR code.
- The Android FOSS build is Readest's `foss` and `genericPen` flavors as they are. Don't remove what that build contains and don't add flavors. Never set `SENTRY_DSN` or a PostHog key.
- Our updater offers one release per check, the next one after the installed version, skips withdrawn releases and jumps to an urgent one.

## Working in a team of agents

- The orchestrator writes plans, specs, decision records and briefs. Subagents write the code. The agent that wrote the code never approves it.
- Each task has a brief and ends with a report; the templates are in `docs/novikku/plan.md` §7.
- Create worktrees with `pnpm worktree:new` from `apps/readest-app/`, never with `git worktree add`.
- Say plainly what was not run or not verified. On Node 26, run unit tests with `NODE_OPTIONS=--no-experimental-webstorage pnpm test --run`.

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
