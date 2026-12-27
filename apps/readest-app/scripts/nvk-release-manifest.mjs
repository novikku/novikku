#!/usr/bin/env node
/**
 * Writes a release's latest.json from the release's own files, and prints the
 * arguments for scripts/nvk-release-index.mjs:
 *
 *   node scripts/nvk-release-manifest.mjs <version> <dir> <latest.json> <notes.json>
 *   node scripts/nvk-release-manifest.mjs check <version> <dir>
 *
 * `check` runs before anything is signed. <dir> must hold the files of a release
 * and nothing else: the build jobs that made them run other people's code, and
 * whatever the updater key signs, the apps take. The release index is signed with
 * the same key, so a file that starts like one (with `{`) is refused.
 *
 * <dir> holds the files as they were published, each with its .sig: give a
 * download of the release, so that the hashes are of what people get. There is
 * one entry under each platform key of src-tauri/src/novikku/platform.rs, all of
 * which release.yml builds; a missing file stops the release.
 */
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { notesOf } from './nvk-release-notes.mjs';

const RELEASES = 'https://github.com/novikku/novikku/releases/download';

/** The end of each key's file name, after `Novikku_<version>_`. */
const FILES = {
  'android-arm64': 'arm64.apk',
  'android-armv7': 'armv7.apk',
  'android-legacy': 'legacy.apk',
  'darwin-aarch64': 'universal.app.tar.gz',
  'darwin-x86_64': 'universal.app.tar.gz',
  'ios-aarch64-ipa': 'aarch64.ipa',
  'linux-aarch64-appimage': 'aarch64.AppImage',
  'linux-aarch64-deb': 'arm64.deb',
  'linux-aarch64-rpm': 'aarch64.rpm',
  'linux-x86_64-appimage': 'amd64.AppImage',
  'linux-x86_64-deb': 'amd64.deb',
  'linux-x86_64-rpm': 'x86_64.rpm',
  'windows-aarch64-nsis': 'arm64-setup.exe',
  'windows-aarch64-portable': 'arm64-portable.exe',
  'windows-x86_64-nsis': 'x64-setup.exe',
  'windows-x86_64-portable': 'x64-portable.exe',
};

const sha256 = async (file) => {
  const hash = createHash('sha256');
  for await (const piece of createReadStream(file)) hash.update(piece);
  return hash.digest('hex');
};

const namesOf = (version) =>
  Object.entries(FILES).map(([key, end]) => [key, `Novikku_${version}_${end}`]);

/** Whether a file starts like JSON, after a byte order mark and blanks, or is blank. */
const startsLikeAnIndex = (file) => {
  const head = Buffer.alloc(4096);
  const handle = openSync(file, 'r');
  try {
    const length = readSync(handle, head, 0, head.length, 0);
    const text = head.toString('utf8', 0, length).replace(/^\s+/, '');
    return !text || text.startsWith('{');
  } finally {
    closeSync(handle);
  }
};

const check = (version, dir) => {
  const expected = new Set([
    ...namesOf(version).map(([, name]) => name),
    `Novikku_${version}_universal.dmg`,
  ]);
  const found = readdirSync(dir, { withFileTypes: true });
  const extra = found.filter((entry) => !entry.isFile() || !expected.has(entry.name));
  const missing = [...expected].filter((name) => !found.some((entry) => entry.name === name));
  const problems = [
    ...(extra.length ? [`not of the release: ${extra.map(({ name }) => name).join(', ')}`] : []),
    ...(missing.length ? [`the release lacks ${missing.join(', ')}`] : []),
  ];
  if (problems.length) throw new Error(problems.join('; '));
  const indexes = [...expected].filter((name) => startsLikeAnIndex(join(dir, name)));
  if (indexes.length) throw new Error(`starts like a release index: ${indexes.join(', ')}`);
};

const write = async (version, dir, out, notes) => {
  if (!notes) throw new Error('usage: <version> <dir> <latest.json> <notes.json>');
  const names = namesOf(version);
  const missing = names
    .flatMap(([, name]) => [name, `${name}.sig`])
    .filter((name) => !existsSync(join(dir, name)));
  if (missing.length) throw new Error(`the release lacks ${[...new Set(missing)].join(', ')}`);

  const platforms = {};
  const hashes = [];
  for (const [key, name] of names) {
    const signature = readFileSync(join(dir, `${name}.sig`), 'utf8').trim();
    if (!/^[A-Za-z0-9+/]+=*$/.test(signature)) throw new Error(`${name}.sig is no signature`);
    platforms[key] = { signature, url: `${RELEASES}/v${version}/${name}` };
    hashes.push(`--platform=${key}=${await sha256(join(dir, name))}`);
  }
  const manifest = {
    version,
    notes: notesOf(notes, version).join('\n'),
    pub_date: new Date().toISOString(),
    platforms,
  };
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(hashes.join('\n'));
};

const args = process.argv.slice(2);
try {
  if (args[0] === 'check') check(args[1], args[2]);
  else await write(...args);
} catch (error) {
  console.error(`nvk-release-manifest: ${error.message}`);
  process.exitCode = 1;
}
