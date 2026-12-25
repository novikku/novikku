import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const APP = join(import.meta.dirname, '../../..');
const read = (file: string) => readFileSync(join(APP, file), 'utf8');

// What src-tauri/src/novikku/program_folder.rs allows beside the program.
const rust = read('src-tauri/src/novikku/program_folder.rs');
const names = (list: string) =>
  [
    ...rust
      .split(`const ${list}: `)[1]!
      .split(';')[1]!
      .matchAll(/"([^"]+)"/g),
  ].map((m) => m[1]!);
const FOLDERS = names('FOLDERS');
const FILES = names('FILES');

const PROGRAM = 'D:/Novikku';
const { invokeMock, refused, touched } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  touched: [] as string[],
  refused: [] as string[],
}));

/** The scope: throws for a path beside the program that Rust doesn't allow. */
const check = (path: string) => {
  touched.push(path);
  const name = path.startsWith(PROGRAM) ? path.slice(PROGRAM.length + 1) : undefined;
  if (name === undefined || FILES.includes(name) || FOLDERS.includes(name.split('/')[0]!)) return;
  refused.push(path);
  throw new Error(`forbidden path: ${path}`);
};

vi.mock('@tauri-apps/plugin-os', () => ({ type: () => 'windows' }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => path,
}));
vi.mock('@tauri-apps/api/path', () => ({
  join: async (...parts: string[]) => parts.filter(Boolean).join('/'),
  basename: async (path: string) => path.split('/').pop(),
  appDataDir: async () => '/data',
  appConfigDir: async () => '/config',
  appCacheDir: async () => '/cache',
  appLogDir: async () => '/log',
  tempDir: async () => '/tmp',
}));
vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppConfig: 13, AppData: 14, AppLog: 17, AppCache: 16, Temp: 12 },
  exists: async (path: string) => {
    check(path);
    return false;
  },
  mkdir: async (path: string) => check(path),
  writeTextFile: async (path: string) => check(path),
  readTextFile: async (path: string) => {
    check(path);
    throw new Error('no such file');
  },
  readDir: async (path: string) => {
    check(path);
    return [];
  },
}));

import { NativeAppService, nativeFileSystem } from '@/services/nativeAppService';
import { saveFeeds } from '@/services/rss/feedPersistence';
import { DATA_SUBDIR } from '@/services/constants';

const { resolvePath } = nativeFileSystem;

describe('the Windows portable app', () => {
  beforeEach(() => {
    nativeFileSystem.resolvePath = resolvePath;
    refused.length = 0;
    touched.length = 0;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('NEXT_PUBLIC_PORTABLE_APP', 'true');
    invokeMock.mockImplementation(async (command: string, args?: { path?: string }) => {
      if (command === 'get_executable_dir') return PROGRAM;
      if (command === 'write_file_atomic') check(args!.path!);
      return undefined;
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('starts, saves and moves its library with only its data in the file scope', async () => {
    const service = new NativeAppService();
    await service.init();
    expect(service.isPortableApp).toBe(true);
    await service.createDir('', 'Books', true);
    await saveFeeds(service.fs, []);
    await service.createDir('obsidian', 'Settings');
    await service.writeFile('obsidian/hash.json', 'Settings', '{}');
    // A new library folder forgets which folders are known to exist.
    await service.setCustomRootDir('E:/Library');
    await saveFeeds(service.fs, []);

    expect(refused).toEqual([]);
    const written = invokeMock.mock.calls
      .filter(([command]) => command === 'write_file_atomic')
      .map(([, args]) => (args as { path: string }).path);
    expect(new Set(written)).toEqual(new Set(FILES.map((name) => `${PROGRAM}/${name}`)));
  });

  // Only the build makes the app portable, not a settings.json beside the program.
  it.each([undefined, '', 'false'])('is no build with the flag %j', async (flag) => {
    vi.stubEnv('NEXT_PUBLIC_PORTABLE_APP', flag);
    const service = new NativeAppService();
    await service.init();
    expect(service.isPortableApp).toBe(false);
    expect(touched.length).toBeGreaterThan(0);
    expect(touched.filter((path) => path.startsWith(PROGRAM))).toEqual([]);
  });

  // A tripwire, no proof: it goes off when another file names the base 'Settings' in a
  // call. It sees neither a base in a variable nor a new file name in one of these. What
  // Readest starts to keep there needs a place in FILES or FOLDERS.
  // It reads every file under src, which takes long on a loaded machine.
  it('has the known users of the base Settings', { timeout: 30_000 }, () => {
    expect(FOLDERS).toEqual([DATA_SUBDIR, 'obsidian']);
    const asBase = /(?:,|^)\s*'Settings'\s*[,)]/m;
    // Read from the disk, not from git: under a git hook, git's own variables point
    // `git ls-files` somewhere else and it lists nothing.
    const users = readdirSync(join(APP, 'src'), { recursive: true, encoding: 'utf8' })
      .map((file) => `src/${file.split(sep).join('/')}`)
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
      .filter((file) => asBase.test(read(file)))
      .sort();
    expect(users).toEqual([
      'src/components/Providers.tsx', // settings.json
      'src/services/nodeAppService.ts', // not the portable app
      'src/services/obsidian/vaultSync.ts', // obsidian/
      'src/services/rss/feedPersistence.ts', // feeds.json
      'src/services/settingsService.ts', // settings.json
    ]);
  });
});

describe('the asset scope', () => {
  // $RESOURCE is the program's folder on Windows. Nothing reads it.
  it("is Readest's without the program's own folder", () => {
    const allow = (file: string) =>
      (
        JSON.parse(read(file)) as {
          app: { security: { assetProtocol: { scope: { allow: string[] } } } };
        }
      ).app.security.assetProtocol.scope.allow;
    const readest = allow('src-tauri/tauri.conf.json');
    expect(readest).toContain('$RESOURCE/**');
    expect(allow('src-tauri/tauri.novikku.conf.json')).toEqual(
      readest.filter((path) => path !== '$RESOURCE/**'),
    );
  });
});
