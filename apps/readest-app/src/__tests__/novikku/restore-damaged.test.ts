import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreFromBackupZip } from '@/services/backupService';
import { bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH } from './restoreHarness';

/** P0-20a: a damaged file of a backup is never written, and never counts as restored. */

const native = vi.hoisted(() => ({ on: false, refusal: '' }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => native.on,
}));
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {},
  invoke: async () => {
    throw new Error(native.refusal);
  },
}));
// Reading statistics open a database; only whether they were merged matters here.
const stats = vi.hoisted(() => vi.fn());
vi.mock('@/services/statistics/statisticsDb', () => ({
  StatisticsDb: { open: async () => ({ applyRemoteEvents: stats }) },
}));

const book = `${HASH}/Book.epub`;
const other = `${OTHER_HASH}/Book.epub`;
const config = `${HASH}/config.json`;
const backup = (
  files: Record<string, string> = {},
  rows = [bookRow(HASH), bookRow(OTHER_HASH)],
) => ({
  'library.json': JSON.stringify(rows),
  [book]: 'the first book',
  [other]: 'the second book',
  ...files,
});

const restore = async (
  files: Record<string, string>,
  damage: string[],
  own: Parameters<typeof memoryDevice>[0] = {},
) => {
  const target = memoryDevice(own);
  const result = await restoreFromBackupZip(
    target.appService,
    await damagedZip(files, damage),
    undefined,
    native.on ? '/picked/backup.zip' : undefined,
  );
  return { ...target, result };
};

beforeEach(() => {
  native.on = false;
  native.refusal = `${book}: Invalid checksum`;
  stats.mockClear();
});

describe.each([
  ['the page reader', false],
  ['the page reader after the native one refused', true],
])('restoring a damaged book with %s', (_label, isNative) => {
  beforeEach(() => {
    native.on = isNative;
  });

  it('does not write or list a new damaged book, and restores the others', async () => {
    const { files, books, result } = await restore(backup(), [book]);
    expect(files[book]).toBeUndefined();
    expect(books().map((row) => row.hash)).toEqual([OTHER_HASH]);
    expect(files[other]).toBe('the second book');
    expect(result.booksAdded).toBe(1);
    expect(result.problems?.damagedBooks).toBe(1);
  });

  it('keeps the good book the device has', async () => {
    const { files, books, result } = await restore(backup(), [book], {
      books: [bookRow(HASH)],
      files: { [book]: 'the good book' },
    });
    expect(files[book]).toBe('the good book');
    expect(books()).toHaveLength(2);
    expect(result).toMatchObject({ booksAdded: 1, booksUpdated: 0 });
    expect(result.problems?.damagedBooks).toBe(1);
  });
});

describe('restoring other damaged files', () => {
  it('leaves a deleted book deleted when its file is damaged', async () => {
    const { books } = await restore(backup(), [book], {
      books: [bookRow(HASH, { deletedAt: 5, downloadedAt: null })],
    });
    expect(books().find((row) => row.hash === HASH)).toMatchObject({ deletedAt: 5 });
  });

  it('keeps a new book whose cover alone is damaged, and says so', async () => {
    const cover = `${HASH}/cover.png`;
    const { files, books, result } = await restore(backup({ [cover]: 'picture' }), [cover]);
    expect(files[cover]).toBeUndefined();
    expect(files[book]).toBe('the first book');
    expect(books()).toHaveLength(2);
    expect(result.problems?.damagedBooks).toBe(1);
  });

  it.each([
    ['new', {}],
    ['known', { books: [bookRow(HASH)], files: { [config]: '{"location":"here"}' } }],
  ])('keeps the device’s config of a %s book whose config is damaged', async (_label, own) => {
    const { files, result } = await restore(
      backup({ [config]: '{"location":"x"}' }),
      [config],
      own,
    );
    expect(files[config]).toBe((own as { files?: Record<string, string> }).files?.[config]);
    expect(files[other]).toBe('the second book');
    expect(result.problems?.damagedBooks).toBe(1);
  });

  it('does not import a damaged book that the list leaves out', async () => {
    const { files, mocks, result } = await restore(backup({}, [bookRow(OTHER_HASH)]), [book]);
    expect(mocks.importBook).not.toHaveBeenCalled();
    expect(files[book]).toBeUndefined();
    expect(result.problems?.damagedBooks).toBe(1);
  });

  it('removes nothing the device has in the folder of a book it cannot restore', async () => {
    const kept = `${HASH}/config.json`;
    const { files, writes } = await restore(backup(), [book], { files: { [kept]: '{}' } });
    expect(files[kept]).toBe('{}');
    expect(writes.filter((write) => write.startsWith('rm'))).toEqual([]);
  });

  it('names damaged settings and statistics, and merges neither', async () => {
    const files = backup({
      'settings.json': '{"keepLogin":true}',
      'statistics.json': '{"books":[],"events":[]}',
    });
    const { writes, result } = await restore(files, ['settings.json', 'statistics.json']);
    expect(writes).not.toContain('settings');
    expect(stats).not.toHaveBeenCalled();
    expect(result.settingsRestored).toBe(false);
    expect(result.problems?.damagedFiles).toEqual(['settings.json', 'statistics.json']);
  });

  it('keeps a new good book when another file in its folder is damaged', async () => {
    const extra = `${HASH}/notes.txt`;
    const { files, books, result } = await restore(backup({ [extra]: 'some notes' }), [extra]);
    expect(books()).toHaveLength(2);
    expect(files[book]).toBe('the first book');
    expect(result).toMatchObject({ booksAdded: 2 });
    expect(result.problems?.damagedBooks).toBe(1);
  });

  it('counts a known book whose cover alone is damaged as updated', async () => {
    const cover = `${HASH}/cover.png`;
    const { result } = await restore(backup({ [cover]: 'picture' }), [cover], {
      books: [bookRow(HASH), bookRow(OTHER_HASH)],
    });
    expect(result.booksUpdated).toBe(2);
    expect(result.problems?.damagedBooks).toBe(1);
  });

  it.each([
    ['library list', 'library.json', backup()],
    ['settings alone', 'settings.json', { 'settings.json': '{"keepLogin":true}' }],
  ])('says the backup is damaged for a damaged %s', async (_label, name, files) => {
    const target = memoryDevice();
    await expect(
      restoreFromBackupZip(target.appService, await damagedZip(files, [name])),
    ).rejects.toThrow("This backup is damaged and can't be restored.");
    expect(target.writes).toEqual([]);
  });

  it('names a damaged vocabulary file', async () => {
    const files = backup({ 'vocabulary.json': '{"version":1,"entries":[]}' });
    const { result } = await restore(files, ['vocabulary.json']);
    expect(result.problems?.damagedFiles).toEqual(['vocabulary.json']);
  });

  it('writes nothing of a backup whose library list is damaged', async () => {
    const target = memoryDevice();
    const zip = await damagedZip(backup(), ['library.json']);
    await expect(restoreFromBackupZip(target.appService, zip)).rejects.toThrow();
    expect(target.writes).toEqual([]);
  });

  it('reports no problem for a good backup', async () => {
    const { result } = await restore(backup(), []);
    expect(result).toMatchObject({ booksAdded: 2 });
    expect(result.problems).toBeUndefined();
  });
});

/**
 * The file plugin checks its scope on every write (`resolve_path` in tauri-plugin-fs), so what
 * the native extractor refuses as forbidden is refused again here. This pins that the page
 * writes through that plugin alone and stops at its refusal.
 */
describe('a path the native extractor refuses as forbidden', () => {
  it('is not written by the page reader either', async () => {
    native.on = true;
    native.refusal = `${book}: forbidden path`;
    const target = memoryDevice();
    target.mocks.writeFile = vi.fn(async (path: string) => {
      if (path === book) throw new Error('forbidden path');
    });
    await expect(
      restoreFromBackupZip(
        target.appService,
        await damagedZip(backup()),
        undefined,
        '/picked/backup.zip',
      ),
    ).rejects.toThrow('forbidden path');
    expect(target.files[book]).toBeUndefined();
  });
});

/** Parses, but is nested too deeply to be cleaned. */
const deep = `{"viewSettings":{"a":${'['.repeat(20_000)}${']'.repeat(20_000)}}}`;

describe('a config that cannot be cleaned', () => {
  it.each([
    ['new', {}],
    ['known', { books: [bookRow(HASH)], files: { [book]: 'the good book' } }],
  ])('stops the restore of a %s book before anything is written', async (_label, own) => {
    const target = memoryDevice(own);
    const zip = await damagedZip(backup({ [config]: deep }));
    await expect(restoreFromBackupZip(target.appService, zip)).rejects.toThrow(
      "This backup is damaged and can't be restored.",
    );
    expect(target.writes).toEqual([]);
  });
});
