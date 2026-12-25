// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The scripts that release.yml and the build jobs call.

const APP = join(import.meta.dirname, '../../..');
const FIXTURES = join(APP, 'src-tauri/src/novikku/fixtures/release-index');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');

const scratch: string[] = [];
const dir = (files: Record<string, string> = {}) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'nvk-release-')));
  scratch.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
};
afterAll(() => {
  for (const path of scratch) rmSync(path, { recursive: true, force: true });
});

const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [join(APP, 'scripts', script), ...args], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', ...env } as unknown as NodeJS.ProcessEnv,
  });

const overlay = (pubkey: string) => JSON.stringify({ plugins: { updater: { pubkey } } });
const OURS = fixture('throwaway-test-key.pub').trim();

describe('nvk-verify-signed.mjs', () => {
  const index = fixture('index.json.txt');
  const signature = fixture('index.json.sig').trim();
  const verify = (signed: string, pubkey = OURS) => {
    const root = dir({ 'index.signed': signed, 'overlay.json': overlay(pubkey) });
    const result = run('nvk-verify-signed.mjs', [
      'index',
      join(root, 'index.signed'),
      join(root, 'overlay.json'),
      join(root, 'index.json'),
    ]);
    return { ...result, root };
  };

  it('writes out an index that the key signed, and prints its serial', () => {
    const { status, stdout, stderr, root } = verify(`${signature}\n${index}`);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout.trim()).toBe(String(JSON.parse(index).serial));
    expect(readFileSync(join(root, 'index.json'), 'utf8')).toBe(index);
  });

  it.each([
    ['changed bytes', `${signature}\n${index.replace('"format": 1', '"format":  1')}`, OURS],
    ['another key', `${fixture('index.json.other-key.sig').trim()}\n${index}`, OURS],
    [
      'the old signature form',
      `${fixture('index.json.legacy.sig').trim()}\n${index}`,
      fixture('legacy-test-key.pub').trim(),
    ],
    [
      'another kind of signed file',
      `${fixture('other-kind.txt.sig').trim()}\n${fixture('other-kind.txt')}`,
      OURS,
    ],
    ['no signature', index, OURS],
    ['a placeholder key', `${signature}\n${index}`, 'REPLACE_WITH_NOVIKKU_UPDATER_PUBLIC_KEY'],
  ])('refuses %s', (_what, signed, pubkey) => {
    const { status, stderr } = verify(signed, pubkey);
    expect(status).toBe(1);
    expect(stderr).toContain('nvk-verify-signed:');
  });

  it('checks a file against its .sig beside it', () => {
    const root = dir({
      'a.bin': index,
      'a.bin.sig': signature,
      'overlay.json': overlay(OURS),
    });
    const args = ['file', join(root, 'a.bin'), join(root, 'overlay.json')];
    expect(run('nvk-verify-signed.mjs', args).status).toBe(0);
    writeFileSync(join(root, 'a.bin'), `${index} `);
    expect(run('nvk-verify-signed.mjs', args).status).toBe(1);
  });
});

const VERSION = '0.1.1';
/** The files a release has for the updater, one for each platform key. */
const FILES: Record<string, string> = {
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

describe('nvk-release-manifest.mjs', () => {
  const files = () =>
    Object.fromEntries(
      Object.values(FILES).flatMap((suffix) => [
        [`r/Novikku_${VERSION}_${suffix}`, `bytes of ${suffix}`],
        [`r/Novikku_${VERSION}_${suffix}.sig`, `sig+${suffix.length}=\n`],
      ]),
    );
  const notes = JSON.stringify({ [VERSION]: ['A fix', 'Another'] });
  const manifest = (given: Record<string, string>) => {
    const root = dir({ ...given, 'notes.json': notes });
    const result = run('nvk-release-manifest.mjs', [
      VERSION,
      join(root, 'r'),
      join(root, 'latest.json'),
      join(root, 'notes.json'),
    ]);
    return { ...result, root };
  };

  it('lists one entry under each platform key, with the hash of the published file', () => {
    const { status, stdout, stderr, root } = manifest(files());
    expect(stderr).toBe('');
    expect(status).toBe(0);
    const latest = JSON.parse(readFileSync(join(root, 'latest.json'), 'utf8'));
    expect(latest.version).toBe(VERSION);
    expect(latest.notes).toBe('A fix\nAnother');
    expect(Object.keys(latest.platforms).sort()).toEqual(Object.keys(FILES).sort());
    expect(latest.platforms['linux-x86_64-deb']).toEqual({
      url: `https://github.com/novikku/novikku/releases/download/v${VERSION}/Novikku_${VERSION}_amd64.deb`,
      signature: 'sig+9=',
    });
    const sha = createHash('sha256').update('bytes of amd64.deb').digest('hex');
    expect(stdout.split('\n')).toContain(`--platform=linux-x86_64-deb=${sha}`);
    expect(stdout.trim().split('\n')).toHaveLength(Object.keys(FILES).length);
  });

  it('names the same keys as the index script', () => {
    const script = readFileSync(join(APP, 'scripts/nvk-release-index.mjs'), 'utf8');
    const list = script.match(/const PLATFORM_KEYS = \[([^\]]*)\]/)![1]!;
    expect([...list.matchAll(/'([^']+)'/g)].map(([, key]) => key).sort()).toEqual(
      Object.keys(FILES).sort(),
    );
  });

  it.each([
    `r/Novikku_${VERSION}_aarch64.ipa`,
    `r/Novikku_${VERSION}_amd64.deb.sig`,
  ])('writes nothing when %s is missing', (missing) => {
    const given = files();
    delete given[missing];
    const { status, stderr, root } = manifest(given);
    expect(status).toBe(1);
    expect(stderr).toContain(missing.slice(2));
    expect(() => readFileSync(join(root, 'latest.json'))).toThrow();
  });
});

describe('nvk-release-notes.mjs', () => {
  const notes = JSON.stringify({ '0.1.1': ['Fix <this> & that', 'Another'] });
  const XML = `  <releases>
    <!-- NVK -->
    <release version="0.1.1" date="2026-01-01"/>
    <!-- /NVK -->
  </releases>
`;

  it('gives the index one --note for each note', () => {
    const root = dir({ 'notes.json': notes });
    const result = run('nvk-release-notes.mjs', ['args', '0.1.1', join(root, 'notes.json')]);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('--note=Fix <this> & that\n--note=Another\n');
  });

  it.each([
    ['the version has no notes', JSON.stringify({})],
    ['a note has a line break', JSON.stringify({ '0.1.1': ['a\nb'] })],
  ])('fails when %s', (_what, text) => {
    const root = dir({ 'notes.json': text });
    expect(run('nvk-release-notes.mjs', ['args', '0.1.1', join(root, 'notes.json')]).status).toBe(
      1,
    );
  });

  it('adds a release that appdata.xml does not list, inside markers', () => {
    const root = dir({ 'notes.json': notes, 'app.xml': '<releases>\n</releases>\n' });
    const args = [
      'appdata',
      '0.1.1',
      join(root, 'notes.json'),
      '2026-02-03',
      join(root, 'app.xml'),
    ];
    expect(run('nvk-release-notes.mjs', args).status).toBe(0);
    expect(readFileSync(join(root, 'app.xml'), 'utf8')).toMatch(
      /<releases>\n {4}<!-- NVK -->\n {4}<release version="0\.1\.1"[\s\S]*<!-- \/NVK -->\n<\/releases>/,
    );
  });

  it('writes the same notes into appdata.xml, once', () => {
    const root = dir({ 'notes.json': notes, 'app.xml': XML });
    const args = [
      'appdata',
      '0.1.1',
      join(root, 'notes.json'),
      '2026-02-03',
      join(root, 'app.xml'),
    ];
    for (let i = 0; i < 2; i++) expect(run('nvk-release-notes.mjs', args).status).toBe(0);
    const xml = readFileSync(join(root, 'app.xml'), 'utf8');
    expect(xml.match(/<release version="0\.1\.1"/g)).toHaveLength(1);
    expect(xml).toContain('date="2026-02-03"');
    expect(xml).toContain('<li>Fix &lt;this&gt; &amp; that</li>');
    expect(xml).toContain('<!-- /NVK -->');
    const sum = createHash('sha256').update(xml).digest('hex');
    expect(readFileSync(join(root, 'app.xml.sha256'), 'utf8')).toBe(
      `${sum}  ${join(root, 'app.xml')}\n`,
    );
  });
});

describe('nvk-release-plan.mjs', () => {
  const plan = (env: Record<string, string>, pubkey = OURS, notes = ['A fix']) => {
    const root = dir({
      'package.json': '{ "version": "0.1.1" }',
      'overlay.json': overlay(pubkey),
      'notes.json': JSON.stringify({ '0.1.1': notes }),
    });
    const result = run(
      'nvk-release-plan.mjs',
      [join(root, 'package.json'), join(root, 'overlay.json'), join(root, 'notes.json')],
      env,
    );
    return { ...result, outputs: result.stdout.trim().split('\n') };
  };
  const release = { EVENT: 'release', TAG: 'v0.1.1', PRERELEASE: 'false' };

  it('publishes a release build for a release of the version in package.json', () => {
    expect(plan(release).outputs).toEqual(['version=0.1.1', 'publish=true', 'profile=release']);
  });

  it('builds for debug and publishes nothing when started by hand', () => {
    expect(plan({ EVENT: 'workflow_dispatch' }, 'REPLACE_WITH_X').outputs).toEqual([
      'version=0.1.1',
      'publish=false',
      'profile=debug',
    ]);
  });

  it.each([
    ['another tag', { ...release, TAG: 'v0.1.2' }, OURS, ['A'], 'tag'],
    ['a tag without v', { ...release, TAG: '0.1.1' }, OURS, ['A'], 'tag'],
    ['a pre-release', { ...release, PRERELEASE: 'true' }, OURS, ['A'], 'pre-release'],
    ['the placeholder key', release, 'REPLACE_WITH_X', ['A'], 'placeholder'],
    ['no notes', release, OURS, [], 'notes'],
  ])('stops a release with %s', (_what, env, key, notes, said) => {
    const { status, stderr, stdout } = plan(env, key, notes);
    expect(status).toBe(1);
    expect(stderr).toContain(said);
    expect(stdout).toBe('');
  });
});

describe('nvk-check-embedded.mjs', () => {
  const names = ['a-1.js', 'b_2~.js'];
  const check = (binary: string) => {
    const root = dir({
      ...Object.fromEntries(names.map((n) => [`out/_next/static/chunks/${n}`, 'x'])),
      'App.app/bin': binary,
    });
    return run('nvk-check-embedded.mjs', [join(root, 'out'), join(root, 'App.app')]);
  };
  const key = (name: string) => `/_next/static/chunks/${name}`;

  it('passes an app that holds the path of every script of the export', () => {
    const result = check(`\0\0${names.map(key).join('')}\0`);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('fails an app built from another export', () => {
    const result = check(`${key(names[0]!)}${key('old.js')}`);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('b_2~.js');
  });

  it('fails when the export has no script', () => {
    const root = dir({ 'out/index.html': 'x', 'App.app/bin': 'x' });
    expect(run('nvk-check-embedded.mjs', [join(root, 'out'), join(root, 'App.app')]).status).toBe(
      1,
    );
  });
});
