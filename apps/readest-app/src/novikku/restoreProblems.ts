/**
 * What a restore could not take from the files of a backup (P0-20a). A file
 * that does not match the archive's checksum is never written, and a book it
 * belongs to does not count as restored.
 */
import type { FileEntry } from '@zip.js/zip.js';
import { EXTS } from '@/libs/document';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';

export interface RestoreProblemSummary {
  /** Books with a damaged file. */
  damagedBooks: number;
  /** Damaged files that belong to no book. */
  damagedFiles: string[];
}

const BOOK_FILE_EXTS = new Set<string>(Object.values(EXTS));

/** The book folder an entry is in, none for a file at the root. */
const folderOf = (name: string) => (name.includes('/') ? name.slice(0, name.indexOf('/')) : '');

const isBookFile = (name: string) => {
  const parts = name.split('/');
  return parts.length === 2 && BOOK_FILE_EXTS.has(parts[1]!.split('.').pop()!.toLowerCase());
};

export class RestoreProblems {
  private damaged = new Set<string>();

  /** The bytes of an entry; it is noted as damaged, and the error thrown, when it can't be read. */
  async readOrThrow(entry: FileEntry): Promise<Uint8Array> {
    const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
    try {
      // The reader is opened to check each entry against its checksum.
      return await entry.getData!(new Uint8ArrayWriter());
    } catch (error) {
      console.warn(`Damaged in the backup: ${entry.filename}`, error);
      this.damaged.add(entry.filename);
      throw error;
    }
  }

  /** `readOrThrow`, or undefined for a damaged entry. */
  read(entry: FileEntry): Promise<Uint8Array | undefined> {
    return this.readOrThrow(entry).catch(() => undefined);
  }

  has(name: string): boolean {
    return this.damaged.has(name);
  }

  /**
   * Takes back what the restore planned for a book whose book file it could not
   * write and the device does not have: no row for a new book, the device's row
   * for a known one, no folder the restore made. `before` holds each listed
   * book's row as it was, null for a new one. Returns the books to count less.
   */
  async settleBooks(
    appService: AppService,
    library: Book[],
    before: ReadonlyMap<string, Book | null>,
    madeFolders: ReadonlySet<string>,
  ) {
    let notAdded = 0;
    let notUpdated = 0;
    const takenBack = new Set<string>();
    const failed = [...this.damaged].filter(folderOf);
    for (const hash of new Set(failed.map(folderOf))) {
      let lost = false;
      for (const name of failed) {
        if (folderOf(name) !== hash || !isBookFile(name)) continue;
        lost ||= !(await appService.exists(name, 'Books'));
      }
      const row = before.get(hash);
      if (row) notUpdated++;
      if (!lost) continue;
      const at = library.findIndex((book) => book.hash === hash);
      if (row) library[at] = row;
      else if (row === null) {
        library.splice(at, 1);
        notAdded++;
      }
      takenBack.add(hash);
      if (madeFolders.has(hash)) await appService.deleteDir(hash, 'Books');
    }
    return { notAdded, notUpdated, takenBack };
  }

  /** Undefined when everything read was whole. */
  summary(): RestoreProblemSummary | undefined {
    if (!this.damaged.size) return undefined;
    const names = [...this.damaged];
    return {
      damagedBooks: new Set(names.map(folderOf).filter(Boolean)).size,
      damagedFiles: names.filter((name) => !folderOf(name)),
    };
  }
}
