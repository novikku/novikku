/**
 * What the library part of a restore accepts (P0-16): names that stay inside
 * the Books folder, rows of the types the app writes without addresses of
 * someone else's choosing, and book configs that bring no code, styles or
 * settings that send text out.
 */
import type { FileEntry } from '@zip.js/zip.js';
import { EXTS } from '@/libs/document';
import { makeBookOrbitAudioFilePath } from '@/services/bookorbit/audiobookId';
import type { AppService } from '@/types/system';
import type { Book, BookConfig } from '@/types/book';
import { makeAbsFilePath } from '@/utils/audiobook';
import { STRICT_BOOK_HASHES } from './bookHash';
import { damagedError, RestoreProblems } from './restoreProblems';
import { cleanRow } from './restoreRows';
import { checkViewSettings, isPlainColour, isPlainName } from './restoreCss';
import {
  isObject,
  keepOwn,
  keepPlainRules,
  type LeftOut,
  type Loose,
  putBack,
} from './restoreValues';
import type { RunControl } from './runControl';
import { dropWrongViewTypes } from './settingsTypes';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;

/** One folder or file name, as every platform will write it. */
export const isPlainSegment = (name: unknown): name is string =>
  typeof name === 'string' &&
  !!name &&
  !CONTROL_OR_BACKSLASH.test(name) &&
  !name.includes('/') &&
  // Also refuses `.` and `..`: Windows drops a trailing dot or space.
  !/[. ]$/.test(name);

/** A book's folder is its hash, an MD5 in lower case. */
export const isBookHash = (hash: unknown): hash is string =>
  STRICT_BOOK_HASHES
    ? typeof hash === 'string' && /^[0-9a-f]{32}$/.test(hash)
    : isPlainSegment(hash) && !hash.includes(':');

export const isBookConfigName = (name: string) => name.endsWith('/config.json');

/** Whether a file system could take this name for `config.json`. */
const readsAsConfig = (name: string) =>
  name
    .normalize('NFKC')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .toLowerCase()
    .split(':')[0]!
    .replace(/[. ]+$/, '') === 'config.json';

/** A zip entry the restore may write: a plain relative path. */
export function isSafeEntryName(name: string): boolean {
  const segments = name.split('/');
  if (!segments.every(isPlainSegment) || /^[a-z]:/i.test(name)) return false;
  if (segments.length === 1) return true;
  const file = segments.at(-1)!;
  return isBookHash(segments[0]) && (file === 'config.json' || !readsAsConfig(file));
}

/**
 * The rows of a restored library list, each with fields of the types the app
 * writes. A remote cover, book or file address is only ever the device's own,
 * and so is where a book the device has comes from.
 */
export function cleanBackupBooks(books: Book[], current: Book[], leftOut: Set<LeftOut>): Book[] {
  if (!Array.isArray(books)) return books;
  const known = new Map(current.map((book) => [book.hash, book as unknown as Loose]));
  return books.flatMap((book) => {
    if (!isObject(book) || !isBookHash(book['hash'])) return [];
    const row = cleanRow(book as unknown as Loose, known.get(book['hash']), leftOut);
    return row ? [row as unknown as Book] : [];
  });
}

/** A book's own stylesheets, restored only when the user ticks their row. */
const BOOK_STYLES = ['userStylesheet', 'userUIStylesheet'] as const;
const STYLE_CLOCK = 'userStylesheetsUpdatedAt';

/** Per-book settings a restore takes from the device or not at all, unless ticked. */
const DEVICE_ONLY_VIEW: [key: string, kind: LeftOut][] = [
  ['allowScript', 'scripts'],
  ['userStylesheet', 'bookStyles'],
  ['userUIStylesheet', 'bookStyles'],
  ['userStylesheetsUpdatedAt', 'bookStyles'],
  ['translationEnabled', 'translation'],
  ['translationProvider', 'sending'],
  ['annotationQuickAction', 'sending'],
];

const cleanViewSettings = (
  restored: unknown,
  own: unknown,
  leftOut: Set<LeftOut>,
  takeStyles: boolean,
): Loose | undefined => {
  if (!isObject(restored)) return undefined;
  const device = isObject(own) ? own : {};
  const view = dropWrongViewTypes(structuredClone(restored), device);
  // What the user ticked: the stylesheets the backup has, as they are written.
  const taken: readonly string[] = takeStyles ? BOOK_STYLES.filter((key) => view[key]) : [];
  for (const [key, kind] of DEVICE_ONLY_VIEW) {
    if (taken.includes(key)) continue;
    // The clock of a stylesheet is no loss of its own.
    keepOwn(view, device, key, kind, key === STYLE_CLOCK ? new Set() : leftOut);
  }
  // A changed stylesheet is stamped as applied now. The backup's clock is never
  // taken: it decides which device's stylesheet wins a sync.
  if (taken.some((key) => view[key] !== device[key])) view[STYLE_CLOCK] = Date.now();
  if (view['proofreadRules'] !== undefined) {
    view['proofreadRules'] = keepPlainRules(
      view['proofreadRules'],
      device['proofreadRules'],
      leftOut,
    );
  }
  // A value that fails the check goes, so that the book follows the device.
  for (const [key, value] of Object.entries(view)) {
    const checked = checkViewSettings({ [key]: value }, device) as Loose;
    if (!same(checked[key], value)) putBack(view, device, key);
  }
  const notes = view['noteExportConfig'];
  if (isObject(notes)) {
    const ownNotes = isObject(device['noteExportConfig']) ? device['noteExportConfig'] : {};
    keepOwn(notes, ownNotes, 'useCustomTemplate', 'templates', leftOut);
    keepOwn(notes, ownNotes, 'customTemplate', 'templates', leftOut);
    keepOwn(notes, ownNotes, 'includeCoverImage', 'sending', leftOut);
  } else {
    putBack(view, device, 'noteExportConfig');
  }
  return view;
};

/** A note's colour and style are written into a style sheet. */
const cleanNotes = (notes: unknown) => {
  if (!Array.isArray(notes)) return undefined;
  return notes.filter(isObject).map((note) => {
    const clean = { ...note };
    if (clean['color'] !== undefined && !isPlainColour(clean['color'])) delete clean['color'];
    if (clean['style'] !== undefined && !isPlainName(clean['style'])) delete clean['style'];
    return clean;
  });
};

const isId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]+$/.test(id);

/** The one path a pairing that streams gives its files, built as the app does. */
const streamedPath = (source: Loose) => {
  const { kind, serverId, itemId, bookId } = source;
  if (kind === 'audiobookshelf' && isId(serverId) && isId(itemId)) {
    return makeAbsFilePath(serverId, itemId);
  }
  if (kind === 'bookorbit' && Number.isInteger(bookId) && (bookId as number) >= 0) {
    return makeBookOrbitAudioFilePath(bookId as number);
  }
  return undefined;
};

/**
 * Whether a paired audiobook only names files of this book, which unpairing
 * deletes, or streams from paths on its server.
 */
const isOwnAudiobook = (audiobook: unknown, hash: string) => {
  if (!isObject(audiobook) || !Array.isArray(audiobook['files'])) return false;
  const paths = audiobook['files'].map((file) => (isObject(file) ? file['path'] : undefined));
  const source = audiobook['source'];
  if (source === undefined) {
    return paths.every(
      (path) => typeof path === 'string' && path.startsWith(`${hash}/`) && isSafeEntryName(path),
    );
  }
  if (!isObject(source) || !Array.isArray(source['tracks'])) return false;
  const expected = streamedPath(source);
  return (
    !!expected &&
    paths.every((path) => path === expected) &&
    source['tracks'].every((track) => {
      const url = isObject(track) ? track['contentUrl'] : undefined;
      return typeof url === 'string' && /^\/(?![/\\])/.test(url) && !CONTROL_OR_BACKSLASH.test(url);
    })
  );
};

/** A restored book config, fit to be merged with or written beside `own`. */
export function cleanBookConfig(
  restored: unknown,
  own: Partial<BookConfig>,
  hash: string,
  leftOut: Set<LeftOut> = new Set(),
  takeStyles = false,
): Partial<BookConfig> {
  if (!isObject(restored)) return {};
  const config: Loose = { ...restored };
  const set = (key: string, value: unknown) => {
    if (config[key] === undefined) return;
    if (value === undefined) delete config[key];
    else config[key] = value;
  };
  set(
    'viewSettings',
    cleanViewSettings(config['viewSettings'], own.viewSettings, leftOut, takeStyles),
  );
  set('booknotes', cleanNotes(config['booknotes']));
  if (config['audiobook'] !== undefined && !same(config['audiobook'], own.audiobook)) {
    if (!isOwnAudiobook(config['audiobook'], hash)) set('audiobook', own.audiobook);
  }
  return config as Partial<BookConfig>;
}

const parse = (data: Uint8Array | string): unknown => {
  try {
    return JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
  } catch {
    return undefined;
  }
};

/** Far deeper than any config the app writes. */
const MAX_DEPTH = 100;

const isTooDeep = (value: unknown, left = MAX_DEPTH): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (!left || Object.values(value).some((item) => isTooDeep(item, left - 1)));

/**
 * Runs `clean` over a parsed config. One that is nested too deeply, or that the
 * cleaning fails on, makes the backup a damaged one.
 */
const cleaned = <T>(config: unknown, clean: () => T): T => {
  try {
    if (!isTooDeep(config)) return clean();
  } catch (error) {
    console.warn('Could not clean a config of the backup:', error);
  }
  throw damagedError();
};

/**
 * A backup's config as it is written over `before`, the device's: checked, or
 * `before` itself when it can't be read.
 */
async function restoredContent(
  entry: FileEntry,
  before: string | null,
  hash: string,
  leftOut: Set<LeftOut>,
  problems: RestoreProblems,
  takeStyles: boolean,
): Promise<string | ArrayBuffer | null> {
  const data = await problems.read(entry);
  const restored = data && parse(data);
  if (restored === undefined) return before;
  const own = (before && parse(before)) || {};
  return cleaned(restored, () => {
    const before = own as Partial<BookConfig>;
    const clean = cleanBookConfig(restored, before, hash, leftOut, takeStyles);
    return same(clean, restored) ? (data!.slice().buffer as ArrayBuffer) : JSON.stringify(clean);
  });
}

/**
 * A known book's config, read again and merged with `own` as it is written, so
 * that no backup's config is held until then.
 */
export async function mergedContent(
  entry: FileEntry,
  own: Partial<BookConfig>,
  merge: (current: Partial<BookConfig>, backup: Partial<BookConfig>) => Partial<BookConfig>,
  leftOut: Set<LeftOut>,
  problems: RestoreProblems,
  takeStyles = false,
): Promise<string | undefined> {
  const data = await problems.read(entry);
  if (!data) return undefined;
  const hash = entry.filename.slice(0, entry.filename.indexOf('/'));
  const restored = parse(data);
  if (restored === undefined) throw damagedError();
  return cleaned(restored, () => {
    const clean = cleanBookConfig(restored, own, hash, leftOut, takeStyles);
    const merged = merge(own, clean);
    return JSON.stringify(takeStyles ? withTickedStyles(merged, clean, own) : merged);
  });
}

/**
 * The merge starts from the config read further, which may be the device's: a
 * ticked stylesheet that changes the book's goes on top either way.
 */
function withTickedStyles(
  merged: Partial<BookConfig>,
  clean: Partial<BookConfig>,
  own: Partial<BookConfig>,
): Partial<BookConfig> {
  const restored: Loose = { ...clean.viewSettings };
  const device: Loose = { ...own.viewSettings };
  const changed = BOOK_STYLES.filter((key) => restored[key] && restored[key] !== device[key]);
  if (!changed.length) return merged;
  const styles = Object.fromEntries([...changed, STYLE_CLOCK].map((key) => [key, restored[key]]));
  return { ...merged, viewSettings: { ...merged.viewSettings, ...styles } };
}

/** The hashes of the books whose config a restore of these entries would write. */
const restoredHashes = (entries: FileEntry[], listed: Book[], current: Book[]) => {
  const hashes = new Set(listed.map((book) => book.hash));
  const onDevice = new Set(current.filter((book) => !book.deletedAt).map((book) => book.hash));
  const bookExts = new Set<string>(Object.values(EXTS));
  // A folder the list leaves out is restored with its book file, unless the
  // device has that book.
  for (const { filename } of entries) {
    const [hash, file, ...deeper] = filename.split('/');
    if (!file || deeper.length || onDevice.has(hash!)) continue;
    if (bookExts.has(file.split('.').pop()!.toLowerCase())) hashes.add(hash!);
  }
  return hashes;
};

/**
 * How many of the books a restore would write bring a stylesheet of their own
 * that the device does not have for them, and whether any restyles the app.
 * Only reads. A file it can't read counts as none: the restore reports it.
 */
export async function findBookStyles(
  appService: AppService,
  entries: FileEntry[],
  libraryEntry: FileEntry,
  run?: RunControl,
): Promise<{ count: number; app: boolean }> {
  // Its own record: the restore notes what it can't read when it gets there.
  const problems = new RestoreProblems();
  const found = { count: 0, app: false };
  const configs = new Map(
    entries.filter(({ filename }) => isBookConfigName(filename)).map((e) => [e.filename, e]),
  );
  if (!configs.size) return found;
  const data = await problems.read(libraryEntry);
  const listed = data && parse(data);
  if (!Array.isArray(listed)) return found;
  const current = await appService.loadLibraryBooks();
  const books = cleanBackupBooks(listed as Book[], current, new Set());
  const global: Loose = { ...(await appService.loadSettings()).globalViewSettings };

  for (const hash of restoredHashes(entries, books, current)) {
    run?.check();
    const path = `${hash}/config.json`;
    const entry = configs.get(path);
    if (!entry) continue;
    const bytes = await problems.read(entry);
    const config = bytes && parse(bytes);
    if (!isObject(config) || isTooDeep(config) || !isObject(config['viewSettings'])) continue;
    const before = (await appService.exists(path, 'Books'))
      ? parse((await appService.readFile(path, 'Books', 'text')) as string)
      : undefined;
    const own: Loose =
      isObject(before) && isObject(before['viewSettings']) ? before['viewSettings'] : {};
    // Within the types and the text cap, as it would be restored.
    const view = dropWrongViewTypes(config['viewSettings'], own);
    const differs = BOOK_STYLES.filter(
      (key) => view[key] && view[key] !== (own[key] ?? global[key]),
    );
    if (differs.length) found.count++;
    if (differs.includes('userUIStylesheet')) found.app = true;
  }
  // A run cancelled meanwhile does not go on to ask.
  run?.check();
  return found;
}

/**
 * The entries of each folder. Grouped once: looking through every entry for
 * each book takes minutes for a large library, with the window frozen.
 */
export function groupByFolder(entries: FileEntry[]): (folder: string) => FileEntry[] {
  const folders = new Map<string, FileEntry[]>();
  for (const entry of entries) {
    const name = entry.filename;
    const at = name.indexOf('/');
    if (at < 0) continue;
    const folder = name.slice(0, at);
    const group = folders.get(folder);
    if (group) group.push(entry);
    else folders.set(folder, [entry]);
  }
  return (folder) => folders.get(folder) ?? [];
}

/**
 * Takes every book's config out of the entries to be extracted, and returns
 * what writes it once all the other files are in place: the checked config of
 * the backup, else the one the device had, else none. The config on disk is
 * always one the page wrote.
 */
export async function prepareBookConfigs(
  appService: AppService,
  entries: FileEntry[],
  /** Configs the merge writes itself. */
  merged: { filename: string }[],
  leftOut: Set<LeftOut>,
  problems: RestoreProblems,
  /** Called as each config is checked. */
  onCheck?: (name: string) => void,
  /** The user ticked the styles saved with books. */
  takeStyles = false,
): Promise<(complete?: boolean) => Promise<void>> {
  const configs = new Map<string, FileEntry>();
  const hashes = new Set<string>();
  const keep = entries.filter((entry) => {
    const [hash, ...rest] = entry.filename.split('/');
    if (!rest.length) return true;
    hashes.add(hash!);
    if (rest.join('/') !== 'config.json') return true;
    configs.set(hash!, entry);
    return false;
  });
  // One at a time: a large library holds more entries than a call takes arguments.
  entries.length = 0;
  for (const entry of keep) entries.push(entry);

  type Write = { path: string; content: () => Promise<string | ArrayBuffer | null> };
  const writes: Write[] = [];
  const unmerged: Write[] = [];
  const written = new Set(merged.map((config) => config.filename));
  for (const hash of hashes) {
    const path = `${hash}/config.json`;
    const before = (await appService.exists(path, 'Books'))
      ? ((await appService.readFile(path, 'Books', 'text')) as string)
      : null;
    if (written.has(path)) {
      unmerged.push({ path, content: async () => before });
      continue;
    }
    let content = async (): Promise<string | ArrayBuffer | null> => before;
    const entry = configs.get(hash);
    if (entry) {
      onCheck?.(entry.filename);
      // Cleaned now by what will write it, so that nothing can fail once the
      // restore writes, and again as it is written: one config is held at a time.
      content = () => restoredContent(entry, before, hash, leftOut, problems, takeStyles);
      await content();
    }
    writes.push({ path, content });
  }

  /** `complete` is false when the writers stopped part way. */
  return async (complete = true) => {
    // A config the merge would have written is put back when it never does.
    for (const write of complete ? writes : [...writes, ...unmerged]) {
      const { path } = write;
      const content = await write.content();
      if (content !== null) await appService.writeFile(path, 'Books', content);
      else if (await appService.exists(path, 'Books')) await appService.deleteFile(path, 'Books');
    }
  };
}
