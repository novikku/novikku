import * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { restoreFromBackupZip } from '@/services/backupService';
import { NodeAppService } from '@/services/nodeAppService';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import type { Book } from '@/types/book';
import { getLocalBookFilename } from '@/utils/book';
import { partialMD5 } from '@/utils/md5';

/** P0-25: a folder that a backup's list leaves out is a book of its own, through the real import. */

const FIXTURE = path.join(process.cwd(), 'src/__tests__/fixtures/data/repro-3683.epub');
const CONFIG = JSON.stringify({ progress: [3, 9], booknotes: [{ id: 'mine' }] });

let folder: string;
let service: NodeAppService;
let bytes: Uint8Array;
let mine: Book;

/** The same book, by its title, author and identifier, in other bytes. */
const variant = (text: string) =>
  new Uint8Array(zipSync({ ...unzipSync(bytes), 'extra.txt': strToU8(text) }));
const hashOf = (data: Uint8Array) => partialMD5(new File([data.slice()], 'a.epub'));
const readBook = async (book: Book) =>
  new Uint8Array(
    (await service.readFile(getLocalBookFilename(book), 'Books', 'binary')) as ArrayBuffer,
  );

/** Restores a backup with these files and an empty list. */
const restore = (files: Record<string, Uint8Array>) =>
  restoreFromBackupZip(
    service,
    new Blob([zipSync({ 'library.json': strToU8('[]'), ...files }).slice()]),
  );

beforeEach(async () => {
  vi.spyOn(StatisticsDb, 'open').mockRejectedValue(new Error('no statistics'));
  folder = await fsp.mkdtemp(path.join(tmpdir(), 'nvk-restore-'));
  service = new NodeAppService(folder);
  await service.init();
  bytes = new Uint8Array(await fsp.readFile(FIXTURE));
  const library: Book[] = [];
  mine = (await service.importBook(new File([bytes.slice()], 'Mine.epub'), library))!;
  await service.writeFile(`${mine.hash}/config.json`, 'Books', CONFIG);
  await service.writeFile(`${mine.hash}/cover.png`, 'Books', 'my cover');
  await service.saveLibraryBooks(library);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fsp.rm(folder, { recursive: true, force: true });
});

it('leaves the device’s copy of the same book as it is, and adds the other', async () => {
  const before = await service.loadLibraryBooks();
  const one = variant('one');
  const two = variant('two');
  const [first, second] = [await hashOf(one), await hashOf(two)];
  const result = await restore({ [`${first}/A.epub`]: one, [`${second}/A.epub`]: two });

  const library = await service.loadLibraryBooks();
  expect(library.filter((book) => book.deletedAt).map((book) => book.hash)).toEqual([]);
  expect(library.map((book) => book.hash)).toEqual([mine.hash, first, second]);
  expect(library[0]).toEqual(before[0]);
  expect(await service.readFile(`${mine.hash}/config.json`, 'Books', 'text')).toBe(CONFIG);
  expect(await service.readFile(`${mine.hash}/cover.png`, 'Books', 'text')).toBe('my cover');
  expect(await readBook(library[0]!)).toEqual(bytes);
  expect(await readBook(library[1]!)).toEqual(one);
  expect(await readBook(library[2]!)).toEqual(two);
  expect(result).toMatchObject({ booksAdded: 2, booksUpdated: 0 });
});

it('brings back a book that the device deleted, once', async () => {
  const deleted = { ...mine, deletedAt: 5, downloadedAt: null };
  await service.saveLibraryBooks([deleted]);
  const result = await restore({ [`${mine.hash}/Mine.epub`]: bytes });
  const library = await service.loadLibraryBooks();
  expect(library.map((book) => [book.hash, book.deletedAt])).toEqual([[mine.hash, null]]);
  expect(result).toMatchObject({ booksAdded: 1 });
});
