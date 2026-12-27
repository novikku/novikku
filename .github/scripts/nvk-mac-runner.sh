#!/usr/bin/env bash
# What the jobs on the Maintainer's Mac need, called from mac-runner.yml and the nvk-setup
# action. That Mac keeps its state between jobs. See docs/novikku/mac-runner.md.
#
#   nvk-mac-runner.sh tools <rust target>...  fail, naming each tool that is missing
#   nvk-mac-runner.sh port <number>           fail when something else holds the port
#   nvk-mac-runner.sh verdict                 say what failed, and if a -red branch is as red as it should be
#   nvk-mac-runner.sh clean                   stop what this checkout started, delete what it built
set -u

# The title shows on the page of the run only; the log has the text alone.
error() { echo "::error title=$1::$1: $2"; }

# lsof writes other bytes, and a backslash, in a form of its own: `stop` would find nothing.
plain_path() {
  local LC_ALL=C
  case $1 in
    *[!\ -~]* | *\\*)
      error 'Workspace path' 'the path of the workspace has a character that is not plain ASCII, or a backslash, so what this checkout starts cannot be found. Move the runner to another folder'
      return 1
      ;;
  esac
}

# Works in the bash 3.2 of macOS.
tools() {
  local missing=0 wanted have target
  # Before the job starts anything that the clean-up could not stop.
  plain_path "$(cd "${GITHUB_WORKSPACE:-.}" && pwd -P)" || missing=1
  lacks() {
    error 'Missing tool' "$1 is not on the runner. Wanted: $2. A job installs no large tool; see docs/novikku/mac-runner.md"
    missing=1
  }
  wanted=$(sed -n 's/^rust-version = "\(.*\)"/\1/p' "${0%/*}/../../Cargo.toml" | head -n 1)
  git --version >/dev/null 2>&1 || lacks git 'any version'
  have=$(rustc --version 2>/dev/null | sed 's/^rustc \([0-9.]*\).*/\1/')
  if ! cargo --version >/dev/null 2>&1 || [ -z "$have" ]; then
    lacks cargo "Rust stable, $wanted or newer"
  elif [ "$(printf '%s\n' "$wanted" "$have" | sort -V | head -n 1)" != "$wanted" ]; then
    lacks cargo "Rust stable, $wanted or newer, and it has $have"
  fi
  cargo fmt --version >/dev/null 2>&1 || lacks rustfmt 'the rustfmt component of Rust stable'
  cargo clippy --version >/dev/null 2>&1 || lacks clippy 'the clippy component of Rust stable'
  for target in "$@"; do
    [ -d "$(rustc --print target-libdir --target "$target" 2>/dev/null)" ] ||
      lacks "$target" "the Rust target $target"
  done
  # It fails with the Command Line Tools alone, and while the licence is not accepted.
  xcodebuild -version >/dev/null 2>&1 || lacks xcodebuild 'a full Xcode, selected, with its licence accepted'
  xcrun --sdk macosx --show-sdk-version >/dev/null 2>&1 || lacks 'macOS SDK' 'the one that comes with Xcode'
  return $missing
}

# The processes that stand in the folder $1, but for this script and what called it. Every
# server and test process of a job starts in its checkout; nothing else on the Mac does.
standing_in() {
  local pid=$$ callers=' '
  while [ "${pid:-0}" -gt 1 ]; do
    callers="$callers$pid "
    pid=$(ps -o ppid= -p "$pid" | tr -d ' ')
  done
  /usr/sbin/lsof -nP -w -a -u "$(id -u)" -d cwd -Fpn 2>/dev/null |
    HERE=$1 CALLERS=$callers awk '
      /^p/ { pid = substr($0, 2) }
      /^n/ {
        path = substr($0, 2) "/"
        if (index(path, ENVIRON["HERE"] "/") == 1 && !index(ENVIRON["CALLERS"], " " pid " ")) print pid
      }'
}

stop() {
  local here signal pid pids
  here=$(cd "${GITHUB_WORKSPACE:?}" && pwd -P) || return 1
  plain_path "$here" || return 1
  # Where macOS keeps it. The PATH of a service may leave that folder out.
  if [ ! -x /usr/sbin/lsof ]; then
    error 'Missing tool' '/usr/sbin/lsof is not on the runner, so what this checkout started cannot be found'
    return 1
  fi
  # So that what this script calls does not stand in the checkout.
  cd / || return 1
  for signal in TERM KILL; do
    pids=$(standing_in "$here")
    [ -n "$pids" ] || return 0
    for pid in $pids; do
      echo "Stopping process $pid of this checkout ($signal)"
      kill "-$signal" "$pid" 2>/dev/null
    done
    sleep 2
  done
}

taken() {
  # A connection also finds the server of another user, which lsof does not show.
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null || (exec 3<>"/dev/tcp/::1/$1") 2>/dev/null
}

port() {
  # A server that an earlier job of this checkout left behind is ours to stop.
  if taken "$1"; then stop; fi
  if taken "$1"; then
    error "Port $1 is taken" "Something that this job did not start holds port $1, which the tests need. Stop it on the runner"
    return 1
  fi
  echo "Port $1 is free"
}

# What the log $2 of the failed lane $1 shows: `red` for a failed test, `broken` for anything
# else. Each runner has its own summary; a test may print a line like that of another one.
judge() {
  local summary red='' broken=''
  case $1 in
    unit | browser)
      # From the last "Test Files" on.
      summary=$(awk '/^ +Test Files  / { text = "" } { text = text $0 "\n" } END { printf "%s", text }' <<<"$2")
      grep -qE '^ +Tests  [0-9]+ failed' <<<"$summary" && red=1
      grep -qE '^ +Errors  [0-9]+ error' <<<"$summary" && broken=1
      # A file that does not load, or a hook that fails.
      grep -qE '⎯ Failed Suites [0-9]+ ⎯|^ *FAIL  .* \[ .* \]$' <<<"$2" && broken=1
      ;;
    e2e)
      awk '/^    \[[a-z]+\] › / && last ~ /^  [0-9]+ failed$/ { found = 1 } { last = $0 } END { exit !found }' <<<"$2" && red=1
      grep -qE '^  [0-9]+ (interrupted$|errors? (was|were) not a part of any test)' <<<"$2" && broken=1
      ;;
    rust)
      grep '^test result: ' <<<"$2" | tail -n 1 | grep -qE '^test result: FAILED\. .* [1-9][0-9]* failed;' && red=1
      grep -qE '^error(\[E[0-9]+\])?: could not compile|\(signal: ' <<<"$2" && broken=1
      ;;
  esac
  [ -n "$red" ] || broken=1
  echo "${red:+red} ${broken:+broken}"
}

verdict() {
  local name plain judged list
  local checks='' lanes='' red='' broken='' missing='' unbuilt=''
  for name in format lint rustfmt clippy app appcheck; do
    case ${!name} in
      success) ;;
      failure) checks="$checks $name" ;;
      *) case $name in app*) unbuilt="$unbuilt $name" ;; *) missing="$missing $name" ;; esac ;;
    esac
  done
  for name in unit browser e2e rust; do
    echo "== $name: ${!name:-skipped}"
    case ${!name} in
      success | failure) ;;
      *)
        missing="$missing $name"
        continue
        ;;
    esac
    plain=$(sed $'s/\033\\[[0-9;]*m//g' "$RUNNER_TEMP/nvk-$name.log")
    case $name in
      unit | browser)
        grep -E '^ +(Test Files|Tests|Errors)  ' <<<"$plain" | tail -n 3
        list='^ *FAIL  '
        ;;
      e2e)
        grep -E '^  [0-9]+ (failed|flaky|interrupted|skipped|did not run|passed|errors?)( |$)' <<<"$plain"
        list='^    \[[a-z]+\] › '
        ;;
      rust)
        grep '^test result: ' <<<"$plain"
        list='^test .* \.\.\. FAILED$'
        ;;
    esac
    [ "${!name}" = failure ] || continue
    lanes="$lanes $name"
    grep -E "$list" <<<"$plain" | sort -u | head -n 200
    judged=$(judge "$name" "$plain")
    case $judged in red*) red="$red $name" ;; esac
    case $judged in *broken) broken="$broken $name" ;; esac
  done
  echo

  # The build runs only when nothing before it has failed.
  if [ -n "$unbuilt" ] && [ -n "$checks$red$broken$missing" ]; then
    case $unbuilt in *'app '*) echo 'The app is not built, by design: that needs every step before it to pass.' ;; esac
  else
    missing="$missing$unbuilt"
  fi

  case $GITHUB_REF_NAME in
    try/*-red) ;;
    *)
      list=$checks$lanes
      [ -z "$list" ] || error Failed "${list:1}"
      # A step that was skipped fails no job by itself.
      if [ -n "$missing" ]; then
        error 'Not run' "${missing:1}"
        return 1
      fi
      if [ -z "$list" ]; then
        echo 'PASSED: every check and test step, and the app build.'
        # As mac-runner.yml leaves them out. Goes with the exclusions.
        echo 'Left out on the Mac: src/__tests__/utils/scrollable-display-math.browser.test.ts (P0-29), e2e/tests/invariants/place.spec.ts (P0-31).'
      fi
      return 0
      ;;
  esac
  if [ -n "$red" ] && [ -z "$checks$broken$missing" ]; then
    echo "EXPECTED RED: tests failed in${red}. This job ends failed, as a -red branch should."
    return 0
  fi
  [ -z "$red" ] || echo "Tests failed in${red}. Something else went wrong too:"
  [ -z "$checks" ] || error 'Not the expected red' "${checks:1} failed. That does not count as the failure this branch is for"
  [ -z "$broken" ] || error Broken "${broken:1} failed by something other than a test, such as a file that does not load, a beforeAll of Vitest, an unhandled error or code that does not compile. That does not count"
  [ -z "$missing" ] || error 'Not run' "${missing:1}, so this branch shows nothing about it"
  [ -n "$red$broken$missing" ] || error 'Not red' 'this is a -red branch and no test failed'
  return 1
}

clean() {
  local app=${GITHUB_WORKSPACE:?}/apps/readest-app
  stop
  local stopped=$?
  # The next checkout would delete these too. The test results hold traces with paths.
  rm -rf "$GITHUB_WORKSPACE/target" "$app/.next" "$app/out" "$app/test-results" "$app/playwright-report" && return $stopped
}

case ${1:-} in
  tools | port | verdict | clean) "$@" ;;
  *)
    echo "usage: $0 tools|port|verdict|clean" >&2
    exit 2
    ;;
esac
