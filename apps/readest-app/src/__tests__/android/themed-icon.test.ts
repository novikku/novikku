// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Regression guard for the Android themed ("Material You" / monochrome) launcher
 * icon (issue #4733).
 *
 * Android 13+ recolors the adaptive icon's `<monochrome>` layer with a
 * wallpaper-derived tint when the user enables themed icons. Support for it was
 * originally added in #2122/#2153 (the `ic_launcher_monochrome.png` assets) and
 * wired into the source adaptive icon, but #2353 ("fixed Android launcher icon
 * size") rewrote the *committed* `gen/` adaptive icon to inset the foreground
 * and silently dropped the `<monochrome>` layer — so themed icons stopped
 * working in shipped builds.
 *
 * The CI/release flow regenerates `gen/android` from scratch
 * (`tauri android init` + `tauri icon`) and then `git checkout .` to restore the
 * *tracked* customizations. `tauri icon` does not emit a monochrome layer, so
 * the themed icon only survives if both the adaptive-icon XML and the
 * monochrome mipmaps are tracked under `gen/`.
 *
 * Invariants:
 *  1. The committed adaptive icon declares a `<monochrome>` layer pointing at
 *     `@drawable/ic_launcher_monochrome`.
 *  2. Every resource the adaptive icon names is tracked under `gen/`, so CI's
 *     `git checkout .` brings back our art over what `tauri icon` generated.
 */

const appRoot = process.cwd();
const resRoot = resolve(appRoot, 'src-tauri/gen/android/app/src/main/res');

describe('Android themed (monochrome) launcher icon', () => {
  it('declares a <monochrome> layer in the adaptive icon', () => {
    const xml = readFileSync(resolve(resRoot, 'mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
    expect(xml).toMatch(/<monochrome\b/);
    expect(xml).toMatch(/@drawable\/ic_launcher_monochrome/);
  });

  it('does not name the foreground after the one in the Tauri template', () => {
    // `tauri android init` writes drawable-v24/ic_launcher_foreground.xml, which
    // Android picks over a drawable/ file of the same name.
    const xml = readFileSync(resolve(resRoot, 'mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
    expect(xml).toMatch(/<foreground android:drawable="@drawable\/ic_novikku_foreground"\/>/);
  });

  it('tracks every resource the adaptive icon names', () => {
    const tracked = execFileSync('git', ['ls-files', resRoot], { encoding: 'utf8' });
    for (const file of [
      'drawable/ic_novikku_foreground.xml',
      'drawable/ic_launcher_monochrome.xml',
      'values/ic_launcher_background.xml',
    ]) {
      expect(tracked).toContain(file);
    }
  });
});
