import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import semver from 'semver';
import { describe, expect, it } from 'vitest';

// Run after every upstream merge: Novikku keeps its own version, and the
// Readest version it is based on is recorded in `src/novikku/upstream.json`.

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
const uncommented = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, '');
const { version } = JSON.parse(read('package.json')) as { version: string };
const upstream = () =>
  JSON.parse(read('src/novikku/upstream.json')) as { readest: string; commit: string };

describe('Novikku version', () => {
  it.each([
    'src-tauri/gen/apple/Readest_iOS/Info.plist',
    'src-tauri/gen/apple/ShareExtension/Info.plist',
  ])('matches package.json in %s', (file) => {
    const plist = uncommented(read(file));
    for (const key of ['CFBundleShortVersionString', 'CFBundleVersion']) {
      const values = [...plist.matchAll(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)<`, 'g'))];
      expect(
        values.map((match) => match[1]),
        key,
      ).toEqual([version]);
    }
  });

  // XcodeGen writes these into the extensions' plists when it regenerates them.
  it('matches package.json for both extensions in project.yml', () => {
    const yml = read('src-tauri/gen/apple/project.yml').replace(/^\s*#.*$/gm, '');
    for (const key of ['CFBundleShortVersionString', 'CFBundleVersion']) {
      const values = [...yml.matchAll(new RegExp(`^\\s*${key}: "?([^"\\s]*)"?$`, 'gm'))];
      expect(
        values.map((match) => match[1]),
        key,
      ).toEqual([version, version]);
    }
  });

  it('is the newest release in appdata.xml', () => {
    const xml = uncommented(read('../../data/metainfo/appdata.xml'));
    const releases = [...xml.matchAll(/<release version="([^"]+)"/g)].map((match) => match[1]!);
    expect(releases[0]).toBe(version);
    expect(releases.filter((release) => semver.gt(release, version))).toEqual([]);
  });

  it('records the Readest release and commit it is based on', () => {
    expect(semver.valid(upstream().readest)).toBe(upstream().readest);
    expect(upstream().commit).toMatch(/^[0-9a-f]{40}$/);
  });

  // Catches a merge that takes Readest's new version in every file but leaves
  // upstream.json behind. This holds while our numbers stay below Readest's and
  // must be revisited if that ever changes.
  it('is lower than the Readest version', () => {
    expect(semver.lt(version, upstream().readest)).toBe(true);
  });

  // Tauri applies the same formula to Android builds it makes itself.
  it('gives Android version code 1000 for 0.1.0 in the Play release script', () => {
    const line = read('scripts/release-google-play.sh')
      .split('\n')
      .find((text) => text.startsWith('VERSION_CODE=$(echo'));
    expect(line).toBeDefined();
    const code = execFileSync('bash', ['-c', `${line}\necho "$VERSION_CODE"`], {
      env: { ...process.env, VERSION: '0.1.0' },
      encoding: 'utf8',
    });
    expect(code.trim()).toBe('1000');
  });
});
