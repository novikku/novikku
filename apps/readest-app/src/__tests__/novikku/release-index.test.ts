import { describe, expect, it } from 'vitest';
import {
  checkSerial,
  MAX_INDEX_BYTES,
  manifestAddress,
  parseReleaseIndex,
  type ReleaseIndex,
  ReleaseIndexError,
  type ReleaseStatus,
  selectNextRelease,
  serialDate,
} from '@/novikku/updater';
import { isUpdateNewer } from '@/utils/version';

const MAC = 'darwin-aarch64';
const ANDROID = 'android-arm64';
const HASH = '0123456789abcdef'.repeat(4);

const build = (version: string) => ({ manifest: manifestAddress(version), sha256: HASH });

const release = (
  version: string,
  status: ReleaseStatus = 'normal',
  platforms = [MAC, ANDROID],
) => ({
  version,
  date: '2026-12-24',
  status,
  notes: [`Notes of ${version}`],
  platforms: Object.fromEntries(platforms.map((key) => [key, build(version)])),
});
const index = (...releases: ReturnType<typeof release>[]): ReleaseIndex => ({
  kind: 'novikku-release-index',
  format: 1,
  serial: 1_766_563_200,
  releases,
});
/** `step 0.1.1`, `urgent 0.1.4` or `up-to-date`. */
const offer = (installed: string, given: unknown, platform = MAC) => {
  const next = selectNextRelease(installed, given as ReleaseIndex, platform);
  return next.kind === 'up-to-date' ? next.kind : `${next.kind} ${next.release.version}`;
};

describe('selectNextRelease', () => {
  const three = index(release('0.1.0'), release('0.1.1'), release('0.1.2'));

  it('offers one version at a time, the oldest newer one', () => {
    expect(offer('0.1.0', three)).toBe('step 0.1.1');
    expect(offer('0.1.1', three)).toBe('step 0.1.2');
    expect(offer('0.1.2', three)).toBe('up-to-date');
  });

  it('returns the release with its notes, the address of its own manifest and the hash of its build', () => {
    expect(selectNextRelease('0.1.0', three, MAC)).toEqual({
      kind: 'step',
      release: three.releases[1],
      manifest: 'https://github.com/novikku/novikku/releases/download/v0.1.1/latest.json',
      sha256: HASH,
    });
    // The hash of the platform that was asked for.
    three.releases[1]!.platforms[ANDROID]!.sha256 = 'f'.repeat(64);
    expect(selectNextRelease('0.1.0', three, ANDROID)).toMatchObject({ sha256: 'f'.repeat(64) });
    expect(selectNextRelease('0.1.0', three, MAC)).toMatchObject({ sha256: HASH });
  });

  it('skips a withdrawn release', () => {
    const given = index(release('0.1.1', 'withdrawn'), release('0.1.2'));
    expect(offer('0.1.0', given)).toBe('step 0.1.2');
    expect(offer('0.1.0', index(release('0.1.1', 'withdrawn')))).toBe('up-to-date');
  });

  it('jumps to the newest urgent release, not past it', () => {
    const given = index(
      release('0.1.1'),
      release('0.1.2', 'urgent'),
      release('0.1.3'),
      release('0.1.4', 'urgent'),
      release('0.1.5'),
    );
    expect(offer('0.1.0', given)).toBe('urgent 0.1.4');
    expect(offer('0.1.4', given)).toBe('step 0.1.5');
  });

  it('does not offer an urgent release that was withdrawn later', () => {
    const given = index(
      release('0.1.1'),
      release('0.1.2', 'urgent'),
      release('0.1.3', 'withdrawn'),
    );
    expect(offer('0.1.0', given)).toBe('urgent 0.1.2');
    given.releases[1]!.status = 'withdrawn';
    expect(offer('0.1.0', given)).toBe('step 0.1.1');
  });

  it('considers only releases with a build for this platform', () => {
    const given = index(
      release('0.1.1', 'normal', [ANDROID]),
      release('0.1.2'),
      release('0.1.3', 'urgent', [ANDROID]),
    );
    expect(offer('0.1.0', given, MAC)).toBe('step 0.1.2');
    expect(offer('0.1.0', given, ANDROID)).toBe('urgent 0.1.3');
  });

  it.each([
    'windows-x86_64',
    '',
    'constructor',
    '__proto__',
  ])('is up to date on a platform with no build (%j)', (platform) => {
    expect(offer('0.1.0', three, platform)).toBe('up-to-date');
  });

  it('is up to date with an empty index', () => {
    expect(offer('0.1.0', index())).toBe('up-to-date');
  });

  it('does not depend on the order of the index', () => {
    const given = index(release('0.1.10'), release('0.1.2'), release('0.1.9'), release('0.1.0'));
    expect(offer('0.1.0', given)).toBe('step 0.1.2');
    expect(offer('0.1.2', given)).toBe('step 0.1.9');
    expect(offer('0.1.9', given)).toBe('step 0.1.10');
  });

  it('works from an installed version that is not in the index, is withdrawn or is newer', () => {
    expect(offer('0.0.9', three)).toBe('step 0.1.0');
    expect(offer('9.0.0', three)).toBe('up-to-date');
    const given = index(release('0.1.0'), release('0.1.1', 'withdrawn'), release('0.1.2'));
    expect(offer('0.1.1', given)).toBe('step 0.1.2');
  });

  it('takes a pre-release to its final release', () => {
    expect(offer('0.1.1-rc.1', three)).toBe('step 0.1.1');
  });

  it('does not take a nightly back to the release it was built after', () => {
    const nightly = '0.1.1-2026122406';
    expect(isUpdateNewer('0.1.1', nightly)).toBe(false);
    expect(offer(nightly, three)).toBe('step 0.1.2');
  });

  it.each([
    '',
    'unknown',
    '0.1',
    '0.1.0.0',
  ])('fails for an installed version that is no version (%j)', (installed) => {
    expect(() => offer(installed, three)).toThrow('installed version');
  });

  it('checks an index that was only cast to the type', () => {
    expect(() => offer('0.1.0', {})).toThrow(ReleaseIndexError);
    expect(() => offer('0.1.0', { ...three, releases: undefined })).toThrow(ReleaseIndexError);
  });
});

describe('parseReleaseIndex', () => {
  const parse = (value: unknown) => parseReleaseIndex(JSON.stringify(value));
  const withRelease = (change: Record<string, unknown>) => ({
    ...index(release('0.1.0')),
    releases: [release('0.1.0'), { ...release('0.1.1'), ...change }],
  });

  it('reads an index and ignores fields it does not know', () => {
    const given = { ...index({ ...release('0.1.0'), ...{ size: 12 } }), generated: 'today' };
    expect(offer('0.0.1', parse(given))).toBe('step 0.1.0');
  });

  // Read as "nothing new", any of these would keep people on an old version.
  it.each<[string, string]>([
    ['nothing', ''],
    ['a web page', '<!DOCTYPE html><title>404</title>'],
    ['a cut-off file', JSON.stringify(index(release('0.1.1'))).slice(0, -5)],
    ['null', 'null'],
    ['a list', '[]'],
    ['no releases', JSON.stringify({ ...index(), releases: undefined })],
    ['releases that are no list', JSON.stringify({ ...index(), releases: {} })],
    ['a release that is null', JSON.stringify({ ...index(), releases: [null] })],
    ['more nesting than the parser takes', '['.repeat(500_000)],
  ])('fails on %s', (_, text) => {
    expect(() => parseReleaseIndex(text)).toThrow(ReleaseIndexError);
  });

  it.each<[string, unknown]>([
    ['a newer format', 2],
    ['no format', undefined],
    ['a format that is text', '1'],
  ])('fails on %s, and says that this app cannot read it', (_, format) => {
    expect(() => parse({ ...index(), format })).toThrow(
      expect.objectContaining({ reason: 'unsupported-format' }),
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ['no date', { date: undefined }],
    ['a date that does not exist', { date: '2026-02-30' }],
    ['a date with a time', { date: '2026-12-24T00:00:00Z' }],
    ['a status it does not know', { status: 'recalled' }],
    ['a status in capitals', { status: 'Withdrawn' }],
    ['no status', { status: undefined }],
    ['notes that are text', { notes: 'Fixes' }],
    ['a note that is no text', { notes: [1] }],
    ['no platforms', { platforms: {} }],
    ['platforms that are a list', { platforms: [build('0.1.1')] }],
    ['a platform key with other characters', { platforms: { '../a-b': build('0.1.1') } }],
  ])('fails on %s', (_, change) => {
    expect(() => parse(withRelease(change))).toThrow(
      expect.objectContaining({ name: 'ReleaseIndexError', reason: 'malformed' }),
    );
  });

  // With the addresses of that version, so that only the rule on versions can fail.
  it.each<[string, unknown]>([
    ['no version', 'latest'],
    ['a v', 'v0.1.1'],
    ['spaces', ' 0.1.1'],
    ['build metadata', '0.1.1+7'],
    ['a pre-release', '0.1.1-rc.1'],
    ['a nightly', '0.1.1-2026122406'],
    ['a number', 1],
    ['nothing', undefined],
    ['a zero before a part', '0.01.1'],
    ['a first part of five digits', '10000.0.0'],
    ['a second part of four digits', '0.1000.0'],
    ['a third part of four digits', '0.1.1000'],
    ['a part too large to compare', '0.1.99999999999999999999'],
  ])('fails on a version with %s', (_, version) => {
    expect(() => parse(withRelease({ ...release(version as string), version }))).toThrow(
      'entry 2: version is not X.Y.Z',
    );
  });

  it('takes versions up to 9999.999.999', () => {
    expect(offer('0.1.0', parse(index(release('9999.999.999'))))).toBe('step 9999.999.999');
  });

  it('fails on a version listed twice', () => {
    expect(() => parse(index(release('0.1.0'), release('0.1.0')))).toThrow('listed twice');
  });

  it.each<[string, unknown]>([
    ['none', undefined],
    ['of a test', 'novikku-release-index-test'],
    ['in capitals', 'Novikku-Release-Index'],
    ['in a list', ['novikku-release-index']],
  ])('fails on another kind of file: %s', (_, kind) => {
    expect(() => parse({ ...index(release('0.1.1')), kind })).toThrow('kind');
  });

  it.each<[string, unknown]>([
    ['none', undefined],
    ['null', null],
    ['text', '1766563200'],
    ['a fraction', 1.5],
    ['negative', -1],
    ['too large to count with', 2 ** 53],
  ])('fails on a serial that is %s', (_, serial) => {
    expect(() => parse({ ...index(release('0.1.1')), serial })).toThrow('serial');
  });

  it('returns the serial', () => {
    expect(parse(index()).serial).toBe(1_766_563_200);
    expect(parse({ ...index(), serial: 0 }).serial).toBe(0);
  });

  it.each<[string, unknown]>([
    ['none', undefined],
    ['63 digits', HASH.slice(1)],
    ['65 digits', `${HASH}0`],
    ['capitals', HASH.toUpperCase()],
    ['another letter', `g${HASH.slice(1)}`],
    ['a line break', `${HASH}\n`],
    ['a list', [HASH]],
  ])('fails on a hash with %s', (_, sha256) => {
    const platforms = { [MAC]: { ...build('0.1.1'), sha256 } };
    expect(() => parse(withRelease({ platforms }))).toThrow('sha256');
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['only an address', manifestAddress('0.1.1')],
  ])('fails on a platform that is %s', (_, platform) => {
    expect(() => parse(withRelease({ platforms: { [MAC]: platform } }))).toThrow('entry 2');
  });

  const right = manifestAddress('0.1.1');
  it.each<[string, unknown]>([
    ['http', right.replace('https:', 'http:')],
    ['another host', right.replace('github.com', 'updates.invalid')],
    ['another host behind a user name', right.replace('github.com', 'github.com@updates.invalid')],
    ['another repository', right.replace('novikku/novikku', 'novikku/other')],
    ['a path that climbs out', right.replace('v0.1.1/', 'v0.1.1/../../../../../other/other/')],
    ['the manifest of another release', manifestAddress('0.1.0')],
    ['the address of whatever is latest', right.replace('download/v0.1.1', 'latest/download')],
    ['a query', `${right}?a`],
    ['a number', 1],
  ])('fails on an address with %s', (_, manifest) => {
    const platforms = { [MAC]: { manifest, sha256: HASH } };
    expect(() => parse(withRelease({ platforms }))).toThrow('address');
  });

  it('reads thousands of releases, and refuses a file over the limit', () => {
    const many = Array.from({ length: 3000 }, (_, i) =>
      release(`${Math.floor(i / 1000)}.${i % 1000}.0`, 'normal', [MAC]),
    );
    const text = JSON.stringify(index(...many));
    expect(text.length).toBeLessThan(MAX_INDEX_BYTES);
    expect(offer('1.500.0', parseReleaseIndex(text))).toBe('step 1.501.0');

    const long = (note: string) => JSON.stringify(index({ ...release('0.1.1'), notes: [note] }));
    const room = MAX_INDEX_BYTES - long('').length;
    expect(() => parseReleaseIndex(long('a'.repeat(room)))).not.toThrow();
    expect(() => parseReleaseIndex(long('a'.repeat(room + 1)))).toThrow('too large');
    // Counted in bytes, as the Rust side does.
    expect(() => parseReleaseIndex(long('あ'.repeat(room / 2)))).toThrow('too large');
  });
});

describe('checkSerial', () => {
  const given = index(release('0.1.1'));

  it('accepts the same index again and a newer one, and tells an older one', () => {
    expect(checkSerial(given.serial, given)).toBe('accept');
    expect(checkSerial(given.serial - 1, given)).toBe('accept');
    expect(checkSerial(0, given)).toBe('accept');
    expect(checkSerial(given.serial + 1, given)).toBe('older');
  });

  // Every comparison with these is false, which would read as "not older".
  it.each([Number.NaN, undefined, '', -1, 1.5])('fails without a last serial (%s)', (last) => {
    expect(() => checkSerial(last as number, given)).toThrow('last accepted serial');
  });

  it('checks an index that was only cast to the type', () => {
    expect(() => checkSerial(0, {} as ReleaseIndex)).toThrow(ReleaseIndexError);
  });
});

describe('serialDate', () => {
  it('is the time of the last write', () => {
    expect(serialDate(1_766_563_200)).toEqual(new Date('2025-12-24T08:00:00Z'));
  });

  it('takes times from 2020 to 2100, and calls the rest no date', () => {
    expect(serialDate(1_577_836_800)).toEqual(new Date('2020-01-01T00:00:00Z'));
    expect(serialDate(4_102_444_800)).toEqual(new Date('2100-01-01T00:00:00Z'));
    for (const serial of [
      0,
      5,
      1_577_836_799,
      4_102_444_801,
      Number.MAX_SAFE_INTEGER,
      Number.NaN,
    ]) {
      expect(serialDate(serial)).toBeNull();
    }
  });
});
