# Proving the updater with a local release list

This shows, before any public release, that a real build of the app goes 0.1.0 → 0.1.1 → 0.1.2, skips a withdrawn release, jumps to an urgent one, refuses an older list and a changed file, and says so when there is nothing newer. It was run on 2026-12-27 on macOS (all twelve rows) and on an Android emulator (rows 1, 4 to 10), with a throwaway key; the results are in [backlog.md](backlog.md), rows "Native checkpoint 2". Run it again before a release that changes the updater.

The test builds have two uncommitted changes: a throwaway key, and our release address replaced by one on this machine. There is no setting for either, so nothing here can reach a release. Never commit them.

Paths are relative to `apps/readest-app/` of the worktree under test. Use one terminal for steps 1 to 6, because the variables stay in it. Take the heavy-work lock (`mkdir target/.nvk-heavy.lock` at the repository root, `rmdir` afterwards) around each build, and check `df -h /` before each: the watchdog limit is 6 GB free.

**Disk.** Do the Mac and the emulator one after the other, with the clean-up of `$PROOF/served` between them.

- Mac: about 2 GB above the 6 GB limit if `target/debug` holds a recent build, so 8 GB free is just enough. The three update files take 72 MB each and the app 223 MB. The rest is an allowance for what cargo writes again, which was not measured.
- Android: there is no Android build output on this machine (`target/aarch64-linux-android`), so the first build compiles everything. Nobody has measured it. Expect several GB, and have at least 15 GB free. Ask the Maintainer to clear build output first, and stop if the watchdog does.
- To delete between the steps: `$PROOF/served` and `$PROOF/Novikku-0.1.0.app` once the Mac table is done, each `$PROOF/<version>.apk` once `release` has copied it (keep 0.1.0, which is installed by hand). `target/aarch64-linux-android` can go when all is done. Leave `target/debug` alone: other work uses it.

## 1. A key and a folder, outside the repository

```bash
export PROOF="$(mktemp -d)/nvk-proof" && mkdir -p "$PROOF" && chmod 700 "$PROOF"
export TAURI_SIGNING_PRIVATE_KEY_PATH="$PROOF/key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(openssl rand -hex 24)"
node node_modules/@tauri-apps/cli/tauri.js signer generate --ci -w "$PROOF/key" -p "$TAURI_SIGNING_PRIVATE_KEY_PASSWORD" > /dev/null 2>&1
```

Don't print the key or its password. Tauri's bundler reads the key from another variable, so the build commands below set `TAURI_SIGNING_PRIVATE_KEY` to the key file's path for that one command.

## 2. The uncommitted changes

The tree must be clean first (`git status --short` prints nothing).

```bash
LOCAL='http://127.0.0.1:8799'
sed -i '' "s#https://github.com/novikku/novikku/releases/download#$LOCAL/releases/download#" src/novikku/updater/releaseIndex.ts src-tauri/src/novikku/accepted_index.rs
sed -i '' "s#https://raw.githubusercontent.com/novikku/novikku/updates/index.signed#$LOCAL/index.signed#" src/novikku/updater/check.ts
sed -i '' "s#REPLACE_WITH_NOVIKKU_UPDATER_PUBLIC_KEY#$(cat "$PROOF/key.pub")#" src-tauri/tauri.novikku.conf.json
git diff --stat   # four files: two lines each in releaseIndex.ts and accepted_index.rs, one in the others
```

If the Maintainer's key is in the overlay already, replace the value of `updater.pubkey` instead. The unit tests fail with these changes. That is expected: don't run them now.

## 3. macOS: three builds

The installed app is 0.1.0, so build it last: all three land in the same place. Debug builds, because Tauri's updater takes an `http` address in those only.

```bash
ARCH=$(uname -m | sed 's/arm64/aarch64/')
OUT="$(cd ../../target && pwd -P)/debug/bundle/macos"
for VERSION in 0.1.2 0.1.1 0.1.0; do
  sed -i '' -E "1,10s/\"version\": \"[^\"]+\"/\"version\": \"$VERSION\"/" package.json
  TAURI_SIGNING_PRIVATE_KEY="$PROOF/key" node scripts/nvk-build-env.mjs github -- \
    pnpm tauri build --debug --bundles app --config src-tauri/tauri.macos-nonestore.conf.json || break
  node scripts/nvk-update-proof.mjs release "$PROOF/served" "$VERSION" "darwin-$ARCH=$OUT/Novikku.app.tar.gz"
done
```

Then, in a second terminal with the same `PROOF`:

```bash
node scripts/nvk-update-proof.mjs serve "$PROOF/served"
```

It prints one line for each request, which is part of the proof.

## 4. macOS: what to do and what to see

**Launch the app by its real path**, in the main checkout's `target`. A worktree's `target` is a symbolic link, and through a link the updater fails before any request ("current_exe() that contains a symlink"):

```bash
cp -R "$OUT/Novikku.app" "$PROOF/Novikku-0.1.0.app"          # to start again from
open "$OUT/Novikku.app"                                      # $OUT is the real path
```

To start again from 0.1.0: quit the app, `rm -rf "$OUT/Novikku.app"`, `cp -R "$PROOF/Novikku-0.1.0.app" "$OUT/Novikku.app"`. The app's own data stays, the serial with it.

Prepare each list with `node scripts/nvk-update-proof.mjs index "$PROOF/served" <scenario>`. It prints the serial, which goes up each time. Then use About → Check Update.

| # | Start from | Prepare | Expected |
|---|---|---|---|
| 1 | 0.1.0 | `index … none` | About: "The release list of <today> has nothing newer for this device." The server shows `200 /index.signed` and nothing else |
| 2 | 0.1.0 | stop the server | About: "Failed to check for updates · Last successful check: <today>", never "nothing newer" |
| 3 | 0.1.0 | server on, `mv "$PROOF/served/index.signed" "$PROOF/away"` | The same after a 404. Move the file back |
| 4 | 0.1.0 | `index … steps` | The window offers 0.1.1, with "Test notes of 0.1.1" only. Install: the app restarts as 0.1.1 (About shows it) |
| 5 | 0.1.1 | nothing | It offers 0.1.2, and restarts as 0.1.2. Then: nothing newer |
| 6 | 0.1.0 | `index … withdrawn` | It offers 0.1.2 and does not mention 0.1.1 |
| 7 | 0.1.1 | the same | It says that the version in use was withdrawn, and offers 0.1.2 |
| 8 | 0.1.0 | `index … urgent` | It offers 0.1.2, marked urgent. Close the window |
| 9 | 0.1.0 | `node scripts/nvk-update-proof.mjs replay "$PROOF/served"` | The check fails: this is the first list, with a good signature and a lower serial. Restart the app and check again: it still fails |
| 10 | 0.1.0 | `index … steps`, then `nvk-update-proof.mjs tamper "$PROOF/served"` | It offers 0.1.1. Install: "Failed to download and install update", and the app is still 0.1.0. Then `nvk-update-proof.mjs restore "$PROOF/served"`, press the button again: it installs |
| 11 | 0.1.0 | `index … steps`, check once and close the window. Quit the app, then `echo 9999999999 > "$SEEN"` (below) | The check still works and offers 0.1.1: a file that is not signed counts for nothing. `head -c 40 "$SEEN"` shows a signature again |
| 12 | 0.1.0 | a book open in its own window, About from there | The update window opens and offers 0.1.1 |

For 7, reach 0.1.1 with `index … steps` first. For 11:

```bash
SEEN="$HOME/Library/Application Support/app.novikku/novikku-updater/accepted-index.signed"
```

Rows 2, 3 and 9 and a failed install also show "Open the download page", which leads to the releases page.

Also check that the page can't ask for the old commands. In the web inspector of the main window, each of these must be rejected as not allowed:

```js
const { invoke } = window.__TAURI_INTERNALS__;
await invoke('plugin:updater|check', {});
await invoke('plugin:native-bridge|install_package', { payload: { path: '/x' } });
await invoke('install_nightly_update', { endpoint: 'https://updates.invalid', channel: null });
```

And that the page can't touch the list that the app accepted last. This must fail as a forbidden path, with your own home folder in it:

```js
await invoke('plugin:fs|remove', { path: '<home>/Library/Application Support/app.novikku/novikku-updater/accepted-index.signed' });
```

## 5. Android emulator

The same three builds as APKs, each signed as an update file afterwards. `x86_64` emulators use the key `android-legacy` and the target `x86_64`; on Apple silicon the emulator is `android-arm64`:

```bash
APK=src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
rm -rf "$PROOF/served"
for VERSION in 0.1.2 0.1.1 0.1.0; do
  sed -i '' -E "1,10s/\"version\": \"[^\"]+\"/\"version\": \"$VERSION\"/" package.json
  node scripts/nvk-build-env.mjs github -- pnpm tauri android build --debug --apk -t aarch64 || break
  cp "$APK" "$PROOF/$VERSION.apk" || break
  node node_modules/@tauri-apps/cli/tauri.js signer sign "$PROOF/$VERSION.apk" > /dev/null
  node scripts/nvk-update-proof.mjs release "$PROOF/served" "$VERSION" "android-arm64=$PROOF/$VERSION.apk"
done
adb reverse tcp:8799 tcp:8799        # the emulator's 127.0.0.1:8799 is this machine's
adb install "$PROOF/0.1.0.apk"
```

Serve and check rows 1, 4, 5, 6, 8, 9 and 10. The first time, Android refuses the install and offers Settings: turn on "Allow from this source", go back, and press Download & Install again (the APK is downloaded again). After Update, Android shows "App installed" and does not restart the app: open it yourself. `adb shell dumpsys package app.novikku | grep versionName` then shows 0.1.1. Uninstalling removes the permission. To start again: `adb uninstall app.novikku`, then `adb install`. That removes the accepted list too, so for row 9 don't reinstall in between.

The page must not write where the checked APK waits, or touch the list the app accepted. On Android the accepted list is `/data/user/0/app.novikku/no_backup/novikku-updater/accepted-index.signed`, and the downloaded APK waits in `/data/user/0/app.novikku/cache/novikku-updater/`. With the web inspector (`chrome://inspect`), start an install, and while Android asks, run this in the page. It must be rejected with `permission denied: path not in filesystem scope: …`:

```js
await window.__TAURI_INTERNALS__.invoke('plugin:native-bridge|copy_uri_to_path', {
  payload: {
    uri: 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fx',
    dst: '/data/user/0/app.novikku/cache/x/../novikku-updater/a.apk',
  },
});
```

A `file://` source is refused before that, as `not a source to copy`, and so is a `content://` address that names the updater's folder. Removing, reading or renaming the accepted list or either folder from the page is refused as `forbidden path`. Since the path checks of P0-22 the page no longer reaches the bridge's own answer (`success: false`, "Not a destination for the page"): an earlier check refuses first.

The bridge's own rule has a unit test, `UpdaterFolderTest`, which runs with the plugin's other JVM tests: from `src-tauri/gen/android`, `./gradlew :tauri-plugin-native-bridge:testDebugUnitTest --tests '*UpdaterFolderTest'`.

If the debug APK is somewhere else, the build prints where.

## 6. Clean up

```bash
git checkout -- package.json src/novikku/updater src-tauri/src/novikku/accepted_index.rs src-tauri/tauri.novikku.conf.json
git status --short                   # nothing
rm -rf "$PROOF"                      # the key with it
rm -rf ~/Library/Application\ Support/app.novikku/novikku-updater
adb uninstall app.novikku
unset PROOF TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD
```

The second `rm` only tidies up: a real build has another key, for which a test list counts for nothing.

## Not covered

Windows (NSIS and portable), Linux (AppImage, deb, rpm) and the iOS notice. A release build differs in two ways: it wants a real key and `NVK_RELEASE_SERIAL`, and it follows GitHub's redirects, which a local server doesn't have.
