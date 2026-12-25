/**
 * What a backup may hold (P0-20a), far beyond an honest library: several
 * thousand books with long audiobooks are a few hundred GiB, and a paired
 * audiobook can be hundreds of files. The sizes are those the archive
 * declares; a reader stops at a declared size.
 */
import type { Entry, ZipReader } from '@zip.js/zip.js';
import { getLibraryFilename } from '@/utils/book';
import { VOCABULARY_FILENAME } from '@/services/vocabulary/persistence';
import { stubNvkTranslation as _nvk } from './i18nStub';
import { translateNvk } from './i18nNamespace';

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;

export const RESTORE_LIMITS = {
  archiveBytes: 1024 * GiB,
  entries: 1_000_000,
  /**
   * All files together may declare this many times the archive's own size, plus
   * the slack. Books are stored as they are, so an honest backup is near once;
   * only its text parts are compressed, and the slack covers those of a library
   * of few books.
   */
  totalFactor: 10,
  totalSlackBytes: GiB,
  /** One file: a whole audiobook in one is a few GiB. */
  entryBytes: 16 * GiB,
  /** One JSON file, which is read into memory and parsed. */
  jsonBytes: 256 * MiB,
};

const TOO_LARGE = _nvk('This backup file is too large to restore.');
const TOO_MANY = _nvk('This backup file holds too many files to restore.');

export const tooLargeError = () => new Error(translateNvk(TOO_LARGE));

export const checkArchiveSize = (bytes: number) => {
  if (bytes > RESTORE_LIMITS.archiveBytes) throw tooLargeError();
};

const checkEntryCount = (count: number) => {
  if (count > RESTORE_LIMITS.entries) throw new Error(translateNvk(TOO_MANY));
};

/** The entries of the archive, counted and added up as they are listed. */
export async function listEntries(
  reader: ZipReader<unknown>,
  archiveBytes: number,
): Promise<Entry[]> {
  const { totalFactor, totalSlackBytes } = RESTORE_LIMITS;
  const entries: Entry[] = [];
  let declared = 0;
  for await (const entry of reader.getEntriesGenerator()) {
    entries.push(entry);
    declared += entry.uncompressedSize;
    checkEntryCount(entries.length);
    if (declared > archiveBytes * totalFactor + totalSlackBytes) throw tooLargeError();
  }
  return entries;
}

const isJsonPart = (name: string) =>
  name.endsWith('/config.json') ||
  [getLibraryFilename(), 'settings.json', 'statistics.json', VOCABULARY_FILENAME].includes(name);

export const isOverLimit = (name: string, bytes: number) =>
  bytes > (isJsonPart(name) ? RESTORE_LIMITS.jsonBytes : RESTORE_LIMITS.entryBytes);
