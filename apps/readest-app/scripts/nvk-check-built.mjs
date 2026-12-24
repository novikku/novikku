#!/usr/bin/env node
/**
 * Fails if a built app would reach a server, or report to one:
 *
 *   node scripts/nvk-check-built.mjs <out-dir> <unpacked app or binary...>
 *   node scripts/nvk-check-built.mjs <out-dir> --web-only
 *
 * <out-dir> is the web export the app embeds. It holds the build record that
 * next.config.mjs writes from the values the build resolved, whichever .env
 * file or CI secret they came from. The web, Node and Supabase addresses in it
 * must be the dead ones, and no PostHog key or Sentry DSN may be set.
 *
 * Every path is also searched, byte by byte, for a Sentry DSN and a PostHog
 * key. Give the unpacked APK or IPA, or the .app: the DSN is compiled into the
 * native code, not into <out-dir>. `--web-only` leaves the app out, and says so.
 * Gzip files are read; other archives and disk images must be unpacked first.
 * Assets Tauri embeds in a binary are compressed and are not seen there.
 */
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { DEAD_ADDRESSES } from './nvk-channels.mjs';
import { filesAt, problemLine, recordsIn, searchFile } from './nvk-files.mjs';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const KEYS = [
  ['Sentry DSN', /https?:\/\/[0-9a-f]{32}(?::[0-9a-f]{32})?@[\w.-]+(?::\d+)?\/(?:[\w-]+\/)*\d+/],
  ['PostHog key', /phc_[A-Za-z0-9]{30,}/],
];

// The first bytes of what holds compressed files.
const PACKED = [
  ['zip archive', /^PK(\x03\x04|\x05\x06)/],
  ['xz stream', /^\xfd7zXZ\0/],
  ['bzip2 stream', /^BZh[1-9]1AY&SY/],
  ['zstd stream', /^\x28\xb5\x2f\xfd/],
  ['7z archive', /^7z\xbc\xaf\x27\x1c/],
  ['rar archive', /^Rar!\x1a\x07/],
  ['squashfs image', /^hsqs/],
  ['AppImage', /^\x7fELF[\s\S]{4}AI[\x01\x02]/],
  ['package', /^(xar!|MSCF\0\0\0\0|!<arch>\ndebian-binary|\xed\xab\xee\xdb)/],
  ['Windows installer', /^\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1/],
];

const [outDir, ...rest] = process.argv.slice(2);
const webOnly = rest.length === 1 && rest[0] === '--web-only';
const apps = webOnly ? [] : rest;
if (!outDir || outDir.startsWith('--') || !rest.length || apps.some((app) => app.startsWith('--'))) {
  fail('usage: node scripts/nvk-check-built.mjs <out-dir> (<unpacked app or binary...> | --web-only)');
}

const problems = new Set();
const records = [];
const addresses = [DEAD_ADDRESSES.web, DEAD_ADDRESSES.node];
const seen = new Set();

const searchKeys = (text, name) => {
  // Without the zero bytes, UTF-16 strings (Android's binary XML) read too.
  const narrow = text.replaceAll('\0', '');
  for (const [kind, pattern] of KEYS) {
    if (pattern.test(text) || pattern.test(narrow)) problems.add(`${name}: holds a ${kind}`);
  }
};

/** A gzip file can be read here, unlike other containers. */
const searchGzip = (bytes, name) => {
  let content;
  try {
    content = gunzipSync(bytes);
  } catch (error) {
    problems.add(`${name}: gzip that cannot be read: ${error.message}`);
    return;
  }
  const text = content.toString('latin1');
  if (text.startsWith('\x1f\x8b\x08')) searchGzip(content, name);
  else if (PACKED.some(([, magic]) => magic.test(text))) {
    problems.add(`${name}: holds a packed file, unpack it first`);
  } else searchKeys(text, name);
};

/** A disk image of macOS says what it is at its end. */
const isDiskImage = (file) => {
  const handle = openSync(file, 'r');
  try {
    const { size } = fstatSync(handle);
    const tail = Buffer.alloc(4);
    return size >= 512 && readSync(handle, tail, 0, 4, size - 512) === 4 && `${tail}` === 'koly';
  } finally {
    closeSync(handle);
  }
};

try {
  for (const [i, path] of [outDir, ...apps].entries()) {
    const files = filesAt(path, { linksInside: i > 0 });
    if (!files.length) problems.add(`${path}: no files`);
    for (const file of files) {
      if (isDiskImage(file)) problems.add(`${file}: a disk image, unpack it first`);
      searchFile(file, (text, first) => {
        if (first) {
          const packed = PACKED.find(([, magic]) => magic.test(text));
          if (packed) problems.add(`${file}: a ${packed[0]}, unpack it first`);
          if (text.startsWith('\x1f\x8b\x08')) searchGzip(readFileSync(file), file);
        }
        searchKeys(text, file);
        if (i > 0) return;
        records.push(...recordsIn(text));
        // The app's own code, not its source maps, which keep commented-out lines.
        if (file.endsWith('.js')) {
          for (const address of addresses) if (text.includes(address)) seen.add(address);
        }
      });
    }
  }
} catch (error) {
  fail(problemLine(error.message));
}

/** A value of the record as it may be printed: quoted, and without a password. */
const shown = (value = '') => JSON.stringify(value.replace(/\/\/[^/?#]*@/, '//'));

if (!records.length) problems.add(`${outDir}: no build record: not a build of this app`);
for (const record of records) {
  for (const [name, dead] of Object.entries(DEAD_ADDRESSES)) {
    if (record[name] !== dead) {
      problems.add(`the build resolved ${name} to ${shown(record[name])}, not ${dead}`);
    }
  }
  for (const name of ['posthog', 'sentry']) {
    if (record[name] !== 'unset') problems.add(`the build had a ${name} key set`);
  }
}
// The record takes the code's defaults from nvk-channels.mjs; the code itself
// must still hold them.
for (const address of addresses) {
  if (!seen.has(address)) problems.add(`${outDir}: the app's code does not hold ${address}`);
}

if (problems.size) fail([...problems].map(problemLine).join('\n'));
console.log(
  webOnly
    ? `NVK: dead addresses and no key in ${outDir}; no app was checked`
    : `NVK: dead addresses and no key in ${[outDir, ...apps].join(', ')}`,
);
