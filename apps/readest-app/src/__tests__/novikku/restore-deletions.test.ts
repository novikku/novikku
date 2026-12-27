import { describe, expect, it, vi } from 'vitest';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { LocalStore } from '@/services/sync/file/localStore';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { Book } from '@/types/book';
import { bookRow, HASH, type Loose, OTHER_HASH, restoreLibrary } from './restoreHarness';

/** P0-25: a restore brings books, and never a deletion. */

const HOUR = 3600 * 1000;
const AGO = Date.now() - HOUR;
const deleted = (over: Loose = {}) => bookRow(HASH, { updatedAt: AGO, deletedAt: AGO, ...over });
const requested = { fileSyncDeletionRequestedAt: AGO };

/** The folders a two-way sync of this library removes from a provider that has the book. */
const removedBySync = async (library: Book[]) => {
  const removed: string[] = [];
  const none = async () => null;
  const nothing = async () => {};
  const provider = {
    rootPath: '/',
    readText: none,
    readBinary: none,
    head: none,
    list: async (path: string) =>
      path.endsWith('/books')
        ? [{ name: HASH, path: `/Readest/books/${HASH}`, isDirectory: true }]
        : [],
    writeText: nothing,
    writeBinary: nothing,
    ensureDir: nothing,
    deleteDir: async (path: string) => {
      removed.push(path);
    },
  } as unknown as FileSyncProvider;
  const store = {
    loadConfig: none,
    loadBookFile: none,
    loadBookCover: none,
    resolveLocalBookPath: none,
    ...Object.fromEntries(
      [
        'saveBookConfig',
        'saveBookFile',
        'saveBookCover',
        'addBookToLibrary',
        'updateBookMetadata',
        'deleteBookLocally',
        'markBooksUploaded',
      ].map((name) => [name, nothing]),
    ),
  } as unknown as LocalStore;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await new FileSyncEngine(provider, store).syncLibrary(library, {
    strategy: 'silent',
    syncBooks: false,
    deviceId: 'd',
  });
  vi.restoreAllMocks();
  return removed;
};

describe('a deleted row of a backup', () => {
  it('is not restored for a book the device does not have', async () => {
    const { saved } = await restoreLibrary([deleted(requested), bookRow(OTHER_HASH)], {});
    expect(saved.map((row) => row.hash)).toEqual([OTHER_HASH]);
  });

  it('makes no later sync remove the book from the provider', async () => {
    const { saved } = await restoreLibrary([deleted(requested)], {});
    expect(await removedBySync(saved)).toEqual([]);
    // The device's own request does.
    expect(await removedBySync([deleted(requested)])).toHaveLength(1);
  });

  it('does not bring the book back from a file left in the backup', async () => {
    const { saved, written, result } = await restoreLibrary([deleted()], {
      [`${HASH}/Book.epub`]: 'left over',
    });
    expect(saved).toEqual([]);
    expect(written).toEqual({});
    expect(result).toMatchObject({ booksAdded: 0, booksUpdated: 0 });
  });

  it('changes nothing in the row of a book the device has', async () => {
    const mine = bookRow(HASH, { updatedAt: 5, downloadedAt: 4, progress: [3, 9], title: 'Mine' });
    const { saved } = await restoreLibrary(
      [deleted({ ...requested, downloadedAt: null, progress: null, title: 'Theirs' })],
      {},
      { books: [mine] },
    );
    expect(saved).toEqual([{ ...mine, deletedAt: null }]);
    expect(await removedBySync(saved)).toEqual([]);
  });

  it('does not date the device’s own deletion later', async () => {
    const mine = bookRow(HASH, { updatedAt: 5, deletedAt: 5, fileSyncDeletionRequestedAt: 5 });
    const { saved } = await restoreLibrary([deleted(requested)], {}, { books: [mine] });
    expect(saved).toEqual([mine]);
  });
});

describe('a request to remove a book from the provider', () => {
  it('is not taken from a backup, for a new book or a known one', async () => {
    const { saved } = await restoreLibrary(
      [bookRow(HASH, requested), bookRow(OTHER_HASH, { ...requested, updatedAt: AGO })],
      {},
      { books: [bookRow(OTHER_HASH)] },
    );
    expect(saved).toHaveLength(2);
    for (const row of saved) expect(row.fileSyncDeletionRequestedAt).toBeUndefined();
  });
});
