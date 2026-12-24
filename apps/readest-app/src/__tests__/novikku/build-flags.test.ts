// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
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
interface WebpackPart {
  resolve: { alias: Aliases };
  plugins: unknown[];
}
interface WebpackStats {
  compilation: { errors: Error[]; modules: Set<{ resource?: string }> };
}
interface Config {
  experimental?: Record<string, unknown>;
  turbopack?: { resolveAlias?: Aliases };
  webpack?: (config: WebpackPart, options: { isServer: boolean; webpack: unknown }) => WebpackPart;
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

/**
 * The files below src/ that a webpack compile of an import of the module holds.
 * Next's webpack resolves tsconfig paths before `resolve.alias`, so only a real
 * compile shows which file a channel gets: this one has the config's webpack
 * hook, Next's webpack and its paths plugin, and one import.
 *
 * The import comes in two forms. Next's compiler rewrites an `@/…` specifier to
 * a relative path before webpack sees it, so an alias of the specifier alone
 * does nothing in a real build.
 */
const webpackResolves = async (config: Config, form: 'alias' | 'relative'): Promise<string[]> => {
  const require = createRequire(import.meta.url);
  const next = require('next/dist/compiled/webpack/webpack.js');
  const {
    JsConfigPathsPlugin,
  } = require('next/dist/build/webpack/plugins/jsconfig-paths-plugin.js');
  const hooked = config.webpack!(
    { resolve: { alias: {} }, plugins: [] },
    { isServer: false, webpack: next.webpack },
  );
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'nvk-webpack-')));
  const specifier =
    form === 'alias' ? SANDBOX : relative(dir, join(APP_ROOT, 'src/novikku/source/sandbox'));
  writeFileSync(join(dir, 'entry.js'), `import '${specifier}';\n`);
  const compiler = next.webpack({
    mode: 'none',
    context: APP_ROOT,
    entry: join(dir, 'entry.js'),
    output: { path: join(dir, 'out') },
    // The TypeScript files are only resolved, not parsed.
    module: { noParse: /\.ts$/, rules: [{ test: /\.js$/, resolve: { fullySpecified: false } }] },
    resolve: {
      alias: hooked.resolve.alias,
      extensions: ['.ts', '.js'],
      plugins: [
        new JsConfigPathsPlugin({ '@/*': ['./src/*'] }, { baseUrl: APP_ROOT, isImplicit: false }),
      ],
    },
    plugins: hooked.plugins,
  });
  try {
    return await new Promise((done, fail) => {
      compiler.run((error: Error | null, stats: WebpackStats) => {
        if (error) return fail(error);
        if (stats.compilation.errors.length) return fail(stats.compilation.errors[0]);
        done(
          [...stats.compilation.modules]
            .map((module) => relative(APP_ROOT, module.resource ?? ''))
            .filter((name) => name.startsWith('src/')),
        );
      });
    });
  } finally {
    await new Promise((done) => compiler.close(done));
    rmSync(dir, { recursive: true, force: true });
  }
};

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
    expect(config.turbopack?.resolveAlias?.[SANDBOX]).toBe(STUB);
    for (const form of ['alias', 'relative'] as const) {
      await expect(webpackResolves(config, form), form).resolves.toEqual([STUB.slice(2)]);
    }
  });

  it.each(['github', 'foss'])('keeps the module in both bundlers for %s', async (channel) => {
    const config = await buildConfig({ ...flagsOf(channel), NEXT_PUBLIC_APP_PLATFORM: 'tauri' });
    expect(config.turbopack?.resolveAlias?.[SANDBOX]).toBeUndefined();
    for (const form of ['alias', 'relative'] as const) {
      await expect(webpackResolves(config, form), form).resolves.toEqual([
        'src/novikku/source/sandbox/index.ts',
      ]);
    }
  });
});

describe('the dev server', () => {
  const load = async (phase: string, nodeEnv: string, env: Record<string, string | undefined>) => {
    stubEnv(env);
    vi.stubEnv('VITEST', '');
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.doMock('@opennextjs/cloudflare', () => ({ initOpenNextCloudflareForDev: () => {} }));
    const config = (await importConfig()) as (phase: string) => Config;
    return config(phase);
  };
  const dev = (env: Record<string, string | undefined>) =>
    load('phase-development-server', 'development', env);

  it.each([
    [{ NEXT_PUBLIC_APP_PLATFORM: 'tauri' }, 'github'],
    [{ NEXT_PUBLIC_APP_PLATFORM: 'tauri', TAURI_ENV_PLATFORM: 'ios' }, 'ios-ipa'],
    [{ NEXT_PUBLIC_APP_PLATFORM: 'web' }, 'web'],
  ])('takes the channel of its platform when none is set: %o', async (env, channel) => {
    const config = await dev(env);
    for (const [name, value] of Object.entries(flagsOf(channel))) {
      expect(process.env[name], name).toBe(value);
    }
    expect(config.turbopack?.resolveAlias?.[SANDBOX]).toBe(channel === 'github' ? undefined : STUB);
  });

  it('refuses a partly set channel', async () => {
    await expect(
      dev({ NEXT_PUBLIC_APP_PLATFORM: 'tauri', NEXT_PUBLIC_NVK_UPDATER: 'off' }),
    ).rejects.toThrow(/NEXT_PUBLIC_NVK_CHANNEL/);
  });

  it('is told by the phase, not by NODE_ENV', async () => {
    const env = { NEXT_PUBLIC_APP_PLATFORM: 'tauri' };
    await load('phase-development-server', 'production', env);
    expect(process.env['NEXT_PUBLIC_NVK_CHANNEL']).toBe('github');
    await expect(load(BUILD, 'development', env)).rejects.toThrow(/CHANNEL is not set/);
  });
});

// With these on, Turbopack can drop or get round a module's marker statement.
describe('the Turbopack options that would undo the absence check', () => {
  const OPTIONS = [
    'turbopackModuleFragments',
    'turbopackCrossModuleConstants',
    'turbopackImportTypeBytes',
  ];

  it.each(Object.keys(TABLE))('are all off for %s', async (channel) => {
    const config = await buildConfig({
      ...flagsOf(channel),
      NEXT_PUBLIC_APP_PLATFORM: platformOf(channel),
    });
    expect(OPTIONS.filter((option) => config.experimental?.[option])).toEqual([]);
  });
});

describe('a flag that is not exactly an enabled value', () => {
  it.each([undefined, 'OFF', 'On', 'true', ''])('leaves the module out: %j', async (value) => {
    stubEnv({ NEXT_PUBLIC_NVK_PLUGIN_RUNTIME: value });
    const config = (await importConfig()) as Config;
    expect(config.turbopack?.resolveAlias?.[SANDBOX]).toBe(STUB);
    await expect(webpackResolves(config, 'relative')).resolves.toEqual([STUB.slice(2)]);
  });

  it('keeps the module for "on"', async () => {
    stubEnv({ NEXT_PUBLIC_NVK_PLUGIN_RUNTIME: 'on' });
    const config = (await importConfig()) as Config;
    expect(config.turbopack?.resolveAlias?.[SANDBOX]).toBeUndefined();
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

  // The Tauri CLI hands Xcode, which runs cargo for iOS, no other names.
  it('repeats for Xcode what the native build reads', () => {
    const all = print.replace('"NEXT_PUBLIC_NVK_"', '"TAURI_NVK_"');
    const stale = { TAURI_NVK_UPDATER: 'on', TAURI_NVK_STRAY: 'on', TAURI_NVK_RELEASE_SERIAL: '1' };
    const copies = (channel: string, env: Record<string, string>) =>
      JSON.parse(run([channel, '--', process.execPath, '-e', all], { ...stale, ...env }).stdout);
    expect(copies('ios-ipa', { NVK_RELEASE_SERIAL: '1766563200' })).toEqual({
      TAURI_NVK_UPDATER: 'notice',
      TAURI_NVK_RELEASE_SERIAL: '1766563200',
    });
    expect(copies('ios-appstore', {})).toEqual({ TAURI_NVK_UPDATER: 'off' });
    // The names that build_config.rs reads.
    const rust = readFileSync(join(APP_ROOT, 'src-tauri/src/novikku/build_config.rs'), 'utf8');
    for (const name of ['UPDATER', 'RELEASE_SERIAL']) expect(rust).toContain(`"TAURI_NVK_${name}"`);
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
