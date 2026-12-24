// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// `tauri.conf.json` keeps Readest's updater and link schemes, and
// `tauri.novikku.conf.json` replaces them in every build. The check that stops a
// build is in src-tauri/src/novikku/build_config.rs, with its own tests.

interface TauriPlugins {
  plugins: {
    'deep-link': {
      mobile: { scheme: string[]; host?: string }[];
      desktop: { schemes: string[] };
    };
    updater: { pubkey: string; endpoints: string[] };
  };
}

const APP = join(import.meta.dirname, '../../..');
const OVERLAY = 'src-tauri/tauri.novikku.conf.json';
const read = (file: string) => readFileSync(join(APP, file), 'utf8');
const readest = (JSON.parse(read('src-tauri/tauri.conf.json')) as TauriPlugins).plugins;
const novikku = (JSON.parse(read(OVERLAY)) as TauriPlugins).plugins;

// Schemes and app-link hosts that Readest registers and Novikku leaves out on
// purpose. One that is in neither this list nor the overlay came with a merge.
const SCHEMES = [
  'readest',
  'readest-onedrive',
  'readest-dropbox',
  'com.googleusercontent.apps.209390247301-ctpmep68ppfa56r1b8tr35e4qi4p60kq',
];
const REMOVED = { mobile: ['https://web.readest.com', ...SCHEMES], desktop: SCHEMES };

const links = (plugins: TauriPlugins['plugins']) => ({
  mobile: plugins['deep-link'].mobile.flatMap(({ scheme, host }) =>
    scheme.map((name) => (host ? `${name}://${host}` : name)),
  ),
  desktop: plugins['deep-link'].desktop.schemes,
});

describe("Novikku's Tauri overlay", () => {
  it.each(['mobile', 'desktop'] as const)('decides on every %s scheme of Readest', (platform) => {
    const ours = links(novikku)[platform];
    const known = [...ours, ...REMOVED[platform]];
    expect(links(readest)[platform].filter((link) => !known.includes(link))).toEqual([]);
    expect(REMOVED[platform].filter((link) => ours.includes(link))).toEqual([]);
    expect(ours).toContain('novikku');
  });

  it('replaces the updater address and key', () => {
    expect(novikku.updater.endpoints).toEqual([
      'https://github.com/novikku/novikku/releases/latest/download/latest.json',
    ]);
    expect(novikku.updater.pubkey).toBeTruthy();
    expect(novikku.updater.pubkey).not.toBe(readest.updater.pubkey);
  });
});

describe('every Tauri command gets the overlay', () => {
  // `pnpm tauri` adds it. A command that calls the CLI itself has to name it.
  const direct = /(?<!pnpm )(?<![\w:./-])tauri (?:(?:android|ios) )?(?:dev|build|bundle|run)\b/;
  const scripts = Object.entries(
    (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts,
  );
  const shell = readdirSync(join(APP, 'scripts'))
    .filter((name) => name.endsWith('.sh'))
    .map((name): [string, string] => [name, read(`scripts/${name}`).replaceAll('\\\n', ' ')]);

  it('in the package and shell scripts', () => {
    const commands = [...scripts, ...shell].flatMap(([name, text]) =>
      text
        .split(/\n|&& /)
        .filter((line) => !/^\s*(#|echo)/.test(line) && direct.test(line))
        .map((line) => ({ name, overlay: line.includes(`--config ${OVERLAY}`) })),
    );
    expect(commands.length).toBeGreaterThan(10);
    expect(commands.filter(({ overlay }) => !overlay)).toEqual([]);
  });

  // The wrapper beside a CLI that only prints its arguments.
  const root = mkdtempSync(join(tmpdir(), 'nvk-overlay-'));
  const app = join(root, 'apps/readest-app');
  const cli = join(app, 'node_modules/@tauri-apps/cli');
  mkdirSync(cli, { recursive: true });
  writeFileSync(join(cli, 'tauri.js'), 'console.log(JSON.stringify(process.argv.slice(2)));');
  writeFileSync(join(root, 'Cargo.lock'), '');
  cpSync(join(APP, 'scripts/tauri.mjs'), join(app, 'scripts/tauri.mjs'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const run = (...args: string[]) => {
    const { stdout } = spawnSync('node', [join(app, 'scripts/tauri.mjs'), ...args], {
      encoding: 'utf8',
      // Linux runs dev, build and bundle through the CEF CLI.
      env: { ...process.env, TAURI_CEF_CLI: join(cli, 'tauri.js'), TAURI_CEF_CARGO: '' },
    });
    return JSON.parse(stdout) as string[];
  };
  const configs = (args: string[]) =>
    args.flatMap((arg, i) =>
      args[i - 1] === '--config' && !arg.endsWith('cef.toml') ? [arg] : [],
    );

  it.each([
    'dev',
    'build --bundles app',
    'bundle',
    'android init',
    'android dev',
    'android build -- --features devtools',
    'ios init',
    'ios build --debug',
    'ios run',
  ])('from pnpm tauri %s', (command) => {
    const args = run(...command.split(' '));
    // macOS puts temporary folders behind a link.
    expect(configs(args).map((file) => file.endsWith(join(app, OVERLAY)))).toEqual([true]);
    const end = args.indexOf('--');
    if (end >= 0) expect(args.indexOf('--config')).toBeLessThan(end);
  });

  it('before a --config on the command line', () => {
    const [ours, theirs] = configs(run('build', '--config', 'other.json'));
    expect(ours).toMatch(/tauri\.novikku\.conf\.json$/);
    expect(theirs).toBe('other.json');
  });

  it.each([
    'icon a.png',
    'ios xcode-script',
    'android android-studio-script',
    'info',
  ])('but not pnpm tauri %s, which takes none', (command) => {
    expect(run(...command.split(' '))).toEqual(command.split(' '));
  });
});
