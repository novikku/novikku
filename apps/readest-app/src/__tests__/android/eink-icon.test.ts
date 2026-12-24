import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Small e-ink readers such as the Xteink S4 (219 dpi) load tvdpi resources, and
 * the color book is a blur there. Their launchers read only the app's own icon,
 * so the black-and-white drawing replaces the adaptive icon's foreground for
 * that density. `src-tauri/gen` is ignored by git: a new resource has to be
 * force-added, or the release build ships without it.
 */
const res = resolve(process.cwd(), 'src-tauri/gen/android/app/src/main/res');
// NVK -->
// const drawing = resolve(res, 'mipmap-tvdpi/ic_launcher_foreground.xml');
const drawing = resolve(res, 'drawable-tvdpi/ic_novikku_foreground.xml');
// NVK <--
const parse = (path: string) =>
  new DOMParser().parseFromString(readFileSync(path, 'utf8'), 'application/xml');

describe('Android launcher icon on low-resolution e-ink', () => {
  it('has a drawing of its own under the name the adaptive icon loads', () => {
    expect(existsSync(drawing)).toBe(true);
    // NVK -->
    // const inset = parse(resolve(res, 'mipmap-anydpi-v26/ic_launcher.xml')).querySelector(
    //   'foreground > inset',
    // );
    // expect(inset?.getAttribute('android:drawable')).toBe('@mipmap/ic_launcher_foreground');
    const foreground = parse(resolve(res, 'mipmap-anydpi-v26/ic_launcher.xml')).querySelector(
      'foreground',
    );
    expect(foreground?.getAttribute('android:drawable')).toBe('@drawable/ic_novikku_foreground');
    // NVK <--
  });

  // NVK -->
  // it('is drawn in pure black', () => {
  it('is drawn in pure black on white', () => {
    // NVK <--
    const colors = [...parse(drawing).querySelectorAll('path')].flatMap((path) =>
      ['android:fillColor', 'android:strokeColor'].flatMap((name) => path.getAttribute(name) ?? []),
    );
    // NVK -->
    // expect(new Set(colors)).toEqual(new Set(['#000']));
    expect(new Set(colors)).toEqual(new Set(['#FFF', '#000']));
  });

  it('leaves sharper screens the color icon', () => {
    // Android prefers a denser file over the default one, so without an hdpi
    // copy every phone would load the tvdpi drawing.
    const color = readFileSync(resolve(res, 'drawable/ic_novikku_foreground.xml'), 'utf8');
    const hdpi = resolve(res, 'drawable-hdpi/ic_novikku_foreground.xml');
    expect(existsSync(hdpi) && readFileSync(hdpi, 'utf8')).toBe(color);
  });
  // NVK <--
});
