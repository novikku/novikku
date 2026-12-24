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
 *     "format": 1,
 *     "releases": [
 *       {
 *         "version": "0.1.1",             // X.Y.Z, listed once
 *         "date": "2026-12-24",
 *         "status": "normal",             // or "withdrawn", "urgent"
 *         "notes": ["Plain text", "…"],   // may be empty
 *         "platforms": {                  // at least one; the keys of latest.json
 *           "darwin-aarch64": "https://github.com/novikku/novikku/releases/download/v0.1.1/latest.json"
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
 * - An address must be exactly `manifestAddress(version)`. The check is here,
 *   not in the callers, so that no flow can miss it. It does not cover where
 *   that address redirects to, nor what the manifest says.
 *
 * The signature is a separate minisign file over the exact bytes of the index
 * file. `src-tauri/src/novikku/release_index.rs` checks it. What a caller does:
 *
 * 1. Get the bytes and the signature, and have the Rust side verify them.
 * 2. Parse the text the Rust side returned, never the text it was given.
 * 3. Treat every error, from the request, the Rust side or this file, as a
 *    failed check: say so when a person asked, and otherwise log it and try
 *    again later. Never show or record it as "up to date". Whoever controls the
 *    network could then keep people on an old version by serving rubbish.
 *
 * The signature does not say that the index is the newest. An old index, signed
 * at the time, still passes.
 */
import semver from 'semver';

const FORMAT = 1;
const STATUSES = ['normal', 'withdrawn', 'urgent'] as const;
const RELEASES = 'https://github.com/novikku/novikku/releases/download';
const PLATFORM_KEY = /^[a-z]\w*(-\w+)+$/;

/** The largest index that is read. `release_index.rs` has the same limit. */
export const MAX_INDEX_BYTES = 1_048_576;

export type ReleaseStatus = (typeof STATUSES)[number];

export interface Release {
  version: string;
  date: string;
  status: ReleaseStatus;
  /** Plain text. Show it as text, never as HTML. */
  notes: string[];
  /** The address of this release's own latest.json, by platform key. */
  platforms: Record<string, string>;
}

export interface ReleaseIndex {
  format: typeof FORMAT;
  releases: Release[];
}

export type NextRelease =
  /** `step`: the next version. `urgent`: a jump, which may pass over others. */
  { kind: 'step' | 'urgent'; release: Release; manifest: string } | { kind: 'up-to-date' };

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
  typeof value === 'string' && semver.valid(value) === value && !semver.prerelease(value);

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
  need(isReleaseVersion(version), 'version is not X.Y.Z');
  need(isDate(date), 'date is not YYYY-MM-DD');
  need(STATUSES.includes(status as ReleaseStatus), `status is not one of ${STATUSES.join(', ')}`);
  need(
    Array.isArray(notes) && notes.every((n) => typeof n === 'string'),
    'notes are not a list of text',
  );
  need(isObject(platforms) && Object.keys(platforms).length > 0, 'no platforms');
  for (const [key, address] of Object.entries(platforms as Record<string, unknown>)) {
    need(PLATFORM_KEY.test(key), 'a platform key has other characters or no hyphen');
    need(address === manifestAddress(version as string), "an address is not this release's own");
  }
}

function checkIndex(index: unknown): asserts index is ReleaseIndex {
  if (!isObject(index)) throw new ReleaseIndexError('Release index: not an object');
  if (index['format'] !== FORMAT) {
    throw new ReleaseIndexError(`Release index: format is not ${FORMAT}`, 'unsupported-format');
  }
  const releases = index['releases'];
  if (!Array.isArray(releases)) throw new ReleaseIndexError('Release index: no list of releases');
  const seen = new Set<string>();
  releases.forEach((release: unknown, i) => {
    checkRelease(release, i + 1);
    if (seen.has(release.version)) {
      throw new ReleaseIndexError(`Release index: ${release.version} is listed twice`);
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
  const manifest = release.platforms[platformKey]!;
  return { kind: urgent ? 'urgent' : 'step', release, manifest };
};
