# The Mac runner

The Maintainer has registered a Mac as a GitHub Actions runner for this repository. It is a real machine that keeps its state from one job to the next, and the repository is public, so what may run on it is limited. `src/__tests__/novikku/workflows.test.ts` checks the rules below.

## What runs there

| Job | When | What it does |
|---|---|---|
| `mac` in `.github/workflows/mac-runner.yml` | A push to a branch `try/**`, or a start by hand | Format and lint, the unit, browser and end-to-end tests, the Rust checks and tests, and the macOS app build with its checks |
| `macos` in `.github/workflows/nvk-builds.yml` | A pull request from a branch of this repository that touches what the app is built from | The macOS app build with its checks. A pull request of a fork or of a bot builds on GitHub's machine |

The end-to-end tests are the Playwright ones. The Tauri WebDriver tests don't run there: their build opens the file system to local pages, and only `build_tauri_app` in `pull-request.yml` may make it.

The browser tests leave out one file on the Mac, `src/__tests__/utils/scrollable-display-math.browser.test.ts`: two of its tests fail on macOS and pass on Linux, where CI still runs them. This lasts until P0-29 is done.

The end-to-end tests leave out one file as well, `e2e/tests/invariants/place.spec.ts`: in four of its reading modes the step "a narrower window" fails on macOS and passes on Linux, where CI still runs it. This lasts until P0-31 is done.

There is one runner, so jobs wait for each other. While the Mac is off they wait too, our own pull requests included: they don't fall back to GitHub's machine.

## Forks

**Never approve a fork's run without reading its workflow changes.** A pull request brings its own copy of the workflow files, so a fork can change `runs-on` and ask for the Mac. The condition in `nvk-builds.yml` only routes honest forks. The barrier is the repository setting under which every outside contributor's run waits for approval, and it holds only if the person who approves has read the changes to `.github/`, the scripts and the dependencies. A new push has to be read again.

The approval screen does not show that `runs-on` changed, so open the fork's changes to `.github/` first.

For the same reason `mac-runner.yml` never starts on `pull_request` or `pull_request_target`, and no workflow that starts on a schedule, a release or a comment may use the Mac.

The branches of a bot, such as Dependabot, GitHub Actions or an installed app, are in this repository, but they can bring third-party code whose install scripts would run on the Mac. So the condition also leaves out pull requests that a bot opened. Dependabot's updates are off today; this is for the day they are switched on.

## Who can run code on the Mac

Anyone with write access to the repository, and any installed app with write access: a push to `try/**` is enough, whatever the condition above says. **An invitation to the organisation or the repository that brings write access is a grant of the Mac.** A fork's run reaches it only if someone approves it.

A job has every right of the account that the runner runs under. It can read that account's keys and logins, leave something behind that keeps running or starts again, and change `~/.cargo`, the pnpm store and the git folders of the submodules, which later jobs use. One bad dependency in a `try/` push, or in a pull request of our own, is enough. The clean-up step is for tidiness; it is no protection against this.

So the runner should run under a separate account that is not an administrator and has no signing key, no SSH key and no `gh` login. That is a recommendation. **By the Maintainer's decision of 2026-12-27 the runner runs under the Maintainer's own account on that Mac**, so a job there can reach whatever that account can reach. That makes it matter all the more who can start a job, as listed above.

## Recommended settings

None of these is known to be done; they are the Maintainer's to decide and make.

- A ruleset that limits who may push to `try/**` and to `main`.
- A review of the installed apps that have write access.
- Never give the runner the label `xcode-27`: the `ipa` job asks for that label for a fork's pull request too.
- Stop the runner while it is not needed.
- Keep signing keys off that Mac, or out of reach of the runner's account.
- When a writer's access is removed, or a `try/` branch turns out to be bad, clear the runner's `_work` folder and check the start-up items of the runner's account.
- A hook that runs before each job (`ACTIONS_RUNNER_HOOK_JOB_STARTED`), in a place the runner's account cannot change, that refuses every job but a push to `try/**`, a start by hand, and a pull request of this repository opened by a person. Unlike the condition in the workflow, a fork cannot edit it. Test it before relying on it: a hook that fails may not stop the steps marked `if: always()`.

## `try/` branches

Push the commit under a name of its own, read the run, and delete the branch:

```bash
git push origin HEAD:refs/heads/try/<task>
gh run list --workflow mac-runner.yml --branch try/<task>
gh run view <run> --log
git push origin --delete try/<task>
```

A new push to the same branch cancels the run before it. The steps don't stop at the first failure: every check and test step runs, and the `verdict` step at the end repeats the totals and names the failing tests. The app is built only when nothing has failed, and the verdict says so when it was not. `PASSED` means that the app was built and checked too; the line after it names the files left out.

A branch named `try/<task>-red` is expected to fail, for example to show that a new test fails without its change. Its job always ends failed; the verdict says why:

| The verdict says | Meaning |
|---|---|
| `EXPECTED RED`, and no error | Tests failed, and nothing else did. Read the names: they should be the new tests |
| `Not red` | No test failed, so the branch does not show what it was made for |
| `Not the expected red` | Format, lint or the app build failed. That does not count |
| `Broken` | A test step failed by something other than a test: a file that does not load, a `beforeAll` or `afterAll` of Vitest, an unhandled error, an interrupted end-to-end test, code that does not compile. That does not count, even beside a failing test |
| `Not run` | A test step had no chance to run. On any other branch this fails the job too |

Some hooks look like a test: Vitest reports a failing `beforeEach`, and Playwright a failing `beforeAll`, as a failed test, so the verdict calls them the expected red. The failing names and their errors are what shows that the right test failed for the right reason.

## What the log shows

The log of a job is public. GitHub prints the runner's name and the Mac's own name in its "Set up job" lines, before our first step can mask anything, and gives the runner's name through its public jobs API. We can't prevent that, so neither name should say anything about a person. The first step prints the version of macOS, the model, the memory, the free disk and the tools, never the serial number, and masks the home folder and the account's name in everything that follows. Nothing is uploaded from the Mac, because a debug build, a test report and a trace all hold its paths. So our own pull requests give no macOS app to download. To get one from CI, start `release.yml` by hand: it builds on GitHub's machine and publishes nothing.

## What the Mac must have

A job installs Node and pnpm with the pinned set-up actions, inside the runner's own folder. The rest is installed by hand, and a job that misses something fails with `Missing tool` and its name:

- macOS on Apple silicon, with the runner under the account described above. Rust and Chromium are installed for that account, in its home folder; Xcode is installed for the whole Mac by an administrator
- Xcode, the full app, selected and with its licence accepted
- Rust stable, not older than `rust-version` in `/Cargo.toml`, with `rustfmt`, `clippy` and the target `aarch64-apple-darwin`. Update it with `rustup update stable` when CI's newer Clippy finds more
- The Chromium of the Playwright version in `pnpm-lock.yaml`, again after every update of Playwright: `npx playwright@<version> install chromium`
- Enough free disk for three Rust builds. They are deleted at the end of a job

Outside its own folder a job writes only to the usual caches, such as `~/.cargo/registry`. It stops the processes that stand in its own checkout and no others. The runner's folder needs a path in plain ASCII without a backslash, or a job stops at the tool check and says so. If something else holds port 3000, the end-to-end tests don't start and the error names the port.
