// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

const APP_ROOT = join(import.meta.dirname, '../../..');
const MARKER = 'NVK_MODULE:source-sandbox';
// Made of parts, so that no tracked file holds anything that looks like a key.
const SENTRY_DSN = ['https://', 'a1'.repeat(16), '@o0.ingest.sentry.', 'io/1234'].join('');
const POSTHOG_KEY = ['ph', 'c_', 'Ab1'.repeat(14)].join('');

const DEAD = {
  web: 'https://web.novikku.invalid',
  node: 'https://node.novikku.invalid',
  supabase: 'https://auth.novikku.invalid',
};

const record = (fields: Record<string, string> = {}) =>
  `nvk-build-record;${Object.entries({
    channel: 'github',
    ...DEAD,
    posthog: 'unset',
    sentry: 'unset',
    ...fields,
  })
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join(';')};end`;

/** The JS of a small export, as the app's bundle holds these strings. */
const bundle = (buildRecord: string, ...more: string[]) =>
  [buildRecord, DEAD.web, DEAD.node, ...more].map((s) => JSON.stringify(s)).join(';');

let root = '';
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

const tree = (files: Record<string, string | Buffer>) => {
  root = mkdtempSync(join(tmpdir(), 'nvk-checks-'));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
};

const run = (script: string, args: string[]) =>
  spawnSync(process.execPath, [join(APP_ROOT, 'scripts', script), ...args], { encoding: 'utf8' });

const CHUNK = '_next/static/chunks/a.js';

describe('scripts/nvk-check-absent.mjs', () => {
  const check = (channel: string, files: Record<string, string>) =>
    run('nvk-check-absent.mjs', [channel, tree(files)]);
  const ios = record({ channel: 'ios-ipa' });

  it('passes an export without the module of a disabled feature', () => {
    const result = check('ios-ipa', { [CHUNK]: bundle(ios) });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it.each([CHUNK, `${CHUNK}.map`, 'other.wasm'])('fails when the marker is in %s', (file) => {
    const result = check('ios-ipa', { [CHUNK]: bundle(ios), [`x/${file}`]: `"${MARKER}"` });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(MARKER);
    expect(result.stderr).toContain(file);
  });

  it('passes an enabled feature that is there', () => {
    expect(check('github', { [CHUNK]: bundle(record(), MARKER) }).status).toBe(0);
  });

  it('fails when the marker of an enabled feature is nowhere: the check proves nothing', () => {
    const result = check('github', { [CHUNK]: bundle(record()) });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(MARKER);
  });

  it('fails on an export built for another channel', () => {
    const result = check('ios-ipa', { [CHUNK]: bundle(record({ channel: 'ios-appstore' })) });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('ios-appstore');
  });

  const FOLDER = 'src/novikku/source/sandbox';
  const map = (...sources: string[]) => JSON.stringify({ version: 3, sources });

  it.each([
    ['Turbopack', map(`turbopack:///[project]/apps/readest-app/${FOLDER}/worker.ts`)],
    ['webpack', map(`webpack://_N_E/./${FOLDER}/a.ts`)],
    ['sections', JSON.stringify({ sections: [{ map: { sources: [`../../${FOLDER}/a.ts`] } }] })],
    ['a source root', JSON.stringify({ sourceRoot: `${FOLDER}/`, sources: ['a.ts'] })],
  ])('fails when a %s source map lists a file of a module left out', (_, content) => {
    const result = check('ios-ipa', { [CHUNK]: bundle(ios), [`${CHUNK}.map`]: content });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('source map');
    expect(result.stderr).toContain(FOLDER);
  });

  it('passes a source map that lists only the stub', () => {
    const content = map(`turbopack:///[project]/apps/readest-app/${FOLDER}.stub.ts`);
    const result = check('ios-ipa', { [CHUNK]: bundle(ios), [`${CHUNK}.map`]: content });
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('did not run');
  });

  it('says when there are no source maps to check', () => {
    const result = check('ios-ipa', { [CHUNK]: bundle(ios) });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('map check did not run');
  });

  it('fails on a source map it cannot read', () => {
    const result = check('ios-ipa', { [CHUNK]: bundle(ios), [`${CHUNK}.map`]: '{' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`${CHUNK}.map`);
  });

  it('fails on a symbolic link, which Tauri would follow', () => {
    const dir = tree({ [`out/${CHUNK}`]: bundle(ios), 'elsewhere/a.js': MARKER });
    symlinkSync(join(dir, 'elsewhere'), join(dir, 'out/linked'));
    const result = run('nvk-check-absent.mjs', ['ios-ipa', join(dir, 'out')]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('symbolic link');
  });

  const next = {
    'static/chunks/a.js': bundle(record({ channel: 'web' })),
    'server/app/a.js': 'server',
    'cache/a': MARKER,
  };

  it('checks a web build in its .next folder', () => {
    const result = check('web', next);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('fails when the server part of a web build holds a module', () => {
    const result = check('web', { ...next, 'server/app/b.js': `"${MARKER}"` });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('server/app/b.js');
  });

  it('takes a .next folder for the web channel only', () => {
    expect(check('ios-ipa', next).stderr).toContain('no web export');
  });

  it('fails on a folder it cannot read the app in, such as an unpacked APK', () => {
    const result = check('ios-ipa', { 'lib/arm64-v8a/libapp.so': 'compressed assets' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('no web export');
  });

  it('fails on an unknown channel and on a missing folder', () => {
    expect(check('play', { [CHUNK]: bundle(record()) }).stderr).toContain('unknown channel');
    expect(run('nvk-check-absent.mjs', ['ios-ipa', '/no/such/folder']).status).not.toBe(0);
    expect(run('nvk-check-absent.mjs', ['ios-ipa']).stderr).toContain('usage');
  });
});

describe('scripts/nvk-check-built.mjs', () => {
  const check = (files: Record<string, string | Buffer>, ...extra: string[]) => {
    const dir = tree(files);
    const app = extra.length ? extra.map((path) => join(dir, path)) : ['--web-only'];
    return run('nvk-check-built.mjs', [join(dir, 'out'), ...app]);
  };
  const OUT = `out/${CHUNK}`;
  const clean = { [OUT]: bundle(record()) };

  it('passes an export with the dead addresses and no key', () => {
    const result = check(clean);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it.each([
    ['web', 'https://web.example.com'],
    ['node', 'https://node.example.com'],
    ['supabase', 'https://project.example.com'],
    ['web', ''],
    ['posthog', 'set'],
    ['sentry', 'set'],
  ])('fails when the build resolved %s to "%s"', (field, value) => {
    const result = check({ [OUT]: bundle(record({ [field]: value })) });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(field);
  });

  it('fails when a dead address was changed in the code, not the environment', () => {
    const result = check({ [OUT]: JSON.stringify(record()) });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(DEAD.web);
  });

  it('fails on an export with no build record', () => {
    const result = check({ [OUT]: `"${DEAD.web}";"${DEAD.node}"` });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('build record');
  });

  const utf16 = (text: string) => Buffer.from(`\x07${text}`, 'utf16le').subarray(1);

  it.each([
    ['a Sentry DSN', 'app/lib/libapp.so', `\0\0${SENTRY_DSN}\0`, 'Sentry DSN'],
    ['a UTF-16 DSN', 'app/AndroidManifest.xml', utf16(SENTRY_DSN), 'Sentry DSN'],
    ['a PostHog key', 'app/classes.dex', `x${POSTHOG_KEY}x`, 'PostHog key'],
  ])('fails on %s in an unpacked app, without printing it', (_, file, content, kind) => {
    const result = check({ ...clean, [file]: content }, 'app');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(kind);
    expect(result.stderr).toContain(file);
    expect(result.stderr + result.stdout).not.toContain(SENTRY_DSN);
    expect(result.stderr + result.stdout).not.toContain(POSTHOG_KEY);
  });

  it('looks at a single file too', () => {
    const result = check({ ...clean, 'app-binary': SENTRY_DSN }, 'app-binary');
    expect(result.stderr).toContain('Sentry DSN');
  });

  const magic = (text: string) => Buffer.from(text, 'latin1');

  it.each([
    ['a zip', 'PK\x03\x04'],
    ['an xz stream', '\xfd7zXZ\x00'],
    ['a zstd stream', '\x28\xb5\x2f\xfd'],
    ['an AppImage', '\x7fELF\x02\x01\x01\x00AI\x02'],
    ['a squashfs image', 'hsqs'],
    ['a disk image', `data${'x'.repeat(100)}koly${'\x00'.repeat(508)}`],
  ])('refuses %s, whatever its name, since its entries are compressed', (_, head) => {
    for (const file of ['app/a.bin', 'app.apk']) {
      const result = check({ ...clean, [file]: magic(head) }, file.split('/')[0]!);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('unpack');
      expect(result.stderr).toContain(file);
    }
  });

  it('reads a gzip file, and one inside it', () => {
    for (const content of [gzipSync(SENTRY_DSN), gzipSync(gzipSync(SENTRY_DSN))]) {
      const result = check({ ...clean, 'app/a.gz': content }, 'app');
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Sentry DSN');
      rmSync(root, { recursive: true, force: true });
    }
    expect(check({ ...clean, 'app/a.gz': gzipSync('nothing') }, 'app').status).toBe(0);
  });

  it('finds a key that lies across two pieces of a large file', () => {
    const piece = 8 * 1024 * 1024;
    const content = Buffer.alloc(piece + 4096, 'x');
    content.write(SENTRY_DSN, piece - 20);
    const result = check({ ...clean, 'app/large.so': content }, 'app');
    expect(result.stderr).toContain('Sentry DSN');
    expect(result.stderr).toContain('large.so');
  });

  it('names a file it cannot read', () => {
    const dir = tree({ ...clean, 'app/locked': 'x' });
    chmodSync(join(dir, 'app/locked'), 0);
    const result = run('nvk-check-built.mjs', [join(dir, 'out'), join(dir, 'app')]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('app/locked');
  });

  it('fails on a symbolic link in the export', () => {
    const dir = tree({ ...clean, 'app/a': 'x' });
    symlinkSync(join(dir, 'app/a'), join(dir, 'out/a'));
    const result = run('nvk-check-built.mjs', [join(dir, 'out'), join(dir, 'app')]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('symbolic link');
  });

  it('allows a link inside an app, not one that leaves it', () => {
    const dir = tree({ ...clean, 'app/v/A/lib': 'x', 'other/lib': SENTRY_DSN });
    const paths = [join(dir, 'out'), join(dir, 'app')];
    symlinkSync('A', join(dir, 'app/v/Current'));
    expect(run('nvk-check-built.mjs', paths).status).toBe(0);
    symlinkSync(join(dir, 'other'), join(dir, 'app/escape'));
    const result = run('nvk-check-built.mjs', paths);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('escape');
  });

  it('prints an address without its password, on a line that is no command', () => {
    const result = check({
      [OUT]: bundle(
        record({ web: 'https://user:secret@web.example.com', node: 'x\n::error::oops ##[debug]' }),
      ),
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('https://web.example.com');
    expect(result.stderr).not.toContain('secret');
    expect(result.stderr).not.toMatch(/^\s*::/m);
    expect(result.stderr).not.toContain('##[');
  });

  it('wants an app to check, or to be told there is none', () => {
    const out = join(tree(clean), 'out');
    for (const args of [[], [out], [out, '--web-only', out], ['--web-only']]) {
      const result = run('nvk-check-built.mjs', args);
      expect(result.status, args.join(' ')).not.toBe(0);
      expect(result.stderr).toContain('usage');
    }
    const result = run('nvk-check-built.mjs', [out, '--web-only']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('no app was checked');
  });
});

// The build writes the record from the environment, with the code's own rules
// for which value wins. These hold the two together.
describe('the build record', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('@supabase/supabase-js');
    vi.resetModules();
  });

  const resolved = async (env: Record<string, string>) => {
    for (const name of [
      'NEXT_PUBLIC_API_BASE_URL',
      'API_BASE_URL',
      'NEXT_PUBLIC_NODE_BASE_URL',
      'NEXT_PUBLIC_SUPABASE_URL',
      'SUPABASE_URL',
    ]) {
      vi.stubEnv(name, undefined);
    }
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const createClient = vi.fn(() => ({}));
    vi.doMock('@supabase/supabase-js', () => ({ createClient }));
    vi.resetModules();
    const { getBaseUrl, getNodeBaseUrl } = await import('@/services/environment');
    await import('@/utils/supabase');
    const { buildRecord } = await import('../../../scripts/nvk-channels.mjs');
    const fields = Object.fromEntries(
      buildRecord(process.env)
        .split(';')
        .slice(1, -1)
        .map((pair: string) => pair.split('=').map(decodeURIComponent)),
    );
    return {
      record: { web: fields['web'], node: fields['node'], supabase: fields['supabase'] },
      code: {
        web: getBaseUrl(),
        node: getNodeBaseUrl(),
        supabase: createClient.mock.calls.at(-1)?.at(0 as never),
      },
    };
  };

  it('holds the dead addresses on the tracked .env values', async () => {
    const { record: built, code } = await resolved({});
    expect(built).toEqual(code);
    expect(built).toEqual(DEAD);
  });

  it('follows the values that win over them', async () => {
    const { record: built, code } = await resolved({
      NEXT_PUBLIC_API_BASE_URL: 'https://a.example.com',
      NEXT_PUBLIC_NODE_BASE_URL: 'https://b.example.com',
      NEXT_PUBLIC_SUPABASE_URL: 'https://c.example.com',
    });
    expect(built).toEqual(code);
    expect(built.supabase).toBe('https://c.example.com');
  });

  it('says whether a key is set, never what it is', async () => {
    const { buildRecord } = await import('../../../scripts/nvk-channels.mjs');
    const text = buildRecord({ NEXT_PUBLIC_POSTHOG_KEY: POSTHOG_KEY, SENTRY_DSN });
    expect(text).toContain('posthog=set');
    expect(text).toContain('sentry=set');
    expect(text).not.toContain(POSTHOG_KEY);
    expect(text).not.toContain('sentry.io');
  });

  it('is put into the bundle by the build and kept there by the app', () => {
    const config = readFileSync(join(APP_ROOT, 'next.config.mjs'), 'utf8');
    expect(config).toContain('NVK_BUILD_RECORD: buildRecord(process.env)');
    expect(readFileSync(join(APP_ROOT, 'src/instrumentation-client.ts'), 'utf8')).toContain(
      "// NVK -->\nimport '@/novikku/buildHook';\n// NVK <--",
    );
  });
});
