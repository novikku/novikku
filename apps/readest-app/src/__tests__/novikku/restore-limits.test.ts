import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESTORE_LIMITS } from '@/novikku/restoreLimits';
import { restoreFromBackupZip } from '@/services/backupService';
import { bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH } from './restoreHarness';

/** P0-20a: what a backup may hold is limited, and checked before anything is taken from it. */

const shipped = { ...RESTORE_LIMITS };
afterEach(() => {
  Object.assign(RESTORE_LIMITS, shipped);
});

const book = `${HASH}/Book.epub`;
const config = `${HASH}/config.json`;
const long = 'x'.repeat(2000);
const library = JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]);
const files = {
  'library.json': library,
  [book]: 'the first book',
  [`${OTHER_HASH}/Book.epub`]: 'the second book',
};

const restore = async (backup: Record<string, string>) => {
  const target = memoryDevice();
  const restoring = restoreFromBackupZip(target.appService, await damagedZip(backup));
  return { ...target, restoring };
};

describe('the limits of a backup', () => {
  it('are far beyond what a library holds', () => {
    const GiB = 1024 ** 3;
    expect(shipped.archiveBytes).toBeGreaterThanOrEqual(512 * GiB);
    expect(shipped.entryBytes).toBeGreaterThanOrEqual(8 * GiB);
    expect(shipped.entries).toBeGreaterThanOrEqual(500_000);
    expect(shipped.jsonBytes).toBeGreaterThanOrEqual(128 * 1024 ** 2);
    expect(shipped.libraryBytes).toBeGreaterThanOrEqual(32 * 1024 ** 2);
    expect(shipped.jsonBytes).toBeLessThan(GiB);
  });

  it.each([
    ['an archive over the size limit', { archiveBytes: 100 }, 'too large to restore'],
    ['more entries than the limit', { entries: 2 }, 'too many files'],
  ])('refuses %s and writes nothing', async (_label, limits, message) => {
    Object.assign(RESTORE_LIMITS, limits);
    const { writes, restoring } = await restore(files);
    await expect(restoring).rejects.toThrow(message);
    expect(writes).toEqual([]);
  });

  it('refuses a book over the entry limit, and restores the others', async () => {
    Object.assign(RESTORE_LIMITS, { entryBytes: 1000 });
    const {
      files: written,
      books,
      restoring,
    } = await restore({
      ...files,
      'library.json': JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]),
      [book]: long,
    });
    const result = await restoring;
    expect(written[book]).toBeUndefined();
    expect(books().map((row) => row.hash)).toEqual([OTHER_HASH]);
    expect(result.booksAdded).toBe(1);
    expect(result.problems).toMatchObject({ oversizeBooks: 1, damagedBooks: 0 });
  });

  it.each([
    ['config', config, 'configBytes', { oversizeBooks: 1, oversizeFiles: [] }],
    [
      'statistics',
      'statistics.json',
      'jsonBytes',
      { oversizeBooks: 0, oversizeFiles: ['statistics.json'] },
    ],
    [
      'settings',
      'settings.json',
      'settingsBytes',
      { oversizeBooks: 0, oversizeFiles: ['settings.json'] },
    ],
  ] as const)('refuses a %s file over its limit', async (_label, name, limit, problems) => {
    Object.assign(RESTORE_LIMITS, { [limit]: 1500 });
    const vocabulary = vi.fn();
    const {
      files: written,
      writes,
      restoring,
    } = await restore({
      ...files,
      [book]: long,
      [name]: JSON.stringify({ note: long }),
    });
    const result = await restoring;
    // A book file is not a JSON part.
    expect(written[book]).toBe(long);
    expect(written[config]).toBeUndefined();
    expect(writes).not.toContain('settings');
    expect(vocabulary).not.toHaveBeenCalled();
    expect(result.problems).toMatchObject(problems);
  });

  it('restores the settings when only the library list is over its limit', async () => {
    Object.assign(RESTORE_LIMITS, { libraryBytes: 100 });
    const { writes, restoring } = await restore({ ...files, 'settings.json': '{}' });
    const result = await restoring;
    expect(writes).toEqual(['settings']);
    expect(result).toMatchObject({ libraryRestored: false, settingsRestored: true });
    expect(result.problems?.oversizeFiles).toEqual(['library.json']);
  });

  it('refuses a backup whose every JSON part is over the limit', async () => {
    Object.assign(RESTORE_LIMITS, { libraryBytes: 100 });
    const { writes, restoring } = await restore(files);
    await expect(restoring).rejects.toThrow('too large to restore');
    expect(writes).toEqual([]);
  });
});
