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

# Works in the bash 3.2 of macOS.
tools() {
  local missing=0 wanted have target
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

# The processes that stand in this checkout, but for this script and what called it. Every
# server and test process of a job starts there; nothing else on the Mac does.
of_this_checkout() {
  local here pid=$$ callers=' '
  here=$(cd "${GITHUB_WORKSPACE:?}" && pwd -P) || return
  while [ "${pid:-0}" -gt 1 ]; do
    callers="$callers$pid "
    pid=$(ps -o ppid= -p "$pid" | tr -d ' ')
  done
  lsof -nP -w -a -u "$(id -u)" -d cwd -Fpn 2>/dev/null |
    HERE=$here CALLERS=$callers awk '
      /^p/ { pid = substr($0, 2) }
      /^n/ {
        path = substr($0, 2) "/"
        if (index(path, ENVIRON["HERE"] "/") == 1 && !index(ENVIRON["CALLERS"], " " pid " ")) print pid
      }'
}

stop() {
  local signal pid pids
  # So that what this script calls does not stand in the checkout.
  cd / || return
  for signal in TERM KILL; do
    pids=$(of_this_checkout)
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

verdict() {
  local plain failing='^ *FAIL  |^ +\[[a-z]+\] › |^test .* \.\.\. FAILED'
  local count='^ *Tests  .*[0-9]+ failed|^ +[0-9]+ failed$|^test result: FAILED'
  local totals='^ *(Test Files|Tests)  |^ +[0-9]+ (failed|flaky|skipped|did not run|passed)|^test result: '
  local checks='' red='' broken='' missing='' name log
  for name in format lint rustfmt clippy; do
    case ${!name} in
      success) ;;
      failure) checks="$checks $name" ;;
      *) missing="$missing $name" ;;
    esac
  done
  for name in unit browser e2e rust; do
    log=$RUNNER_TEMP/nvk-$name.log
    echo "== $name: ${!name:-skipped}"
    case ${!name} in
      success | failure)
        plain=$(sed $'s/\033\\[[0-9;]*m//g' "$log")
        grep -E "$totals" <<<"$plain"
        [ "${!name}" = failure ] || continue
        if grep -qE "$count" <<<"$plain"; then
          red="$red $name"
          grep -E "$failing" <<<"$plain" | sort -u | head -n 200
        else
          broken="$broken $name"
        fi
        ;;
      *) missing="$missing $name" ;;
    esac
  done
  echo

  case $GITHUB_REF_NAME in
    try/*-red) ;;
    *)
      [ -z "$checks$red$broken" ] || error Failed "${checks:1}${checks:+ }${red:1}${red:+ }${broken:1}"
      [ -z "$missing" ] || error 'Not run' "${missing:1}"
      [ -n "$checks$red$broken$missing" ] || echo 'PASSED: every check and test step.'
      return 0
      ;;
  esac
  [ -z "$red" ] || echo "EXPECTED RED: tests failed in${red}. This job ends failed, as a -red branch should."
  [ -z "$checks" ] || error 'Not the expected red' "${checks:1} failed. That does not count as the failure this branch is for"
  [ -z "$broken" ] || error 'No failing test' "${broken:1} failed, but no test in it did: it broke before or beside its tests. That does not count"
  [ -z "$missing" ] || error 'Not run' "${missing:1}, so this branch shows nothing about it"
  [ -n "$red$broken$missing" ] || error 'Not red' 'this is a -red branch and no test failed'
  [ -n "$red" ] && [ -z "$checks$broken$missing" ]
}

clean() {
  local app=${GITHUB_WORKSPACE:?}/apps/readest-app
  stop
  # The next checkout would delete these too. The test results hold traces with paths.
  rm -rf "$GITHUB_WORKSPACE/target" "$app/.next" "$app/out" "$app/test-results" "$app/playwright-report"
}

case ${1:-} in
  tools | port | verdict | clean) "$@" ;;
  *)
    echo "usage: $0 tools|port|verdict|clean" >&2
    exit 2
    ;;
esac
