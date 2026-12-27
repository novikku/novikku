/** The fields of a restored library row (P0-16). */
import { isStrangePrivateFeed } from './restoreFeeds';
import { cutRowTexts } from './restoreText';
import { capDates, isObject, type LeftOut, type Loose, putBack } from './restoreValues';

type Check = (value: unknown) => boolean;

const text: Check = (value) => typeof value === 'string';
const num: Check = (value) => typeof value === 'number' && Number.isFinite(value);
const list =
  (item: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(item);
const either =
  (...checks: Check[]): Check =>
  (value) =>
    checks.some((check) => check(value));
const oneOf =
  (...values: string[]): Check =>
  (value) =>
    values.includes(value as string);

/** Text, or text per language. */
const localized: Check = (value) =>
  text(value) || (isObject(value) && Object.values(value).every(text));
const contributor: Check = (value) => text(value) || (isObject(value) && localized(value['name']));
const contributors = either(contributor, list(contributor));
const collection: Check = (value) => isObject(value) && text(value['name']);

/** The whole tag as `Intl` writes it, or undefined when it can't read it. */
const canonicalTag = (value: unknown): string | undefined => {
  if (value === '') return '';
  if (typeof value !== 'string') return undefined;
  try {
    return Intl.getCanonicalLocales(value.replaceAll('_', '-'))[0];
  } catch {
    return undefined;
  }
};

/** Puts the tag, or the tags, of `from[key]` in canonical form, or drops them. */
const canonicalLanguage = (from: Loose, key: string) => {
  const value = from[key];
  if (value === undefined || value === null) return;
  const tags = Array.isArray(value)
    ? value.map(canonicalTag).filter((tag) => tag !== undefined)
    : canonicalTag(value);
  if (tags === undefined) delete from[key];
  else from[key] = tags;
};

const FORMATS = [
  'EPUB',
  'PDF',
  'MOBI',
  'AZW',
  'AZW3',
  'CBZ',
  'FB2',
  'FBZ',
  'TXT',
  'MD',
  'TEXTBUNDLE',
  'HTML',
  'ABS',
  'OPDSAUDIO',
  'BOOKORBIT',
  'M4B',
];

const ROW_DATES = [
  'createdAt',
  'updatedAt',
  'deletedAt',
  'fileSyncDeletionRequestedAt',
  'uploadedAt',
  'downloadedAt',
  'coverDownloadedAt',
  'coverUpdatedAt',
  'syncedAt',
  'lastUpdated',
  'groupUpdatedAt',
  'readingStatusUpdatedAt',
  'metadataUpdatedAt',
  'absDownloadedAt',
];

const ROW: Record<string, Check> = {
  url: text,
  filePath: text,
  altFilePaths: list(text),
  metaHash: text,
  originalFilename: text,
  sourceTitle: text,
  author: text,
  group: text,
  groupId: text,
  groupName: text,
  tags: list(text),
  coverHash: text,
  readingStatus: oneOf('unread', 'reading', 'finished', 'abandoned'),
  absMediaType: oneOf('podcast', 'ebook'),
  hasNarration: (value) => typeof value === 'boolean',
  progress: (value) => Array.isArray(value) && value.length === 2 && value.every(num),
  metadata: isObject,
  ...Object.fromEntries(
    [...ROW_DATES, 'pageCount', 'duration', 'episodeCount'].map((key) => [key, num]),
  ),
};

const METADATA: Record<string, Check> = {
  title: localized,
  author: contributors,
  editor: contributors,
  translator: contributors,
  publisher: localized,
  description: localized,
  subject: contributors,
  altIdentifier: either(text, list(text), isObject),
  belongsTo: (value) =>
    isObject(value) &&
    Object.values(value).every((item) => either(collection, list(collection))(item)),
  seriesIndex: either(num, text),
  seriesTotal: either(num, text),
  calibreColumns: list(
    (column) => isObject(column) && text(column['label']) && text(column['name']),
  ),
  absEpisodeCount: num,
  absDuration: num,
  ...Object.fromEntries(
    [
      'published',
      'identifier',
      'isbn',
      'subtitle',
      'series',
      'feedUrl',
      'coverImageUrl',
      'sourceEncoding',
      'stableHash',
      'kosyncFilename',
      'bookOrbitSource',
      'bookOrbitFileHash',
      'absSource',
      'absFileHash',
      'absMediaType',
    ].map((key) => [key, text]),
  ),
};

/** Drops each known field of the wrong type; `null` stands for none. */
const dropWrong = (from: Loose, checks: Record<string, Check>) => {
  for (const [key, check] of Object.entries(checks)) {
    const value = from[key];
    if (value !== undefined && value !== null && !check(value)) delete from[key];
  }
};

const NETWORK_PATH = /^[\s\u0000-\u0020]*[/\\]{2}/;

/** Read as a request would, which drops tabs, newlines and outer spaces. */
const isRemote = (address: unknown) => {
  if (typeof address !== 'string') return false;
  if (NETWORK_PATH.test(address)) return true;
  try {
    return /^https?:$/.test(new URL(address).protocol);
  } catch {
    return false;
  }
};

/**
 * The row as it may be restored over `own`, or null without a title or a format.
 * A restore never deletes: a row that is marked deleted leaves the device as it is.
 */
export function cleanRow(book: Loose, own: Loose | undefined, leftOut: Set<LeftOut>): Loose | null {
  if (num(book['deletedAt']) && book['deletedAt']) return own ? { ...own } : null;
  if (isStrangePrivateFeed(book, own, leftOut)) return null;
  const row: Loose = { ...book };
  if (!text(row['title']) || !FORMATS.includes(row['format'] as string)) return null;
  dropWrong(row, ROW);
  capDates(row, ROW_DATES);
  // A sync acts on it: only the device asks for a removal.
  putBack(row, own, 'fileSyncDeletionRequestedAt');
  canonicalLanguage(row, 'primaryLanguage');
  // The app reads these without looking, so a dropped one gets a blank.
  if (book['author'] !== undefined) row['author'] ??= '';
  if (book['createdAt'] !== undefined) row['createdAt'] ??= 0;
  if (book['updatedAt'] !== undefined) row['updatedAt'] ??= 0;
  delete row['coverImageUrl'];

  const notePath = (path: unknown) => {
    if (typeof path === 'string' && NETWORK_PATH.test(path)) leftOut.add('networkPaths');
  };
  for (const key of ['url', 'filePath']) {
    const moved = key === 'url' && own && row[key] !== undefined && row[key] !== own[key];
    if (moved || (isRemote(row[key]) && row[key] !== own?.[key])) {
      notePath(row[key]);
      putBack(row, own, key);
    }
  }
  if (Array.isArray(row['altFilePaths'])) {
    row['altFilePaths'] = row['altFilePaths'].filter((path) => {
      notePath(path);
      return !isRemote(path);
    });
  }

  if (isObject(row['metadata'])) {
    const metadata = { ...row['metadata'] };
    const mine = own && isObject(own['metadata']) ? own['metadata'] : undefined;
    dropWrong(metadata, METADATA);
    canonicalLanguage(metadata, 'language');
    // Refresh Metadata merges these back over the fields above.
    for (const key of ['opds', 'original']) {
      if (!isObject(metadata[key])) continue;
      const nested = { ...metadata[key] };
      canonicalLanguage(nested, 'language');
      metadata[key] = nested;
    }
    delete metadata['coverImageBlobUrl'];
    delete metadata['coverImageFile'];
    const cover = metadata['coverImageUrl'];
    // `_blank` is the app's own "no cover".
    if (cover && cover !== '_blank' && !/^data:image\//i.test(String(cover))) {
      if (cover !== mine?.['coverImageUrl']) putBack(metadata, mine, 'coverImageUrl');
    }
    if (own && metadata['feedUrl'] !== mine?.['feedUrl']) putBack(metadata, mine, 'feedUrl');
    row['metadata'] = metadata;
  }
  return cutRowTexts(row);
}
