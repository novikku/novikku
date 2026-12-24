// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
    return run('nvk-check-built.mjs', [join(dir, 'out'), ...extra.map((path) => join(dir, path))]);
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

  it('refuses a packed app, whose entries are compressed', () => {
    const result = check({ ...clean, 'app.apk': 'PK\x03\x04' }, 'app.apk');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('unpack');
  });

  it('fails without a folder', () => {
    expect(run('nvk-check-built.mjs', []).stderr).toContain('usage');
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
      "import '@/novikku/buildHook';",
    );
  });
});
