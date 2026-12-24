// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The web build's service worker plugin wraps the webpack hook in its own.
vi.mock('@serwist/next', () => ({ default: () => (config: unknown) => config }));

const APP_ROOT = join(import.meta.dirname, '../../..');
const SANDBOX = '@/novikku/source/sandbox';
const STUB = './src/novikku/source/sandbox.stub.ts';
const BUILD = 'phase-production-build';

// Written out here, not read from the script, so a changed cell is noticed
// (docs/novikku/architecture.md §3.8). Order: plugin runtime, CF solver, iOS
// user sources, iOS web import, updater, purchase.
const NAMES = [
  'NEXT_PUBLIC_NVK_PLUGIN_RUNTIME',
  'NEXT_PUBLIC_NVK_CF_SOLVER',
  'NEXT_PUBLIC_NVK_IOS_USER_SOURCES',
  'NEXT_PUBLIC_NVK_IOS_WEB_IMPORT',
  'NEXT_PUBLIC_NVK_UPDATER',
  'NEXT_PUBLIC_NVK_PURCHASE',
];
const TABLE: Record<string, string[]> = {
  github: ['on', 'on', 'off', 'off', 'on', 'off'],
  foss: ['on', 'on', 'off', 'off', 'off', 'off'],
  'ios-ipa': ['off', 'on', 'full', 'on', 'notice', 'off'],
  'ios-testflight': ['off', 'off', 'full', 'on', 'off', 'off'],
  'ios-appstore': ['off', 'off', 'off', 'on', 'off', 'off'],
  web: ['off', 'off', 'off', 'off', 'off', 'off'],
};

const flagsOf = (channel: string): Record<string, string> => ({
  NEXT_PUBLIC_NVK_CHANNEL: channel,
  ...Object.fromEntries(NAMES.map((name, i) => [name, TABLE[channel]![i]!])),
});

const platformOf = (channel: string) => (channel === 'web' ? 'web' : 'tauri');

const stubEnv = (env: Record<string, string | undefined>) => {
  for (const name of [...NAMES, 'NEXT_PUBLIC_NVK_CHANNEL', 'TAURI_ENV_PLATFORM']) {
    vi.stubEnv(name, undefined);
  }
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
};

type Aliases = Record<string, unknown>;
interface Config {
  turbopack?: { resolveAlias?: Aliases };
  webpack?: (
    config: { resolve: { alias: Aliases } },
    options: { isServer: boolean },
  ) => { resolve: { alias: Aliases } };
}

/** The paths below src/ of its source files, tests aside. */
const sources = () =>
  readdirSync(join(APP_ROOT, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name))
    .map((entry) => relative(join(APP_ROOT, 'src'), join(entry.parentPath, entry.name)))
    .filter((name) => !name.includes('__tests__'));

const importConfig = async (): Promise<unknown> => {
  vi.resetModules();
  return (await import('../../../next.config.mjs')).default;
};

/** The config as `next build` gets it: outside vitest it is a function of the phase. */
const buildConfig = async (env: Record<string, string | undefined>): Promise<Config> => {
  stubEnv(env);
  vi.stubEnv('VITEST', '');
  vi.stubEnv('NODE_ENV', 'production');
  const config = await importConfig();
  return typeof config === 'function' ? config(BUILD, {}) : (config as Config);
};

const aliasesOf = (config: Config) => ({
  turbopack: config.turbopack?.resolveAlias?.[SANDBOX],
  webpack: config.webpack?.({ resolve: { alias: {} } }, { isServer: false }).resolve.alias[SANDBOX],
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('a build with a flag that is missing or wrong', () => {
  const build = (env: Record<string, string | undefined>) =>
    buildConfig({ NEXT_PUBLIC_APP_PLATFORM: 'tauri', ...env });

  it('fails when no flag is set', async () => {
    await expect(build({})).rejects.toThrow(/NEXT_PUBLIC_NVK_CHANNEL is not set/);
  });

  it.each(NAMES)('fails when %s is unset', async (name) => {
    await expect(build({ ...flagsOf('github'), [name]: undefined })).rejects.toThrow(name);
  });

  it('fails on a misspelt value', async () => {
    const env = { ...flagsOf('ios-ipa'), NEXT_PUBLIC_NVK_PLUGIN_RUNTIME: 'of' };
    await expect(build(env)).rejects.toThrow(/NEXT_PUBLIC_NVK_PLUGIN_RUNTIME/);
  });

  it('fails on a misspelt name', async () => {
    const env = { ...flagsOf('github'), NEXT_PUBLIC_NVK_UPDATR: 'off' };
    await expect(build(env)).rejects.toThrow(/NEXT_PUBLIC_NVK_UPDATR/);
  });

  it('fails on an unknown channel', async () => {
    const env = { ...flagsOf('github'), NEXT_PUBLIC_NVK_CHANNEL: 'play' };
    await expect(build(env)).rejects.toThrow(/unknown channel "play"/);
  });

  it("fails on a flag left at another channel's value", async () => {
    const env = { ...flagsOf('ios-ipa'), NEXT_PUBLIC_NVK_PLUGIN_RUNTIME: 'on' };
    await expect(build(env)).rejects.toThrow(/NEXT_PUBLIC_NVK_PLUGIN_RUNTIME/);
  });

  it.each([
    ['github', { TAURI_ENV_PLATFORM: 'ios' }],
    ['ios-ipa', { TAURI_ENV_PLATFORM: 'android' }],
    ['web', {}],
    ['github', { NEXT_PUBLIC_APP_PLATFORM: 'web' }],
  ])('fails when channel %s does not fit the target %o', async (channel, target) => {
    await expect(build({ ...flagsOf(channel), ...target })).rejects.toThrow(/channel/);
  });

  it.each(Object.keys(TABLE))('passes for channel %s', async (channel) => {
    await expect(
      buildConfig({ ...flagsOf(channel), NEXT_PUBLIC_APP_PLATFORM: platformOf(channel) }),
    ).resolves.toBeTruthy();
  });
});

describe('the sandbox stub alias', () => {
  it.each([
    'ios-ipa',
    'ios-testflight',
    'ios-appstore',
    'web',
  ])('replaces the module in both bundlers for %s', async (channel) => {
    const config = await buildConfig({
      ...flagsOf(channel),
      NEXT_PUBLIC_APP_PLATFORM: platformOf(channel),
    });
    expect(aliasesOf(config)).toEqual({
      turbopack: STUB,
      webpack: resolve(APP_ROOT, STUB),
    });
  });

  it.each(['github', 'foss'])('keeps the module for %s', async (channel) => {
    const config = await buildConfig({ ...flagsOf(channel), NEXT_PUBLIC_APP_PLATFORM: 'tauri' });
    expect(aliasesOf(config)).toEqual({ turbopack: undefined, webpack: undefined });
  });

  it('is not bypassed: every import of the module uses the aliased specifier', () => {
    const folder = join(APP_ROOT, 'src/novikku/source/sandbox');
    const bypasses: string[] = [];
    for (const name of sources()) {
      const path = join(APP_ROOT, 'src', name);
      if (path.startsWith(`${folder}/`)) continue;
      const imports = readFileSync(path, 'utf8').matchAll(
        /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g,
      );
      for (const [, specifier] of imports) {
        const target = specifier!.startsWith('.')
          ? resolve(dirname(path), specifier!)
          : specifier!.replace(/^@\//, `${APP_ROOT}/src/`);
        const inside = target === folder || target.startsWith(`${folder}/`);
        if (inside && specifier !== SANDBOX) bypasses.push(`${name}: ${specifier}`);
      }
    }
    expect(bypasses).toEqual([]);
  });
});

describe('the dev server', () => {
  const dev = async (env: Record<string, string | undefined>) => {
    stubEnv(env);
    vi.stubEnv('NODE_ENV', 'development');
    vi.doMock('@opennextjs/cloudflare', () => ({ initOpenNextCloudflareForDev: () => {} }));
    return (await importConfig()) as Config;
  };

  it.each([
    [{ NEXT_PUBLIC_APP_PLATFORM: 'tauri' }, 'github'],
    [{ NEXT_PUBLIC_APP_PLATFORM: 'tauri', TAURI_ENV_PLATFORM: 'ios' }, 'ios-ipa'],
    [{ NEXT_PUBLIC_APP_PLATFORM: 'web' }, 'web'],
  ])('takes the channel of its platform when none is set: %o', async (env, channel) => {
    await dev(env);
    for (const [name, value] of Object.entries(flagsOf(channel))) {
      expect(process.env[name], name).toBe(value);
    }
  });

  it('refuses a partly set channel', async () => {
    await expect(
      dev({ NEXT_PUBLIC_APP_PLATFORM: 'tauri', NEXT_PUBLIC_NVK_UPDATER: 'off' }),
    ).rejects.toThrow(/NEXT_PUBLIC_NVK_CHANNEL/);
  });
});

describe('scripts/nvk-build-env.mjs', () => {
  const script = join(APP_ROOT, 'scripts/nvk-build-env.mjs');
  const print =
    'process.stdout.write(JSON.stringify(Object.fromEntries(' +
    'Object.entries(process.env).filter(([k]) => k.startsWith("NEXT_PUBLIC_NVK_")))))';
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });

  it.each(Object.keys(TABLE))('sets every flag of channel %s for the command', (channel) => {
    const result = run([channel, '--', process.execPath, '-e', print], {
      NEXT_PUBLIC_NVK_PLUGIN_RUNTIME: 'on',
      NEXT_PUBLIC_NVK_STRAY: 'on',
    });
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual(flagsOf(channel));
  });

  it.each([
    [['play', '--', process.execPath, '-e', print], /unknown channel "play"/],
    [['toString', '--', process.execPath, '-e', print], /unknown channel "toString"/],
    [[], /usage/],
    [['github'], /usage/],
    [['github', process.execPath], /usage/],
  ])('fails on %j without running anything', (args, message) => {
    const result = run(args);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(message);
  });

  it("passes on the command's exit code", () => {
    expect(run(['github', '--', process.execPath, '-e', 'process.exit(3)']).status).toBe(3);
  });
});

describe('src/novikku/flags.ts', () => {
  const load = async (env: Record<string, string | undefined>) => {
    stubEnv(env);
    vi.resetModules();
    return import('@/novikku/flags');
  };

  it('reads the flags of the channel', async () => {
    const flags = await load(flagsOf('ios-ipa'));
    expect(flags.PLUGIN_RUNTIME).toBe(false);
    expect(flags.CF_SOLVER).toBe(true);
    expect(flags.IOS_USER_SOURCES).toBe('full');
    expect(flags.IOS_WEB_IMPORT).toBe('on');
    expect(flags.UPDATER).toBe('notice');
    expect(flags.PURCHASE).toBe(false);
  });

  it.each(NAMES)('throws when %s is unset', async (name) => {
    await expect(load({ ...flagsOf('github'), [name]: undefined })).rejects.toThrow(name);
  });

  it('is the only reader of the flags in src/', () => {
    const readers = sources().filter((name) =>
      /env(\.|\[\s*['"`])NEXT_PUBLIC_NVK_/.test(readFileSync(join(APP_ROOT, 'src', name), 'utf8')),
    );
    expect(readers).toEqual(['novikku/flags.ts']);
  });

  it('gets no flag from a tracked .env file', () => {
    const files = readdirSync(APP_ROOT).filter(
      (name) => name.startsWith('.env') && !name.endsWith('.local'),
    );
    expect(files).toEqual(expect.arrayContaining(['.env', '.env.tauri', '.env.web']));
    for (const file of files) {
      expect(readFileSync(join(APP_ROOT, file), 'utf8'), file).not.toContain('NEXT_PUBLIC_NVK_');
    }
  });
});
