#!/usr/bin/env node
/**
 * Writes the release index that the app's updater reads. The file's shape and
 * rules are in src/novikku/updater/index.ts, whose own check decides here what is
 * valid: this script writes nothing that the app would refuse.
 *
 *   node scripts/nvk-release-index.mjs init <index.json>
 *   node scripts/nvk-release-index.mjs add <index.json> --version=0.1.1 --date=2026-12-24 \
 *     --platform=darwin-aarch64 --platform=android-arm64 --note='What changed' [--status=urgent]
 *   node scripts/nvk-release-index.mjs mark <index.json> --version=0.1.1 --status=withdrawn
 *
 * `add` takes only a version above every one in the index, and at least one
 * platform. Add a release once all its platforms are built. The addresses follow
 * from the version. `mark` also takes `normal`, to undo a mark.
 *
 * Signing is a separate step. The signature covers the exact bytes of the file,
 * and the same releases always give the same bytes. CI is to run this script,
 * then sign the file with the Maintainer's updater key (`tauri signer sign`,
 * which writes <index.json>.sig), then publish the two together. Any change to
 * the file, `mark` included, needs a new signature. This script never sees a key.
 *
 * The arguments may come from a release event, so they are not trusted. Nothing
 * here runs a command, the file has to be inside the working folder, and an error
 * is one line with no control characters, so that it can't hold a command to
 * GitHub Actions. In a workflow, pass them through `env:` and quote them; a
 * `${{ … }}` inside `run:` is executed before this script can see it. Write a
 * value as `--name=value`: one that starts with a hyphen is refused otherwise.
 */
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import semver from 'semver';
import { manifestAddress, parseReleaseIndex } from '../src/novikku/updater/index.ts';

const USAGE = 'usage: node scripts/nvk-release-index.mjs init|add|mark <index.json> [--name=value ...]';

/** The options of each command: whether one is required, and whether it repeats. */
const COMMANDS = {
  init: {},
  add: {
    version: { required: true },
    date: { required: true },
    platform: { multiple: true },
    note: { multiple: true },
    status: {},
  },
  mark: { version: { required: true }, status: { required: true } },
};

const readArguments = (args) => {
  const [command, ...rest] = args;
  if (!Object.hasOwn(COMMANDS, command ?? '')) throw new Error(USAGE);
  const options = COMMANDS[command];
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    // All as lists, so that a repeated option is seen and not overwritten.
    options: Object.fromEntries(
      Object.keys(options).map((name) => [name, { type: 'string', multiple: true }]),
    ),
  });
  if (positionals.length !== 1) throw new Error(USAGE);
  for (const [name, { required, multiple }] of Object.entries(options)) {
    const given = values[name] ?? [];
    if (required && !given.length) throw new Error(`--${name} is missing`);
    if (!multiple && given.length > 1) throw new Error(`--${name} is given more than once`);
    values[name] = multiple ? given : given[0];
  }
  return { command, name: positionals[0], values };
};

/** The real path of a .json file inside the working folder, links resolved. */
const insideWorkingFolder = (name) => {
  if (extname(name) !== '.json') throw new Error('the index has to be a .json file');
  const root = realpathSync('.');
  const leaves = (path) => {
    const from = relative(root, path);
    return from === '..' || from.startsWith(`..${sep}`) || isAbsolute(from);
  };
  const wanted = resolve(name);
  // Before touching the disk outside, then again with the folder's links resolved.
  if (isAbsolute(name) || leaves(resolve(root, name))) {
    throw new Error('the index has to be inside the working folder');
  }
  const file = join(realpathSync(dirname(wanted)), basename(wanted));
  if (leaves(file)) throw new Error('the index has to be inside the working folder');
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('the index is a symbolic link');
  }
  return file;
};

/** The one way an index is written: known fields only, in a fixed order. */
const format = ({ releases }) => {
  const sorted = [...releases].sort((a, b) => semver.compare(a.version, b.version));
  const entries = sorted.map(({ version, date, status, notes, platforms }) => ({
    version,
    date,
    status,
    notes,
    platforms: Object.fromEntries(
      Object.keys(platforms)
        .sort()
        .map((key) => [key, platforms[key]]),
    ),
  }));
  return `${JSON.stringify({ format: 1, releases: entries }, null, 2)}\n`;
};

const read = (file) => {
  const text = readFileSync(file, 'utf8');
  const index = parseReleaseIndex(text);
  // Rewriting would drop a field this script doesn't know.
  if (format(index) !== text) throw new Error('the index is not in the format of this script');
  return index;
};

const add = (index, { version, date, platform, note, status = 'normal' }) => {
  const highest = index.releases.at(-1)?.version;
  if (!semver.valid(version)) throw new Error('--version is not a version');
  if (highest && semver.lte(version, highest)) {
    throw new Error(`version ${version} is not above ${highest}`);
  }
  const address = manifestAddress(version);
  const platforms = Object.fromEntries(platform.map((key) => [key, address]));
  index.releases.push({ version, date, status, notes: note, platforms });
};

const mark = (index, { version, status }) => {
  const release = index.releases.find((entry) => entry.version === version);
  if (!release) throw new Error(`there is no release ${version}`);
  release.status = status;
};

const main = () => {
  const { command, name, values } = readArguments(process.argv.slice(2));
  const file = insideWorkingFolder(name);
  const index = command === 'init' ? { releases: [] } : read(file);
  if (command === 'add') add(index, values);
  if (command === 'mark') mark(index, values);
  const text = format(index);
  // The app's own check, on what is about to be written.
  parseReleaseIndex(text);
  writeFileSync(file, text, { flag: command === 'init' ? 'wx' : 'w' });
};

try {
  main();
} catch (error) {
  const line = String(error.message).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
  console.error(`nvk-release-index: ${line}`);
  process.exitCode = 1;
}
