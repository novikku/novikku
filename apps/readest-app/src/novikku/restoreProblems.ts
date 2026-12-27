/**
 * What a restore could not take from the files of a backup (P0-20a). A file
 * that does not match the archive's checksum, or can't be read from it, is never
 * written, and a book it belongs to does not count as restored.
 */
import type { FileEntry } from '@zip.js/zip.js';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { getLocalBookFilename } from '@/utils/book';
import { stubNvkTranslation as _nvk } from './i18nStub';
import { translateNvk } from './i18nNamespace';
import { isOverLimit, tooLargeError } from './restoreLimits';

export interface RestoreProblemSummary {
  /** Books with a damaged file. */
  damagedBooks: number;
  /** Damaged files that belong to no book. */
  damagedFiles: string[];
  /** Books with a file that could not be read, though the backup may be good. */
  unreadBooks: number;
  /** Files that could not be read and belong to no book. */
  unreadFiles: string[];
  /** Books with a file over its size limit. */
  oversizeBooks: number;
  /** Files over their size limit that belong to no book. */
  oversizeFiles: string[];
}

const DAMAGED = _nvk("This backup is damaged and can't be restored.");

export const damagedError = () => new Error(translateNvk(DAMAGED));

const UNREAD = _nvk(
  'This backup could not be read. Make sure its file is still there, then try again.',
);

/** The drive or the memory is at fault here, as far as is known, not the backup. */
const unreadError = () => new Error(translateNvk(UNREAD));

const DEVICE_UNREADABLE = _nvk(
  "A book's settings on this device could not be read, so nothing was restored.",
);

/** The device's own file is at fault here, not the backup. */
export const deviceUnreadableError = () => new Error(translateNvk(DEVICE_UNREADABLE));

/** The book folder an entry is in, none for a file at the root. */
const folderOf = (name: string) => (name.includes('/') ? name.slice(0, name.indexOf('/')) : '');

/**
 * Whether reading an entry failed on its bytes: their checksum, their size or
 * their format. Anything else, such as a drive that is gone or too little
 * memory, says nothing about the backup.
 */
const isDamage = async (error: unknown): Promise<boolean> => {
  const zip = await import('@zip.js/zip.js');
  const message = String((error as Error | undefined)?.message);
  return (
    [
      zip.ERR_INVALID_SIGNATURE,
      zip.ERR_INVALID_UNCOMPRESSED_SIZE,
      zip.ERR_LOCAL_FILE_HEADER_NOT_FOUND,
      zip.ERR_UNSUPPORTED_COMPRESSION,
      zip.ERR_UNSUPPORTED_ENCRYPTION,
      zip.ERR_ENCRYPTED,
    ].includes(message) ||
    // The decompressor's code for the data; 4 is its own memory.
    /^(process|end|finalization) error: ?-(?!4$)\d+$/.test(message) ||
    // An entry placed past the end of the archive, in the words of each engine.
    /out(side| of)( the)? bounds/i.test(message)
  );
};

export class RestoreProblems {
  private damaged = new Set<string>();
  private unread = new Set<string>();
  private oversize = new Set<string>();

  /**
   * A name the archive holds twice is refused with every entry that has it: the
   * two readers would not agree on which one counts. The native one looks a name
   * up by its bytes, which the page may read as two different names.
   */
  refuseRepeated(entries: { filename: string; rawFilename?: Uint8Array }[]): void {
    const names = new Set<string>();
    const ofBytes = new Map<string, string>();
    for (const { filename, rawFilename } of entries) {
      if (names.has(filename)) this.damaged.add(filename);
      names.add(filename);
      if (!rawFilename) continue;
      const bytes = String(rawFilename);
      const first = ofBytes.get(bytes);
      if (first === undefined) ofBytes.set(bytes, filename);
      else this.damaged.add(first).add(filename);
    }
  }

  /** The entries the restore may read: no refused name, and within their size limit. */
  usable<T extends { filename: string; uncompressedSize: number }>(entries: T[]): T[] {
    for (const { filename, uncompressedSize } of entries) {
      if (isOverLimit(filename, uncompressedSize)) this.oversize.add(filename);
    }
    return entries.filter(({ filename }) => !this.has(filename));
  }

  /** The names of the entries that the native extractor found damaged and did not write. */
  noteDamaged(names: unknown): void {
    if (Array.isArray(names)) for (const name of names) this.damaged.add(String(name));
  }

  /** Why nothing of a backup can be restored. */
  unusableError(): Error {
    return this.damaged.size ? damagedError() : tooLargeError();
  }

  /**
   * The bytes of an entry. When it can't be read it is noted, and the error says
   * whether the backup is damaged or could not be read.
   */
  async readOrThrow(entry: FileEntry): Promise<Uint8Array> {
    const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
    try {
      // The reader is opened to check each entry against its checksum.
      return await entry.getData!(new Uint8ArrayWriter());
    } catch (error) {
      const damage = await isDamage(error);
      const what = damage ? 'Damaged in' : 'Could not be read from';
      console.warn(`${what} the backup: ${entry.filename}`, error);
      (damage ? this.damaged : this.unread).add(entry.filename);
      throw damage ? damagedError() : unreadError();
    }
  }

  /** `readOrThrow`, or undefined for an entry that is damaged or can't be read. */
  read(entry: FileEntry): Promise<Uint8Array | undefined> {
    return this.readOrThrow(entry).catch(() => undefined);
  }

  /** Whether the backup's file of this name is not restored. */
  has(name: string): boolean {
    return this.damaged.has(name) || this.unread.has(name) || this.oversize.has(name);
  }

  /**
   * Takes back what the restore planned for a book whose own file it could not
   * write and the device does not have: no row for a new book, the device's row
   * for a known one. `before` holds each listed book's row as it was, null for a
   * new one. Returns the books to count less: a known one only when its own file
   * was not restored. Nothing on disk is removed: a folder without a row shows
   * nowhere, and may hold what the device had.
   */
  async settleBooks(
    appService: AppService,
    library: Book[],
    before: ReadonlyMap<string, Book | null>,
  ) {
    let notAdded = 0;
    let notUpdated = 0;
    const takenBack = new Set<string>();
    const failed = [...this.damaged, ...this.unread, ...this.oversize];
    for (const hash of new Set(failed.map(folderOf).filter(Boolean))) {
      const row = before.get(hash);
      const at = library.findIndex((book) => book.hash === hash);
      // A folder the list leaves out has no row to take back.
      if (row === undefined || at < 0) continue;
      const own = [row, library[at]!]
        .filter((book) => !!book)
        .map((book) => getLocalBookFilename(book))
        .find((name) => this.has(name));
      if (!own) continue;
      if (row) notUpdated++;
      if (await appService.exists(own, 'Books')) continue;
      if (row) library[at] = row;
      else {
        library.splice(at, 1);
        notAdded++;
      }
      takenBack.add(hash);
    }
    return { notAdded, notUpdated, takenBack };
  }

  /** Undefined when every file was taken. */
  summary(): RestoreProblemSummary | undefined {
    if (!this.damaged.size && !this.unread.size && !this.oversize.size) return undefined;
    const books = (names: Set<string>) => new Set([...names].map(folderOf).filter(Boolean)).size;
    const files = (names: Set<string>) => [...names].filter((name) => !folderOf(name));
    return {
      damagedBooks: books(this.damaged),
      damagedFiles: files(this.damaged),
      unreadBooks: books(this.unread),
      unreadFiles: files(this.unread),
      oversizeBooks: books(this.oversize),
      oversizeFiles: files(this.oversize),
    };
  }
}
