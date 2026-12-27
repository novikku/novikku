#!/usr/bin/env node
/**
 * Fails unless an app was built from the web export that was checked:
 *
 *   node scripts/nvk-check-embedded.mjs <out-dir> <unpacked app or binary...>
 *
 * Tauri embeds the export in the binary, with the assets compressed and their
 * paths as plain text. Each script's name holds a hash of its content, so an app
 * that holds the path of every script of <out-dir> embeds that export, or one
 * with the same scripts. Seen on a macOS debug build; no other system's binary
 * has been looked at.
 */
import { relative, sep } from 'node:path';
import { filesAt, problemLine, searchFile } from './nvk-files.mjs';

const fail = (message) => {
  console.error(problemLine(message));
  process.exit(1);
};

const [out, ...apps] = process.argv.slice(2);
if (!out || !apps.length) fail('usage: node scripts/nvk-check-embedded.mjs <out-dir> <app...>');

try {
  const missing = new Set(
    filesAt(out)
      .filter((file) => file.endsWith('.js'))
      .map((file) => `/${relative(out, file).split(sep).join('/')}`)
      .filter((path) => path.startsWith('/_next/static/')),
  );
  if (!missing.size) fail(`${out}: no web export (_next/static/*.js)`);
  for (const app of apps) {
    for (const file of filesAt(app, { linksInside: true })) {
      searchFile(file, (text) => {
        for (const [path] of text.matchAll(/\/_next\/static\/[^\0"'\s]*?\.js/g)) {
          missing.delete(path);
        }
        // A name with `.js` inside it is cut short above.
        for (const path of missing) if (path.indexOf('.js') < path.length - 3) {
          if (text.includes(path)) missing.delete(path);
        }
      });
    }
  }
  if (missing.size) {
    const some = [...missing].slice(0, 5).join(', ');
    fail(`${missing.size} scripts of ${out} are not in the app, so it was built from another: ${some}`);
  }
} catch (error) {
  fail(error.message);
}
console.log(`NVK: ${apps.join(', ')} embeds the scripts of ${out}`);
