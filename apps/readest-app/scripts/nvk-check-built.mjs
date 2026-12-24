#!/usr/bin/env node
/**
 * Fails if a built app would reach a server, or report to one:
 *
 *   node scripts/nvk-check-built.mjs <out-dir> [unpacked dir or binary...]
 *
 * <out-dir> is the web export the app embeds. It holds the build record that
 * next.config.mjs writes from the values the build resolved, whichever .env
 * file or CI secret they came from. The web, Node and Supabase addresses in it
 * must be the dead ones, and no PostHog key or Sentry DSN may be set.
 *
 * Every path is also searched, byte by byte, for a Sentry DSN and a PostHog
 * key. Give the unpacked APK or IPA, or the .app, as further paths: the DSN is
 * compiled into the native code, not into <out-dir>. Unpack archives first.
 * Assets Tauri embeds in a binary are compressed and are not seen there.
 */
import { DEAD_ADDRESSES } from './nvk-channels.mjs';
import { filesAt, readBytes, recordsIn } from './nvk-files.mjs';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const KEYS = [
  ['Sentry DSN', /https?:\/\/[0-9a-f]{32}(?::[0-9a-f]{32})?@[\w.-]+(?::\d+)?\/(?:[\w-]+\/)*\d+/],
  ['PostHog key', /phc_[A-Za-z0-9]{30,}/],
];

const paths = process.argv.slice(2);
if (!paths.length) {
  fail('usage: node scripts/nvk-check-built.mjs <out-dir> [unpacked dir or binary...]');
}

const problems = [];
const records = [];
const addresses = [DEAD_ADDRESSES.web, DEAD_ADDRESSES.node];
const seen = new Set();
try {
  for (const [i, path] of paths.entries()) {
    const files = filesAt(path);
    if (!files.length) problems.push(`${path}: no files`);
    for (const file of files) {
      const text = readBytes(file);
      if (/\.(apk|aab|ipa|zip|jar)$/i.test(file) && text.startsWith('PK')) {
        if (i > 0 && file === path) problems.push(`${file}: unpack it first`);
        else problems.push(`${file}: a packed archive inside, unpack it first`);
      }
      // Without the zero bytes, UTF-16 strings (Android's binary XML) read too.
      const narrow = text.replaceAll('\0', '');
      for (const [kind, pattern] of KEYS) {
        if (pattern.test(text) || pattern.test(narrow)) problems.push(`${file}: holds a ${kind}`);
      }
      if (i > 0) continue;
      records.push(...recordsIn(text));
      // The app's own code, not its source maps, which keep commented-out lines.
      if (file.endsWith('.js')) {
        for (const address of addresses) if (text.includes(address)) seen.add(address);
      }
    }
  }
} catch (error) {
  fail(error.message);
}

if (!records.length) problems.push(`${paths[0]}: no build record: not a build of this app`);
for (const record of records) {
  for (const [name, dead] of Object.entries(DEAD_ADDRESSES)) {
    if (record[name] !== dead) {
      problems.push(`the build resolved ${name} to "${record[name]}", not ${dead}`);
    }
  }
  for (const name of ['posthog', 'sentry']) {
    if (record[name] !== 'unset') problems.push(`the build had a ${name} key set`);
  }
}
// The record takes the code's defaults from nvk-channels.mjs; the code itself
// must still hold them.
problems.push(
  ...addresses
    .filter((address) => !seen.has(address))
    .map((address) => `${paths[0]}: the app's code does not hold ${address}`),
);

if (problems.length) fail([...new Set(problems)].join('\n'));
console.log(`NVK: dead addresses and no key in ${paths.join(', ')}`);
