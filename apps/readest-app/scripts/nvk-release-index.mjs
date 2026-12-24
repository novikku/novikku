#!/usr/bin/env node
/**
 * Writes the release index that the app's updater reads. The file's shape and
 * rules are in src/novikku/updater/index.ts, whose own check decides here what is
 * valid: this script writes nothing that the app would refuse.
 *
 *   node scripts/nvk-release-index.mjs init <index.json>
 *   node scripts/nvk-release-index.mjs add <index.json> --version=0.1.1 --date=2026-12-24 \
 *     --platform=darwin-aarch64=<sha256> --platform=android-arm64=<sha256> \
 *     --note='What changed' [--status=urgent] [--expect-version=0.1.1]
 *   node scripts/nvk-release-index.mjs mark <index.json> --version=0.1.1 --status=withdrawn
 *   node scripts/nvk-release-index.mjs platforms <index.json> --version=0.1.1 --platform=...
 *
 * `add` takes only a version above every one in the index, and at least one
 * platform, each with the SHA-256 of the file that the updater downloads for it.
 * Add a release once all its platforms are built. The addresses follow from the
 * version, so the release's tag must be `v<version>`. `--expect-version` is the
 * same version from its source, package.json at the tag; `add` stops if the two
 * differ. `mark` also takes `normal`, to undo a mark. `platforms` corrects an
 * entry: it replaces all of the release's platforms with the ones given.
 *
 * Every write raises the serial, by which the app tells an old index from a new
 * one. It is the time of the write, or one more than the last serial if that is
 * higher. If the last one is over a day ahead of this clock, one of the two clocks
 * was wrong, and the write is refused: `--serial-after-clock-error` counts on from
 * it instead. A clock that is wrong and far ahead at the moment of writing can't
 * be noticed, as it looks like time having passed. Every later serial then counts
 * on from that future time. The app only compares serials, so that does no harm.
 *
 * Signing is a separate step. The signature covers the exact bytes of the file,
 * and the same releases always give the same bytes, apart from the serial. CI is
 * to run this script, then sign the file with the Maintainer's updater key
 * (`tauri signer sign`, which writes <index.json>.sig), then publish the two
 * together. Any change to the file, `mark` included, needs a new signature. This
 * script never sees a key.
 *
 * The index file is not trusted until its signature was checked. This script
 * doesn't do that: whoever calls it verifies the existing index first. Otherwise
 * CI would sign whatever someone had put into it.
 *
 * The arguments may come from a release event, so they are not trusted either.
 * Nothing here runs a command, and no message repeats an argument or a text from
 * the index, because GitHub Actions obeys commands it finds in a log. The file has
 * to be inside the working folder: a workflow must `cd` to the folder that holds
 * the index. In a workflow, pass the arguments through `env:` and quote them; a
 * `${{ … }}` inside `run:` is executed before this script can see it. Write a
 * value as `--name=value`: one that starts with a hyphen is refused otherwise.
 */
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import semver from 'semver';
import { manifestAddress, parseReleaseIndex, ReleaseIndexError } from '../src/novikku/updater/index.ts';

const USAGE =
  'usage: node scripts/nvk-release-index.mjs init|add|mark|platforms <index.json> [--name=value ...]';

// What the app asks for: the keys of src/helpers/updater.ts, and <os>-<arch> as
// Tauri's updater names the desktop targets of release.yml. The app itself takes
// any key; the list is here because a misspelt one would leave its platform "up to
// date" without a word.
const PLATFORM_KEYS = [
  'android-arm64',
  'android-armv7',
  'android-legacy',
  'darwin-aarch64',
  'darwin-x86_64',
  'linux-aarch64',
  'linux-aarch64-appimage',
  'linux-x86_64',
  'linux-x86_64-appimage',
  'windows-aarch64',
  'windows-aarch64-portable',
  'windows-x86_64',
  'windows-x86_64-portable',
];

const DAY = 24 * 60 * 60;
/** Serials that look like a time in Unix seconds: from 2020 to 2100. */
const TIMES = [Date.UTC(2020) / 1000, Date.UTC(2100) / 1000];

const CLOCK = { 'serial-after-clock-error': { type: 'boolean' } };

/** The options of each command: whether one is required, and whether it repeats. */
const COMMANDS = {
  init: {},
  add: {
    version: { required: true },
    'expect-version': {},
    date: { required: true },
    platform: { multiple: true },
    note: { multiple: true },
    status: {},
    ...CLOCK,
  },
  mark: { version: { required: true }, status: { required: true }, ...CLOCK },
  platforms: { version: { required: true }, platform: { required: true, multiple: true }, ...CLOCK },
};

/** A message of this script. It holds no text from an argument or from the index. */
class Refusal extends Error {}

const readArguments = (args) => {
  const [command, ...rest] = args;
  if (!Object.hasOwn(COMMANDS, command ?? '')) throw new Refusal(USAGE);
  const options = COMMANDS[command];
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    // All as lists, so that a repeated option is seen and not overwritten.
    options: Object.fromEntries(
      Object.entries(options).map(([name, { type = 'string' }]) => [name, { type, multiple: true }]),
    ),
  });
  if (positionals.length !== 1) throw new Refusal(USAGE);
  for (const [name, { required, multiple }] of Object.entries(options)) {
    const given = values[name] ?? [];
    if (required && !given.length) throw new Refusal(`--${name} is missing`);
    if (!multiple && given.length > 1) throw new Refusal(`--${name} is given more than once`);
    values[name] = multiple ? given : given[0];
  }
  return { command, name: positionals[0], values };
};

/** The real path of a .json file inside the working folder, links resolved. */
const insideWorkingFolder = (name) => {
  if (extname(name) !== '.json') throw new Refusal('the index has to be a .json file');
  const root = realpathSync('.');
  const leaves = (path) => {
    const from = relative(root, path);
    return from === '..' || from.startsWith(`..${sep}`) || isAbsolute(from);
  };
  const wanted = resolve(name);
  // Before touching the disk outside, then again with the folder's links resolved.
  if (isAbsolute(name) || leaves(resolve(root, name))) {
    throw new Refusal('the index has to be inside the working folder');
  }
  const file = join(realpathSync(dirname(wanted)), basename(wanted));
  if (leaves(file)) throw new Refusal('the index has to be inside the working folder');
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Refusal('the index is a symbolic link');
  }
  return file;
};

/** The one way an index is written: known fields only, in a fixed order. */
const format = ({ serial, releases }) => {
  const sorted = [...releases].sort((a, b) => semver.compare(a.version, b.version));
  const entries = sorted.map(({ version, date, status, notes, platforms }) => ({
    version,
    date,
    status,
    notes,
    platforms: Object.fromEntries(
      Object.keys(platforms)
        .sort()
        .map((key) => [
          key,
          { manifest: platforms[key].manifest, sha256: platforms[key].sha256 },
        ]),
    ),
  }));
  const index = { kind: 'novikku-release-index', format: 1, serial, releases: entries };
  return `${JSON.stringify(index, null, 2)}\n`;
};

const read = (file) => {
  const text = readFileSync(file, 'utf8');
  const index = parseReleaseIndex(text);
  // Rewriting would drop a field this script doesn't know.
  if (format(index) !== text) throw new Refusal('the index is not in the format of this script');
  return index;
};

/** The serial of the next write. See the top of this file. */
const nextSerial = (last, afterClockError) => {
  const now = Math.floor(Date.now() / 1000);
  if (last === undefined) return now;
  if (last < TIMES[0] || last > TIMES[1]) return last + 1;
  if (last > now + DAY && !afterClockError) {
    throw new Refusal(
      `the index's serial, ${last}, is more than a day ahead of this clock, ${now}: ` +
        'one of the two clocks was wrong. If this one is right, ' +
        'add --serial-after-clock-error to count on from that serial',
    );
  }
  return Math.max(last + 1, now);
};

/** The platforms of a release, from arguments of the form <key>=<sha256>. */
const platformsFrom = (args, version) => {
  const manifest = manifestAddress(version);
  const platforms = new Map();
  for (const arg of args) {
    const [key, sha256, ...rest] = arg.split('=');
    if (sha256 === undefined || rest.length) {
      throw new Refusal('a --platform is not <key>=<sha256>');
    }
    if (!PLATFORM_KEYS.includes(key)) {
      throw new Refusal(`a --platform is not a known platform: ${PLATFORM_KEYS.join(', ')}`);
    }
    if (platforms.has(key)) throw new Refusal('a platform is given twice');
    platforms.set(key, { manifest, sha256 });
  }
  return Object.fromEntries(platforms);
};

const add = (index, values) => {
  const { version, date, platform, note, status = 'normal' } = values;
  const expected = values['expect-version'];
  if (expected !== undefined && expected !== version) {
    throw new Refusal('the version is not the expected one');
  }
  if (!semver.valid(version)) throw new Refusal('--version is not a version');
  const highest = index.releases.at(-1)?.version;
  if (highest && semver.lte(version, highest)) {
    throw new Refusal('the version is not above every version in the index');
  }
  const platforms = platformsFrom(platform, version);
  index.releases.push({ version, date, status, notes: note, platforms });
};

const find = (index, version) => {
  const release = index.releases.find((entry) => entry.version === version);
  if (!release) throw new Refusal('there is no release with that version');
  return release;
};

const mark = (index, { version, status }) => {
  find(index, version).status = status;
};

const platforms = (index, { version, platform }) => {
  find(index, version).platforms = platformsFrom(platform, version);
};

const main = () => {
  const { command, name, values } = readArguments(process.argv.slice(2));
  const file = insideWorkingFolder(name);
  const index = command === 'init' ? { releases: [] } : read(file);
  if (command === 'add') add(index, values);
  if (command === 'mark') mark(index, values);
  if (command === 'platforms') platforms(index, values);
  index.serial = nextSerial(index.serial, values['serial-after-clock-error']);
  const text = format(index);
  // The app's own check, on what is about to be written.
  parseReleaseIndex(text);
  writeFileSync(file, text, { flag: command === 'init' ? 'wx' : 'w' });
};

/** What to print for an error. Messages of Node quote arguments and paths. */
const messageOf = (error) => {
  if (error instanceof Refusal || error instanceof ReleaseIndexError) return error.message;
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    return 'an option is not one this command takes';
  }
  if (error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
    return 'an option has the wrong kind of value: write --name=value';
  }
  if (error.syscall) return `the index file can't be read or written: ${error.code}`;
  return `unexpected ${error.name}`;
};

try {
  main();
} catch (error) {
  console.error(`nvk-release-index: ${messageOf(error)}`);
  process.exitCode = 1;
}
