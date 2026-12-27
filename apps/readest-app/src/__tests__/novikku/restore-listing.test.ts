import { type FileEntry, ZipReader } from '@zip.js/zip.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareBookConfigs } from '@/novikku/restoreLibrary';
import { RestoreProblems } from '@/novikku/restoreProblems';
import { restoreFromBackupZip } from '@/services/backupService';
import { bookRow, damagedZip, memoryDevice } from './restoreHarness';

/** P0-20a: listing a large library takes time in proportion to it. */

afterEach(() => vi.restoreAllMocks());

const hashOf = (i: number) => i.toString(16).padStart(32, '0');

/** A library of `books`, one more folder that the list leaves out, and how often names were read. */
const restore = async (books: number) => {
  let entries = 0;
  let reads = 0;
  const list = ZipReader.prototype.getEntriesGenerator;
  vi.spyOn(ZipReader.prototype, 'getEntriesGenerator').mockImplementation(async function* (
    this: ZipReader<unknown>,
    ...args
  ) {
    const all = list.apply(this, args);
    for (;;) {
      const next = await all.next();
      if (next.done) return next.value;
      const name = next.value.filename;
      entries++;
      Object.defineProperty(next.value, 'filename', {
        get: () => {
          reads++;
          return name;
        },
      });
      yield next.value;
    }
  });
  const hashes = Array.from({ length: books }, (_, i) => hashOf(i));
  const unlisted = hashOf(books);
  const files: Record<string, string> = {
    'library.json': JSON.stringify(hashes.map((hash) => bookRow(hash))),
  };
  for (const hash of [...hashes, unlisted]) {
    files[`${hash}/Book.epub`] = `book ${hash}`;
    files[`${hash}/cover.png`] = `cover ${hash}`;
  }
  const target = memoryDevice();
  const result = await restoreFromBackupZip(target.appService, await damagedZip(files));
  vi.restoreAllMocks();
  return { files, target, result, perEntry: reads / entries, unlisted };
};

describe('the files of each book in a backup', () => {
  it('are restored for listed books and imported for the others', async () => {
    const { files, target, result, unlisted } = await restore(3);
    const { 'library.json': _list, ...expected } = files;
    expect(target.files).toEqual(expected);
    expect(result).toMatchObject({ booksAdded: 3, booksUpdated: 0 });
    expect(target.mocks.importBook).toHaveBeenCalledOnce();
    expect(target.mocks.importBook.mock.calls[0]![0]).toBe(`/data/Books/${unlisted}/Book.epub`);
  });

  it('are found by going through the names no more often for more books', async () => {
    const few = await restore(3);
    const many = await restore(60);
    expect(many.perEntry).toBeLessThan(few.perEntry * 2);
  });

  it('can be more than a function takes as arguments', async () => {
    const entries = Array.from(
      { length: 500_000 },
      () => ({ filename: `${hashOf(1)}/a.mp3` }) as FileEntry,
    );
    await prepareBookConfigs(
      { exists: async () => false } as never,
      entries,
      [],
      new Set(),
      new RestoreProblems(),
    );
    expect(entries).toHaveLength(500_000);
  });
});
