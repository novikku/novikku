# The Mac runner

The Maintainer has registered a Mac as a GitHub Actions runner for this repository. It is a real machine that keeps its state from one job to the next, and the repository is public, so what may run on it is limited. `src/__tests__/novikku/workflows.test.ts` checks the rules below.

## What runs there

| Job | When | What it does |
|---|---|---|
| `mac` in `.github/workflows/mac-runner.yml` | A push to a branch `try/**`, or a start by hand | Format and lint, the unit, browser and end-to-end tests, the Rust checks and tests, and the macOS app build with its checks |
| `macos` in `.github/workflows/nvk-builds.yml` | A pull request from a branch of this repository that touches what the app is built from | The macOS app build with its checks. A pull request of a fork or of Dependabot builds on GitHub's machine |

The end-to-end tests are the Playwright ones. The Tauri WebDriver tests don't run there: their build opens the file system to local pages, and only `build_tauri_app` in `pull-request.yml` may make it.

There is one runner, so jobs wait for each other. While the Mac is off they wait too, our own pull requests included: they don't fall back to GitHub's machine.

## Forks

**Never approve a fork's run without reading its workflow changes.** A pull request brings its own copy of the workflow files, so a fork can change `runs-on` and ask for the Mac. The condition in `nvk-builds.yml` only routes honest forks. The barrier is the repository setting under which every outside contributor's run waits for approval, and it holds only if the person who approves has read the changes to `.github/`, the scripts and the dependencies. A new push has to be read again.

For the same reason `mac-runner.yml` never starts on `pull_request` or `pull_request_target`, and no workflow that starts on a schedule, a release or a comment may use the Mac.

Dependabot's branches are in this repository, but they bring third-party code whose install scripts would run on the Mac. So the condition also leaves out pull requests that `dependabot[bot]` opened. Its updates are off today; this is for the day they are switched on.

## `try/` branches

Push the commit under a name of its own, read the run, and delete the branch:

```bash
git push origin HEAD:refs/heads/try/<task>
gh run list --workflow mac-runner.yml --branch try/<task>
gh run view <run> --log
git push origin --delete try/<task>
```

A new push to the same branch cancels the run before it. The steps don't stop at the first failure: every check and test step runs, and the `verdict` step at the end repeats the totals and names the failing tests. The app is built only when nothing has failed.

A branch named `try/<task>-red` is expected to fail, for example to show that a new test fails without its change. Its job always ends failed; the verdict says why:

| The verdict says | Meaning |
|---|---|
| `EXPECTED RED`, and no error | Tests failed, and nothing else did. Read the names: they should be the new tests |
| `Not red` | No test failed, so the branch does not show what it was made for |
| `Not the expected red` | Format or lint failed. That does not count |
| `No failing test` | A test step failed without a failing test, such as code that does not compile. That does not count |
| `Not run` | A test step had no chance to run |

## What the log shows

The log of a job is public. GitHub prints the runner's name at the top of every job, before our first step, and we can't prevent that: give a runner a name that says nothing about a person. The first step prints the version of macOS, the model, the memory, the free disk and the tools, never the serial number, and masks the home folder and the account's name in everything that follows. Nothing is uploaded from the Mac, because a debug build, a test report and a trace all hold its paths. So our own pull requests give no macOS app to download. To get one from CI, start `release.yml` by hand: it builds on GitHub's machine and publishes nothing.

## What the Mac must have

A job installs Node and pnpm with the pinned set-up actions, inside the runner's own folder. The rest is installed by hand, and a job that misses something fails with `Missing tool` and its name:

- macOS on Apple silicon, with the runner's service in a session of the user who installed the tools below
- Xcode, the full app, selected and with its licence accepted
- Rust stable, not older than `rust-version` in `/Cargo.toml`, with `rustfmt`, `clippy` and the target `aarch64-apple-darwin`. Update it with `rustup update stable` when CI's newer Clippy finds more
- The Chromium of the Playwright version in `pnpm-lock.yaml`, again after every update of Playwright: `pnpm install`, then `pnpm -C apps/readest-app exec playwright install chromium`, in a checkout on the Mac
- Enough free disk for three Rust builds. They are deleted at the end of a `mac` job, and by the next checkout after a `macos` job

Outside its own folder a job writes only to the usual caches, such as `~/.cargo/registry`. It stops the processes that stand in its own checkout and no others. If something else holds port 3000, the end-to-end tests don't start and the error names the port.
