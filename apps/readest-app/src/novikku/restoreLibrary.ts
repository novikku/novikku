/**
 * What the library part of a restore accepts (P0-16): names that stay inside
 * the Books folder, rows without addresses of someone else's choosing, and book
 * configs that bring no code, styles or settings that send text out.
 */
import type { FileEntry } from '@zip.js/zip.js';
import { checkViewSettings, isPlainColour, isPlainName } from './restoreCss';
import { dropWrongViewTypes } from './settingsTypes';
import type { Book, BookConfig } from '@/types/book';

type Loose = Record<string, unknown>;

const isObject = (value: unknown): value is Loose =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;

/** One folder or file name, as every platform will write it. */
const isPlainSegment = (name: string) =>
  !!name &&
  !CONTROL_OR_BACKSLASH.test(name) &&
  !name.includes('/') &&
  // Also refuses `.` and `..`: Windows drops a trailing dot or space.
  !/[. ]$/.test(name);

/** A book's folder is its hash. */
const isPlainHash = (hash: unknown): hash is string =>
  typeof hash === 'string' && isPlainSegment(hash) && !hash.includes(':');

export const isBookConfigName = (name: string) => name.endsWith('/config.json');

/** A zip entry the restore may write: a plain relative path. */
export function isSafeEntryName(name: string): boolean {
  const segments = name.split('/');
  if (!segments.every(isPlainSegment) || /^[a-z]:/i.test(name)) return false;
  // A file system that ignores case would read another spelling as the config.
  const file = segments.at(-1)!;
  return file === 'config.json' || file.normalize('NFKC').toLowerCase() !== 'config.json';
}

/** Read as a request would, which drops tabs, newlines and outer spaces. */
const isRemote = (address: unknown) => {
  if (typeof address !== 'string') return false;
  if (/^[\s\u0000-\u0020]*[/\\]{2}/.test(address)) return true;
  try {
    return /^https?:$/.test(new URL(address).protocol);
  } catch {
    return false;
  }
};

/** Puts `own[key]` back over a restored address the device didn't choose. */
const keepOwnAddress = (row: Loose, own: Loose | undefined, key: string) => {
  if (own?.[key] === undefined) delete row[key];
  else row[key] = own[key];
};

/**
 * The rows of a restored library list. A remote cover, book or file address is
 * only ever the device's own, and so is where a book the device has comes from.
 */
export function cleanBackupBooks(books: Book[], current: Book[]): Book[] {
  if (!Array.isArray(books)) return books;
  const known = new Map(current.map((book) => [book.hash, book as unknown as Loose]));
  return books.flatMap((book) => {
    if (!isObject(book) || !isPlainHash(book['hash'])) return [];
    const row: Loose = { ...(book as unknown as Loose) };
    const own = known.get(row['hash'] as string);
    delete row['coverImageUrl'];
    for (const key of ['url', 'filePath']) {
      const moved = own && row[key] !== undefined && row[key] !== own[key];
      if (isRemote(row[key]) ? row[key] !== own?.[key] : key === 'url' && moved) {
        keepOwnAddress(row, own, key);
      }
    }
    if (Array.isArray(row['altFilePaths'])) {
      row['altFilePaths'] = row['altFilePaths'].filter((path) => !isRemote(path));
    }
    if (isObject(row['metadata'])) {
      const metadata = { ...row['metadata'] };
      const ownMetadata = own && isObject(own['metadata']) ? own['metadata'] : undefined;
      const cover = metadata['coverImageUrl'];
      if (
        cover &&
        !/^data:image\//i.test(String(cover)) &&
        cover !== ownMetadata?.['coverImageUrl']
      ) {
        keepOwnAddress(metadata, ownMetadata, 'coverImageUrl');
      }
      if (own && metadata['feedUrl'] !== ownMetadata?.['feedUrl']) {
        keepOwnAddress(metadata, ownMetadata, 'feedUrl');
      }
      row['metadata'] = metadata;
    }
    return [row as unknown as Book];
  });
}

/** Per-book settings a restore takes from the device or not at all. */
const DEVICE_ONLY_VIEW = [
  'allowScript',
  'userStylesheet',
  'userUIStylesheet',
  'userStylesheetsUpdatedAt',
  'translationEnabled',
];

/** Puts the device's value back, or removes the restored one. */
const keepOwn = (restored: Loose, own: Loose, key: string) => {
  if (own[key] === undefined) delete restored[key];
  else restored[key] = structuredClone(own[key]);
};

const cleanViewSettings = (restored: unknown, own: unknown): Loose | undefined => {
  if (!isObject(restored)) return undefined;
  const device = isObject(own) ? own : {};
  const view = dropWrongViewTypes(structuredClone(restored), device);
  for (const key of DEVICE_ONLY_VIEW) keepOwn(view, device, key);
  // A value that fails the check goes, so that the book follows the device.
  for (const [key, value] of Object.entries(view)) {
    const checked = checkViewSettings({ [key]: value }, device) as Loose;
    if (!same(checked[key], value)) keepOwn(view, device, key);
  }
  const notes = view['noteExportConfig'];
  if (isObject(notes)) {
    const ownNotes = isObject(device['noteExportConfig']) ? device['noteExportConfig'] : {};
    keepOwn(notes, ownNotes, 'useCustomTemplate');
    keepOwn(notes, ownNotes, 'customTemplate');
  } else {
    keepOwn(view, device, 'noteExportConfig');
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

/**
 * Whether a paired audiobook only names files of this book, which unpairing
 * deletes, and paths on its server.
 */
const isOwnAudiobook = (audiobook: unknown, hash: string) => {
  if (!isObject(audiobook) || !Array.isArray(audiobook['files'])) return false;
  const inBook = audiobook['files'].every((file) => {
    const path = isObject(file) ? file['path'] : undefined;
    return typeof path === 'string' && path.startsWith(`${hash}/`) && isSafeEntryName(path);
  });
  const source = audiobook['source'];
  if (source === undefined) return inBook;
  const tracks = isObject(source) ? source['tracks'] : undefined;
  return (
    inBook &&
    Array.isArray(tracks) &&
    tracks.every((track) => {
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
): Partial<BookConfig> {
  if (!isObject(restored)) return {};
  const config: Loose = { ...restored };
  const set = (key: string, value: unknown) => {
    if (config[key] === undefined) return;
    if (value === undefined) delete config[key];
    else config[key] = value;
  };
  set('viewSettings', cleanViewSettings(config['viewSettings'], own.viewSettings));
  set('booknotes', cleanNotes(config['booknotes']));
  if (config['audiobook'] !== undefined && !same(config['audiobook'], own.audiobook)) {
    if (!isOwnAudiobook(config['audiobook'], hash)) set('audiobook', own.audiobook);
  }
  return config as Partial<BookConfig>;
}

/**
 * Takes the configs that need changing out of the entries to be extracted, and
 * returns what to write instead. An ordinary config stays, byte for byte.
 */
export async function takeUncleanConfigs(
  entries: FileEntry[],
): Promise<{ filename: string; json: string }[]> {
  const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
  const keep: FileEntry[] = [];
  const rewritten: { filename: string; json: string }[] = [];
  for (const entry of entries) {
    if (!isBookConfigName(entry.filename)) {
      keep.push(entry);
      continue;
    }
    let parsed: unknown;
    try {
      const data = await entry.getData!(new Uint8ArrayWriter());
      parsed = JSON.parse(new TextDecoder().decode(data));
    } catch {
      continue;
    }
    const hash = entry.filename.slice(0, entry.filename.indexOf('/'));
    const clean = cleanBookConfig(parsed, {}, hash);
    if (same(clean, parsed)) keep.push(entry);
    else rewritten.push({ filename: entry.filename, json: JSON.stringify(clean) });
  }
  entries.splice(0, entries.length, ...keep);
  return rewritten;
}
