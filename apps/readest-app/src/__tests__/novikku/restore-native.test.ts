import { crc32 } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreFromBackupZip } from '@/services/backupService';
import { bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH } from './restoreHarness';

/** P0-25: the native extractor is told what the page checked of each entry. */

type Args = { entries: string[]; checks: { size: number; crc32: number }[] };
const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));
vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: native.invoke }));

const book = `${HASH}/Book.epub`;
const cover = `${HASH}/cover.png`;
const other = `${OTHER_HASH}/Book.epub`;
const files: Record<string, string> = {
  'library.json': JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]),
  [book]: 'the first book',
  [cover]: 'a cover',
  [other]: 'the second, longer book',
  [`${OTHER_HASH}/config.json`]: '{"location":"x"}',
};

const restore = async (damage: string[] = []) => {
  const target = memoryDevice();
  const result = await restoreFromBackupZip(
    target.appService,
    await damagedZip(files, damage),
    undefined,
    '/picked/backup.zip',
  );
  return { ...target, result };
};

beforeEach(() => {
  native.invoke.mockReset();
  native.invoke.mockResolvedValue([]);
});

describe('what the native extractor is given', () => {
  it('is the size and checksum that the page read of each entry it names', async () => {
    await restore();
    expect(native.invoke).toHaveBeenCalledOnce();
    const { entries, checks } = native.invoke.mock.lastCall![1] as Args;
    expect(entries).toEqual([book, cover, other]);
    expect(checks).toEqual(
      entries.map((name) => ({ size: files[name]!.length, crc32: crc32(files[name]!) })),
    );
  });

  it('is not written again by the page when some entries are damaged', async () => {
    native.invoke.mockResolvedValue([book]);
    const { writes, books, result } = await restore([book]);
    expect(native.invoke).toHaveBeenCalledOnce();
    // Of the files, the page writes only the checked config, and after the rest.
    expect(writes.filter((write) => write.includes('/'))).toEqual([`${OTHER_HASH}/config.json`]);
    expect(books().map((row) => row.hash)).toEqual([OTHER_HASH]);
    expect(result).toMatchObject({ booksAdded: 1 });
    expect(result.problems).toMatchObject({ damagedBooks: 1, damagedFiles: [], unreadBooks: 0 });
  });

  it('is refused as a whole, and the page then writes what it checked itself', async () => {
    native.invoke.mockRejectedValue(`${book}: not the entry that was checked`);
    const target = await restore();
    expect(target.files[book]).toBe(files[book]);
    expect(target.files[other]).toBe(files[other]);
    expect(target.result).toMatchObject({ booksAdded: 2 });
    expect(target.result.problems).toBeUndefined();
  });
});
