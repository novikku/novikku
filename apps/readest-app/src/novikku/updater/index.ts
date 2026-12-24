/**
 * The release index, and the one function that chooses which release an
 * installed version is offered (docs/novikku/architecture.md §3.7).
 *
 * This file is the folder's only entry: name it as `@/novikku/updater`. The
 * folder will be left out of some builds, so it imports nothing from the UI,
 * Tauri or the build flags. `scripts/nvk-release-index.mjs`, which writes the
 * index, runs this file in Node: relative and package imports only.
 *
 * The index is one UTF-8 JSON file:
 *
 *   {
 *     "kind": "novikku-release-index",    // the first bytes, exactly as the script writes them
 *     "format": 1,
 *     "serial": 1766563200,               // goes up with every change; normally its time in Unix seconds
 *     "releases": [
 *       {
 *         "version": "0.1.1",             // X.Y.Z, at most 9999.999.999, listed once
 *         "date": "2026-12-24",
 *         "status": "normal",             // or "withdrawn", "urgent"
 *         "notes": ["Plain text", "…"],   // may be empty
 *         "platforms": {                  // at least one; the keys of latest.json
 *           "darwin-aarch64": {
 *             "manifest": "https://github.com/novikku/novikku/releases/download/v0.1.1/latest.json",
 *             "sha256": "<64 lower-case hex digits: the hash of this platform's update file>"
 *           }
 *         }
 *       }
 *     ]
 *   }
 *
 * - The order of the releases means nothing, and an empty list is a valid index.
 * - Fields this app doesn't know are ignored, so a later index may add some.
 *   Everything else, a new status included, needs a new `format`. An app that
 *   can't read an index fails, so the old address must keep serving format 1.
 * - One bad release fails the whole index. Skipping it would hide it: a
 *   misspelt "withdrawn" or "urgent" would look like an ordinary "nothing new".
 * - A manifest's address must be exactly `manifestAddress(version)`, so a release's
 *   tag must be `v<version>`. The check is here, not in the callers, so that no
 *   flow can miss it. It does not cover where that address redirects to.
 *
 * The signature is a separate minisign file over the exact bytes of the index
 * file. `src-tauri/src/novikku/release_index.rs` checks it. The same key signs the
 * update files, and only `kind` tells the two apart: the Maintainer's key must
 * never sign a test index.
 *
 * What a caller does:
 *
 * 1. Get the bytes and the signature, and have the Rust side verify them.
 * 2. Parse the text the Rust side returned, never the text it was given.
 * 3. Ask `checkSerial` whether the index is older than the last accepted one, and
 *    refuse it if so.
 * 4. Treat every error, and an older index, as a failed check: say so when a
 *    person asked, and otherwise log it and try again later. Never show or record
 *    it as "up to date". Whoever controls the network could then keep people on
 *    an old version. That holds for every failure of the request, a 404 included:
 *    a signed empty index will exist before the first release.
 * 5. Before a downloaded file is made executable, launched or handed to an
 *    installer, check its bytes against `sha256` and against its signature.
 *    latest.json is not signed, and a signature does not say which version a file
 *    is. A replaced latest.json can name the new version and carry the address and
 *    signature of an old build. Its version must equal the chosen one too, but
 *    only the hash shows that the file is that version.
 *
 * The serial stops an index that is older than the last accepted one, which still
 * has its good signature, from hiding newer releases or bringing back a withdrawn
 * one. It does not show that the last accepted index is still the newest. Whoever
 * controls the network can serve that same index for ever, and a new install can be
 * served any index from its compiled-in serial onwards: `checkSerial` accepts it,
 * and a release withdrawn or added since stays unknown. So the app must never word
 * an unchanged list as proof that nothing newer exists. It should show the date of
 * the list, from `serialDate`.
 *
 * The rule that the app is to keep (P0-04b):
 *
 * - Rust keeps the serial of the last accepted index in a file in the app's config
 *   folder. It is not in localStorage, and it is left out of sync and backups. An
 *   app that has none uses the lowest serial compiled into it.
 * - It is raised only after the signature was verified and the whole index parsed,
 *   and never lowered.
 * - So an index can't be started over at the same address. A true reset needs a new
 *   index address, in a release that people install by hand.
 */
import semver from 'semver';

const KIND = 'novikku-release-index';
const FORMAT = 1;
const STATUSES = ['normal', 'withdrawn', 'urgent'] as const;
const RELEASES = 'https://github.com/novikku/novikku/releases/download';
const PLATFORM_KEY = /^[a-z]\w*(-\w+)+$/;
const SHA256 = /^[0-9a-f]{64}$/;
/**
 * Android's versionCode is X * 1000000 + Y * 1000 + Z. With a part over 999, 0.1.1000
 * would have the code of 0.2.0, and 0.1.1500 would block it. A first part of five
 * digits is a slip, and no later release could be above it.
 */
const VERSION = /^\d{1,4}\.\d{1,3}\.\d{1,3}$/;
/** Serials that are a time in Unix seconds: from 2020 to 2100. */
const FIRST_TIME = Date.UTC(2020) / 1000;
const LAST_TIME = Date.UTC(2100) / 1000;

/** The largest index that is read. `release_index.rs` has the same limit. */
export const MAX_INDEX_BYTES = 1_048_576;

export type ReleaseStatus = (typeof STATUSES)[number];

export interface PlatformBuild {
  /** The address of the release's own latest.json. */
  manifest: string;
  /** The SHA-256 of this platform's update file, in lower-case hex. */
  sha256: string;
}

export interface Release {
  version: string;
  date: string;
  status: ReleaseStatus;
  /** Plain text. Show it as text, never as HTML. */
  notes: string[];
  platforms: Record<string, PlatformBuild>;
}

export interface ReleaseIndex {
  kind: typeof KIND;
  format: typeof FORMAT;
  serial: number;
  releases: Release[];
}

export type NextRelease =
  /** `step`: the next version. `urgent`: a jump, which may pass over others. */
  ({ kind: 'step' | 'urgent'; release: Release } & PlatformBuild) | { kind: 'up-to-date' };

/** The index can't be used. It never means that there is nothing new. */
export class ReleaseIndexError extends Error {
  override name = 'ReleaseIndexError';
  /** `unsupported-format`: only a newer app can read this index. */
  readonly reason: 'malformed' | 'unsupported-format';

  constructor(message: string, reason: 'malformed' | 'unsupported-format' = 'malformed') {
    super(message);
    this.reason = reason;
  }
}

/** Where a release has its latest.json: in its own files, under the tag v<version>. */
export const manifestAddress = (version: string) => `${RELEASES}/v${version}/latest.json`;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** X.Y.Z and nothing else: an index is for everyone, so it lists no pre-release. */
const isReleaseVersion = (value: unknown): value is string =>
  typeof value === 'string' && VERSION.test(value) && semver.valid(value) === value;

const isSerial = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

const isDate = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

function checkRelease(release: unknown, position: number): asserts release is Release {
  const need = (condition: boolean, message: string) => {
    if (!condition) throw new ReleaseIndexError(`Release index: entry ${position}: ${message}`);
  };
  need(isObject(release), 'not an object');
  const { version, date, status, notes, platforms } = release as Record<string, unknown>;
  need(isReleaseVersion(version), 'version is not X.Y.Z, at most 9999.999.999');
  need(isDate(date), 'date is not YYYY-MM-DD');
  need(STATUSES.includes(status as ReleaseStatus), `status is not one of ${STATUSES.join(', ')}`);
  need(
    Array.isArray(notes) && notes.every((n) => typeof n === 'string'),
    'notes are not a list of text',
  );
  need(isObject(platforms) && Object.keys(platforms).length > 0, 'no platforms');
  for (const [key, build] of Object.entries(platforms as Record<string, unknown>)) {
    need(PLATFORM_KEY.test(key), 'a platform key has other characters or no hyphen');
    need(isObject(build), 'a platform is not an object');
    const { manifest, sha256 } = build as Record<string, unknown>;
    need(manifest === manifestAddress(version as string), "an address is not this release's own");
    need(
      typeof sha256 === 'string' && SHA256.test(sha256),
      'a sha256 is not 64 lower-case hex digits',
    );
  }
}

function checkIndex(index: unknown): asserts index is ReleaseIndex {
  if (!isObject(index)) throw new ReleaseIndexError('Release index: not an object');
  if (index['kind'] !== KIND) throw new ReleaseIndexError(`Release index: kind is not ${KIND}`);
  if (index['format'] !== FORMAT) {
    throw new ReleaseIndexError(`Release index: format is not ${FORMAT}`, 'unsupported-format');
  }
  if (!isSerial(index['serial'])) {
    throw new ReleaseIndexError('Release index: serial is not a whole number');
  }
  const releases = index['releases'];
  if (!Array.isArray(releases)) throw new ReleaseIndexError('Release index: no list of releases');
  const seen = new Set<string>();
  releases.forEach((release: unknown, i) => {
    checkRelease(release, i + 1);
    if (seen.has(release.version)) {
      throw new ReleaseIndexError(`Release index: entry ${i + 1}: version is listed twice`);
    }
    seen.add(release.version);
  });
}

/** Reads the text of an index whose signature was verified. */
export const parseReleaseIndex = (text: string): ReleaseIndex => {
  if (new TextEncoder().encode(text).length > MAX_INDEX_BYTES) {
    throw new ReleaseIndexError(`Release index: too large, over ${MAX_INDEX_BYTES} bytes`);
  }
  let index: unknown;
  try {
    index = JSON.parse(text);
  } catch {
    // Without the parser's message, which quotes the text.
    throw new ReleaseIndexError('Release index: not JSON');
  }
  checkIndex(index);
  return index;
};

/**
 * Whether an index may be used, given the serial of the last accepted one: `older`
 * is a replay. The same serial is the same index again, which is accepted. `accept`
 * does not mean that this index is the newest one there is.
 */
export const checkSerial = (lastAccepted: number, index: ReleaseIndex): 'accept' | 'older' => {
  checkIndex(index);
  // Compared with NaN or undefined, no index would be older.
  if (!isSerial(lastAccepted)) {
    throw new Error('Release index: the last accepted serial is not a serial');
  }
  return index.serial < lastAccepted ? 'older' : 'accept';
};

/**
 * When the index was last written, for showing beside the result of a check. Null
 * if the serial is a plain number and no date.
 */
export const serialDate = (serial: number): Date | null =>
  serial >= FIRST_TIME && serial <= LAST_TIME ? new Date(serial * 1000) : null;

/**
 * The release to offer: among those newer than `installed` that have a build for
 * `platformKey` and are not withdrawn, the newest urgent one if there is any,
 * otherwise the oldest.
 *
 * Throws for an index that is not valid, and for an installed version that is
 * not semver, because then nothing can be said about what is newer.
 */
export const selectNextRelease = (
  installed: string,
  index: ReleaseIndex,
  platformKey: string,
): NextRelease => {
  // Again, for a caller that only cast parsed JSON to the type.
  checkIndex(index);
  const current = semver.parse(installed);
  if (!current) throw new Error('Release index: the installed version is not a version');
  // A nightly (X.Y.Z-YYYYMMDDHH, src/utils/version.ts) is built after X.Y.Z, so
  // that release is not newer. For any other pre-release it is.
  if (/^\d{10}$/.test(current.prerelease.join('.'))) current.prerelease = [];

  const candidates = index.releases
    .filter(
      ({ version, status, platforms }) =>
        status !== 'withdrawn' &&
        Object.keys(platforms).includes(platformKey) &&
        semver.compare(version, current) > 0,
    )
    .sort((a, b) => semver.compare(a.version, b.version));
  const urgent = candidates.filter(({ status }) => status === 'urgent').pop();
  const release = urgent ?? candidates[0];
  if (!release) return { kind: 'up-to-date' };
  const { manifest, sha256 } = release.platforms[platformKey]!;
  return { kind: urgent ? 'urgent' : 'step', release, manifest, sha256 };
};
