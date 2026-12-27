import { mergeBookshelfStates } from '@/services/bookshelves/state';
import type { Configuration, FileEntry, ZipWriter } from '@zip.js/zip.js';
import { AppService, FileItem } from '@/types/system';
import { EXTS } from '@/libs/document';
import { isTauriAppPlatform } from '@/services/environment';
import { Book, BookConfig, BookNote } from '@/types/book';
import { SystemSettings } from '@/types/settings';
import type { PageStatEvent, StatBook } from '@/types/statistics';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import { getBookDirOfPath, getLibraryFilename, getLocalBookFilename } from '@/utils/book';
import { getAbsOfflineDir } from '@/utils/audiobook';
import { stampBookConfigSchema } from '@/utils/serializer';
import { configureZip } from '@/utils/zip';
import { mergeEntries } from '@/services/vocabulary/entry';
import {
  VOCABULARY_FILENAME,
  parseVocabularyFile,
  readVocabularyFile,
  serializeVocabulary,
  writeVocabularyFile,
} from '@/services/vocabulary/persistence';
import { useVocabularyStore } from '@/store/vocabularyStore';
import { hasCustomHeaders } from '@/utils/customHeaders';
import {
  askAboutConnections,
  type ConfirmConnections,
  keepDeviceConnections,
  SAVED_STYLES,
} from '@/novikku/restoreConnections';
import { dropWrongTypes } from '@/novikku/settingsTypes';
import {
  bookStyleRule,
  cleanBackupBooks,
  findBookStyles,
  groupByFolder,
  isSafeEntryName,
  listedHashes,
  mergedContent,
  prepareBookConfigs,
} from '@/novikku/restoreLibrary';
import { RestoreProblems, type RestoreProblemSummary } from '@/novikku/restoreProblems';
import { cleanStatistics, cleanVocabulary } from '@/novikku/restoreHistory';
import { checkArchiveSize, checkedEntry, listEntries } from '@/novikku/restoreLimits';
import type { RunControl } from '@/novikku/runControl';
import type { LeftOut } from '@/novikku/restoreValues';

/** Book file extensions for identifying book files in backup directories. */
const BOOK_EXTS = new Set(Object.values(EXTS));

const isAbsOfflineEntry = (entryName: string): boolean => {
  const dir = getBookDirOfPath(entryName);
  return !!dir && entryName.startsWith(`${getAbsOfflineDir(dir)}/`);
};

/** Root-level zip entry name for the backed-up global settings snapshot. */
export const SETTINGS_BACKUP_FILENAME = 'settings.json';

/** Root-level zip entry name for the reading statistics (#6488). */
export const STATISTICS_BACKUP_FILENAME = 'statistics.json';

/**
 * Options controlling what a backup zip includes.
 */
export interface BackupOptions {
  /**
   * Include account credentials (sync tokens, passwords, API keys) in the
   * settings snapshot. The backup zip is unencrypted, so this is opt-in and
   * defaults to false.
   */
  includeCredentials?: boolean;
  /** Include the library: book files, library.json, statistics, vocabulary. Defaults to true. */
  includeLibrary?: boolean;
  /** Include the global settings snapshot (settings.json). Defaults to true. */
  includeSettings?: boolean;
}

/**
 * SystemSettings dot-paths excluded from backups. Each is either tied to
 * this device (and meaningless to restore elsewhere) or sync/migration
 * bookkeeping that would corrupt state if restored stale. Restore keeps
 * the current device's value for every path here — see issue #4098.
 */
export const BACKUP_SETTINGS_BLACKLIST = [
  // Device filesystem paths — invalid on another device / OS.
  'localBooksDir',
  'customRootDir',
  'externalLibraryFolders',
  'autoImportFolders',
  'autoImportFlattenFolders',
  'autoImportFolderFormats',
  'autoImportFolderMinSizes',
  'savedBookCoverForLockScreenPath',
  'obsidian',
  // What this device has room for.
  'keepOffline',
  // Per-device identity — restoring causes sync identity / HLC collisions.
  'replicaDeviceId',
  'kosync.deviceId',
  'bookorbit.deviceId',
  'deviceAnchor',
  // Sync cursors — stale values make sync skip pulls or re-push everything.
  'lastSyncedAtBooks',
  'lastSyncedAtConfigs',
  'lastSyncedAtNotes',
  'lastSyncedAtReplicas',
  'readwise.lastSyncedAt',
  'hardcover.lastSyncedAt',
  'pagebound.lastSyncedAt',
  'neodb.lastSyncedAt',
  'notion.lastSyncedAt',
  'googleDrive.deviceId',
  'googleDrive.lastSyncedAt',
  'webdav.deviceId',
  'webdav.lastSyncedAt',
  'webdav.providerSelectedAt',
  'googleDrive.providerSelectedAt',
  'onedrive.deviceId',
  'onedrive.lastSyncedAt',
  'onedrive.providerSelectedAt',
  's3.deviceId',
  's3.lastSyncedAt',
  's3.providerSelectedAt',
  'icloud.deviceId',
  'icloud.lastSyncedAt',
  'icloud.providerSelectedAt',
  'dropbox.deviceId',
  'dropbox.lastSyncedAt',
  'dropbox.providerSelectedAt',
  // Sign-ins kept in this device's keychain (or the web tab), never in a
  // backup: restored on, the provider reads as connected and can't sync.
  'googleDrive.enabled',
  'googleDrive.accountLabel',
  'onedrive.enabled',
  'onedrive.accountLabel',
  'dropbox.enabled',
  'dropbox.accountLabel',
  'readestCloud.disabledAt',
  // Transient runtime state — book keys may not exist post-restore; screen
  // brightness is live device state.
  'lastOpenBooks',
  'screenBrightness',
  // Schema versioning — restore keeps the current device's value so its
  // migrations are not skipped.
  'version',
  'migrationVersion',
] as const;

/**
 * Each server's connection (address, custom headers, which can carry access
 * secrets such as CF-Access-Client-Secret) with the credentials sent to it.
 * A backup without credentials leaves out the connection too. On restore, a
 * backup that has the credentials replaces the device's whole group; one
 * without them, which before this list existed still kept the address,
 * leaves it alone. Either way this device's credentials never go to a
 * server from the backup. Whether the account is switched on goes with its
 * credentials: on without them it reads as connected and can't sync.
 */
const BACKUP_SETTINGS_SERVER_CREDENTIALS = [
  {
    connection: ['kosync.enabled', 'kosync.serverUrl', 'kosync.customHeaders'],
    credentials: ['kosync.username', 'kosync.userkey', 'kosync.password'],
  },
  {
    connection: ['bookorbit.enabled', 'bookorbit.serverUrl', 'bookorbit.customHeaders'],
    credentials: [
      'bookorbit.username',
      'bookorbit.userkey',
      'bookorbit.password',
      'bookorbit.apiKey',
    ],
  },
  {
    connection: ['grimmory.enabled', 'grimmory.serverUrl', 'grimmory.customHeaders'],
    credentials: ['grimmory.username', 'grimmory.password'],
  },
  {
    connection: ['readwise.enabled', 'readwise.baseUrl'],
    credentials: ['readwise.accessToken'],
  },
  {
    connection: ['hardcover.enabled'],
    credentials: ['hardcover.accessToken', 'hardcover.oauth'],
  },
  {
    connection: ['pagebound.enabled', 'pagebound.email'],
    credentials: ['pagebound.refreshToken', 'pagebound.apiToken'],
  },
  {
    connection: ['notion.enabled', 'notion.databaseId'],
    credentials: ['notion.accessToken'],
  },
  // S3 access keys are strong, long-lived cloud credentials — strip them from
  // unencrypted backup zips unless the user opts into including credentials.
  {
    connection: ['s3.enabled', 's3.endpoint', 's3.region', 's3.bucket'],
    credentials: ['s3.accessKeyId', 's3.secretAccessKey'],
  },
  // Switched on without its sign-in, WebDAV would take over the library sync
  // from Readest Cloud and sync nothing, so `enabled` goes with them.
  {
    connection: ['webdav.enabled', 'webdav.serverUrl', 'webdav.rootPath'],
    credentials: ['webdav.username', 'webdav.password'],
  },
  {
    connection: ['aiSettings.openrouterBaseUrl'],
    credentials: ['aiSettings.openrouterApiKey'],
  },
  // The app (client) is registered on the server, so it goes with the token.
  {
    connection: ['neodb.enabled', 'neodb.server', 'neodb.username'],
    credentials: ['neodb.accessToken', 'neodb.client'],
  },
] as const;

/**
 * Credential dot-paths stripped from backups unless `includeCredentials`
 * is set. OPDS catalog, Audiobookshelf server, custom translator and custom
 * TTS credentials live inside the `opdsCatalogs` / `absServers` /
 * `customTranslators` / `customTTSServices` arrays and are handled separately in
 * `sanitizeSettingsForBackup`.
 */
export const BACKUP_SETTINGS_CREDENTIAL_FIELDS = [
  ...BACKUP_SETTINGS_SERVER_CREDENTIALS.flatMap((group) => [
    ...group.connection,
    ...group.credentials,
  ]),
  'aiSettings.aiGatewayApiKey',
] as const;

/**
 * Lists whose entries hold the credentials sent to their own address. An entry
 * restored without credentials keeps the ones this device has for the same
 * address, or for the same entry when it has no address (DeepL).
 */
const BACKUP_SETTINGS_LIST_CREDENTIALS = [
  { list: 'opdsCatalogs', address: 'url', credentials: ['username', 'password', 'accessToken'] },
  {
    list: 'absServers',
    address: 'url',
    credentials: ['username', 'password', 'accessToken', 'refreshToken'],
  },
  { list: 'customTranslators', address: 'baseUrl', credentials: ['apiKey'] },
  { list: 'customTTSServices', address: 'baseUrl', credentials: ['apiKey'] },
] as const;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read a dot-path value from a deep object; undefined when the path is absent. */
const getPath = (obj: Record<string, unknown>, path: string): unknown =>
  path.split('.').reduce<unknown>((cur, part) => (isPlainObject(cur) ? cur[part] : undefined), obj);

/** Delete a dot-path key from a deep object; no-op when the path is absent. */
const deletePath = (obj: Record<string, unknown>, path: string): void => {
  const parts = path.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = cur[parts[i]!];
    if (!isPlainObject(next)) return;
    cur = next;
  }
  delete cur[parts[parts.length - 1]!];
};

/**
 * Produce a copy of SystemSettings safe to write into a backup zip:
 * strips device-specific / sync-bookkeeping fields always, and account
 * credentials unless `includeCredentials` is set. Input is not mutated.
 */
export function sanitizeSettingsForBackup(
  settings: SystemSettings,
  options: BackupOptions = {},
): SystemSettings {
  const clone = structuredClone(settings) as SystemSettings & Record<string, unknown>;
  if (clone.bookshelves) {
    clone.bookshelves = structuredClone(mergeBookshelfStates(clone.bookshelves));
    // A portable snapshot must not depend on this device's anonymous journal.
    for (const row of Object.values(clone.bookshelves.rows)) delete row.localOnly;
  }
  for (const path of BACKUP_SETTINGS_BLACKLIST) {
    deletePath(clone, path);
  }
  // NVK -->
  // Nothing restores the app lock, so its hash and salt never leave the device.
  delete clone.pinCodeHash;
  delete clone.pinCodeSalt;
  // NVK <--
  if (!options.includeCredentials) {
    for (const path of BACKUP_SETTINGS_CREDENTIAL_FIELDS) {
      deletePath(clone, path);
    }
    if (Array.isArray(clone.opdsCatalogs)) {
      clone.opdsCatalogs = clone.opdsCatalogs.map((catalog) => {
        const {
          username: _username,
          password: _password,
          accessToken: _accessToken,
          customHeaders: _customHeaders,
          ...rest
        } = catalog;
        return rest;
      });
    }
    if (Array.isArray(clone.absServers)) {
      clone.absServers = clone.absServers.map((server) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const {
          username: _username,
          password: _password,
          accessToken: _accessToken,
          refreshToken: _refreshToken,
          ...rest
        } = server;
        return rest;
      });
    }
    if (Array.isArray(clone.customTranslators)) {
      clone.customTranslators = clone.customTranslators.map((translator) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { apiKey: _apiKey, ...rest } = translator;
        return rest;
      });
    }
    if (Array.isArray(clone.customTTSServices)) {
      clone.customTTSServices = clone.customTTSServices.map((service) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { apiKey: _apiKey, ...rest } = service;
        return rest;
      });
    }
  }
  return clone;
}

/** Recursively merge `source` onto `target`; objects merge, scalars/arrays replace. */
const deepMerge = (
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    const existing = out[key];
    if (isPlainObject(existing) && isPlainObject(value)) {
      out[key] = deepMerge(existing, value);
    } else {
      out[key] = value;
    }
  }
  return out;
};

/**
 * Merge a restored settings snapshot onto the current device settings.
 * The current device keeps its values for blacklisted fields, which a
 * backup made before a field was blacklisted still carries. Neither input
 * is mutated.
 */
export function mergeRestoredSettings(
  current: SystemSettings,
  backup: Partial<SystemSettings>,
): SystemSettings {
  const base = structuredClone(current) as unknown as Record<string, unknown>;
  // NVK -->
  // const source = structuredClone(backup) as unknown as Record<string, unknown>;
  const source = dropWrongTypes(structuredClone(backup), current) as unknown as Record<
    string,
    unknown
  >;
  // NVK <--
  for (const path of BACKUP_SETTINGS_BLACKLIST) deletePath(source, path);
  for (const { connection, credentials } of BACKUP_SETTINGS_SERVER_CREDENTIALS) {
    // Blank ones belong to an account the backup was made without.
    const restored = credentials.some((path) => getPath(source, path));
    for (const path of [...connection, ...credentials]) deletePath(restored ? base : source, path);
  }
  for (const { list, address, credentials } of BACKUP_SETTINGS_LIST_CREDENTIALS) {
    const entries = source[list];
    const own = base[list];
    if (!Array.isArray(entries) || !Array.isArray(own)) continue;
    // An OPDS catalog's custom headers can be its sign-in, or part of it.
    const signIn = [...credentials, 'customHeaders'];
    source[list] = entries.map((entry) => {
      if (credentials.some((key) => entry[key])) return entry;
      const signedIn = own.filter(
        (o) =>
          o[address] === entry[address] &&
          (credentials.some((key) => o[key]) || hasCustomHeaders(o.customHeaders)),
      );
      const match =
        signedIn.find((o) => o.id === entry.id) ?? (entry[address] ? signedIn[0] : undefined);
      if (!match) return entry;
      return { ...entry, ...Object.fromEntries(signIn.map((key) => [key, match[key]])) };
    });
  }
  const merged = deepMerge(base, source) as unknown as SystemSettings;
  if (current.bookshelves || backup.bookshelves)
    // NVK -->
    // merged.bookshelves = mergeBookshelfStates(current.bookshelves, backup.bookshelves);
    merged.bookshelves = mergeBookshelfStates(
      current.bookshelves,
      source['bookshelves'] as SystemSettings['bookshelves'],
    );
  // NVK <--
  return merged;
}

/**
 * Merge two BookConfigs: uses the config with higher reading progress as base,
 * then merges booknotes from both (deduplicating by id, latest updatedAt wins).
 */
export function mergeBookConfigs(
  current: Partial<BookConfig>,
  backup: Partial<BookConfig>,
): Partial<BookConfig> {
  const currentPage = current.progress?.[0] ?? 0;
  const backupPage = backup.progress?.[0] ?? 0;

  // Use the config with higher progress as base
  const base = backupPage > currentPage ? { ...backup } : { ...current };

  // Merge booknotes from both configs
  const noteMap = new Map<string, BookNote>();
  for (const note of current.booknotes ?? []) {
    noteMap.set(note.id, note);
  }
  for (const note of backup.booknotes ?? []) {
    const existing = noteMap.get(note.id);
    if (!existing || (note.updatedAt || 0) > (existing.updatedAt || 0)) {
      noteMap.set(note.id, note);
    }
  }
  base.booknotes = [...noteMap.values()];

  return stampBookConfigSchema(base);
}

/**
 * Merge two Book metadata records: uses the one with higher updatedAt as base,
 * then reconciles timestamps. Only marks as deleted if BOTH sides agree.
 */
export function mergeBookMetadata(current: Book, backup: Book): Book {
  const base = backup.updatedAt > current.updatedAt ? { ...backup } : { ...current };
  base.updatedAt = Math.max(current.updatedAt, backup.updatedAt);
  base.createdAt = Math.min(current.createdAt, backup.createdAt);
  // Only deleted if BOTH sides agree
  base.deletedAt =
    current.deletedAt && backup.deletedAt ? Math.max(current.deletedAt, backup.deletedAt) : null;
  return base;
}

/** A book restored from a backup whose local copy had been soft-deleted. */
export interface RevivedBook {
  /** The live library record, mutated in place by `reviveRestoredBooks`. */
  book: Book;
  /** The book's metadata as stored in the backup. */
  backup: Book;
  /** When the local copy was deleted: the tombstone the restore replaces. */
  deletedAt: number;
}

/**
 * Fix up books revived from a backup — present (not deleted) in the backup
 * but soft-deleted in the current library — see issue #4098.
 *
 * Their files were just re-extracted, so `downloadedAt` / `coverDownloadedAt`
 * are taken from the backup record (the local deletion had cleared them), as
 * is a reading status a purge had cleared.
 *
 * `updatedAt` is bumped so the restore out-ranks the cloud's deletion
 * tombstone in the next sync's last-writer-wins merge. A single uniform
 * offset is applied to every revived book, so their relative `updatedAt`
 * order — and thus the library's "Updated" sort — is preserved. A book whose
 * tombstone is newer than that (a delete that left `updatedAt` alone, such as
 * an Audiobookshelf server removal) is lifted just above it instead, as the
 * library save keeps a tombstone over an older row (#8531); a larger shared
 * offset would future-date the other books.
 * `syncedAt` is cleared so the next push re-uploads them and corrects the
 * cloud rows. Mutates the `book` of each entry in place.
 */
export function reviveRestoredBooks(revived: RevivedBook[], now: number = Date.now()): void {
  if (revived.length === 0) return;
  let maxUpdatedAt = 0;
  for (const { book } of revived) {
    if (book.updatedAt > maxUpdatedAt) maxUpdatedAt = book.updatedAt;
  }
  // offset >= 1 guarantees every book out-ranks its (un-bumped) cloud copy
  // while a single shared offset keeps their relative order intact.
  const offset = Math.max(1, now - maxUpdatedAt);
  for (const { book, backup, deletedAt } of revived) {
    book.updatedAt = Math.max(book.updatedAt + offset, deletedAt + 1);
    book.syncedAt = null;
    book.downloadedAt = backup.downloadedAt ?? book.downloadedAt ?? now;
    book.coverDownloadedAt = backup.coverDownloadedAt ?? book.coverDownloadedAt ?? now;
    // A purge (the only delete that nulls the progress) also cleared the
    // status, stamped ahead of the backup's. Stamp it ahead of the purge, or
    // the next sync clears it again.
    if (book.progress === null && !book.readingStatus && backup.readingStatus) {
      book.readingStatus = backup.readingStatus;
      book.readingStatusUpdatedAt = Math.max(now, (book.readingStatusUpdatedAt ?? 0) + 1);
    }
  }
}

type ProgressCallback = (current: number, total: number, filename: string) => void;

interface BackupPlan {
  /** Small JSON entries: the canonical library.json and sanitized settings.json. */
  texts: { name: string; content: string }[];
  /** Book files, `file.path` relative to the Books dir, `entryName` with forward slashes. */
  files: { file: FileItem; entryName: string }[];
}

/**
 * Plan the archive: which entries a backup holds and what they are named.
 * Shared by the in-memory zip.js writer (web) and the native writer (Tauri).
 */
async function collectBackupEntries(
  appService: AppService,
  options: BackupOptions,
): Promise<BackupPlan> {
  // A backup holds the library, the settings, or both (#7752).
  const includeLibrary = options.includeLibrary !== false;
  const texts: { name: string; content: string }[] = [];

  // Generate canonical library.json from the current storage backend
  const books = includeLibrary ? await appService.loadLibraryBooks() : [];
  if (includeLibrary) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const libraryBooks = books.map(({ coverImageUrl, ...rest }) => rest);
    texts.push({ name: getLibraryFilename(), content: JSON.stringify(libraryBooks, null, 2) });
  }

  // Add the global settings snapshot, sanitized of device-specific and
  // (unless opted in) credential fields.
  if (options.includeSettings !== false) {
    try {
      const settings = await appService.loadSettings();
      const sanitized = sanitizeSettingsForBackup(settings, options);
      texts.push({ name: SETTINGS_BACKUP_FILENAME, content: JSON.stringify(sanitized, null, 2) });
    } catch (error) {
      // Settings are the whole backup without the library: never save an empty zip.
      if (!includeLibrary) throw error;
      console.warn('Skipping settings backup:', error);
    }
  }
  if (!includeLibrary) return { texts, files: [] };

  // Reading statistics live in statistics.db under the Data dir, outside the
  // Books tree walked below: export every book and page event.
  try {
    const stats = await StatisticsDb.open(appService);
    const { books: statBooks, events } = await stats.getEventsForPush(0);
    texts.push({
      name: STATISTICS_BACKUP_FILENAME,
      content: JSON.stringify({ books: statBooks, events }),
    });
  } catch (error) {
    console.warn('Skipping statistics backup:', error);
  }

  // The vocabulary builder's words live in the Data dir too. Save any change
  // still waiting for the delayed save first.
  try {
    await useVocabularyStore.getState().flush();
    const entries = await readVocabularyFile(appService);
    if (entries.length) {
      texts.push({ name: VOCABULARY_FILENAME, content: serializeVocabulary(entries) });
    }
  } catch (error) {
    console.warn('Skipping vocabulary backup:', error);
  }

  // Add the files of every live library book. Only a book's own `<hash>/`
  // dir is exported: the Books/ tree also holds root-level library metadata
  // and dirs no live row references — a soft-deleted book whose file
  // lingered, or an import killed before the library was saved. Those never
  // show in the library UI and must not be silently exported either (#5837).
  // With no rows at all (a library.json that failed to load hands back `[]`)
  // every dir is exported instead, so a broken library can still be rebuilt
  // by restore's orphan-dir import.
  const liveHashes = new Set(books.filter((b) => !b.deletedAt).map((b) => b.hash));
  const isExported = (path: string) => {
    const dir = getBookDirOfPath(path);
    return !!dir && (books.length === 0 || liveHashes.has(dir));
  };
  const booksDir = await appService.resolveFilePath('', 'Books');
  const files = await appService.readDirectory(booksDir, 'None');
  // `readDirectory` returns host-separator paths; on Windows that is a
  // backslash (e.g. `hash\cover.png`). Zip entry names must use forward
  // slashes so the backup restores on every platform — restore matches a
  // book's files by `${hash}/` (see `restoreFromBackupZip`). Issue #4703.
  const bookFiles = files
    .filter((file) => file.size > 0 && isExported(file.path))
    .map((file) => ({ file, entryName: file.path.replace(/\\/g, '/') }))
    // Offline Audiobookshelf audio (#6256) is re-downloadable and can run to
    // gigabytes, each file read into memory here.
    .filter(({ entryName }) => !isAbsOfflineEntry(entryName))
    // A restore killed mid-file leaves its `.part` temp file behind.
    .filter(({ entryName }) => !entryName.endsWith('.part'));
  // A book's search index is rebuilt from its file on demand, so leave it out
  // when that file is in this backup (#7390). A cloud-only or external book
  // keeps its index: library search reads it without the file.
  const entryNames = new Set(bookFiles.map(({ entryName }) => entryName));
  const bookByHash = new Map(books.map((book) => [book.hash, book]));
  const isRebuildableIndex = (entryName: string) => {
    if (!/^[^/]+\/search\.db(?:-(?:wal|shm|journal))?$/.test(entryName)) return false;
    const book = bookByHash.get(getBookDirOfPath(entryName)!);
    return !!book && entryNames.has(getLocalBookFilename(book));
  };
  return { texts, files: bookFiles.filter(({ entryName }) => !isRebuildableIndex(entryName)) };
}

/**
 * Shared logic: add all library entries to a ZipWriter.
 */
export async function addBackupEntriesToZip(
  writer: ZipWriter<unknown>,
  appService: AppService,
  options: BackupOptions,
  onProgress?: ProgressCallback,
  // NVK -->
  run?: RunControl,
  // NVK <--
): Promise<void> {
  const { Uint8ArrayReader } = await import('@zip.js/zip.js');
  const { texts, files } = await collectBackupEntries(appService, options);

  for (const { name, content } of texts) {
    await writer.add(name, new Uint8ArrayReader(new TextEncoder().encode(content)));
  }

  const total = files.length;
  for (let i = 0; i < files.length; i++) {
    const { file, entryName } = files[i]!;
    // NVK -->
    run?.check();
    // NVK <--
    onProgress?.(i + 1, total, file.path);
    try {
      const content = await appService.readFile(file.path, 'Books', 'binary');
      const data = new Uint8Array(content as ArrayBuffer);
      await writer.add(entryName, new Uint8ArrayReader(data), { level: 0 });
    } catch (error) {
      console.warn(`Skipping file ${file.path}:`, error);
    }
  }
}

type ZipProgress = { current: number; total: number; name: string };

/**
 * Run one of the Rust zip commands, forwarding its progress channel.
 * The bulk bytes never cross the IPC bridge: on Android a request body is
 * serialized as a JSON number array, 3.9 MB/s measured on a Xiaomi 13, which
 * made a 687 MB library take three minutes to back up (#6291).
 */
async function invokeZipCommand(
  cmd: 'write_backup_zip' | 'extract_backup_zip',
  args: Record<string, unknown>,
  onProgress?: ProgressCallback,
  // NVK -->
  // ): Promise<void> {
): Promise<unknown> {
  // NVK <--
  const { Channel, invoke } = await import('@tauri-apps/api/core');
  const channel = new Channel<ZipProgress>();
  channel.onmessage = ({ current, total, name }) => onProgress?.(current, total, name);
  // NVK -->
  // await invoke(cmd, { ...args, onProgress: channel });
  return invoke(cmd, { ...args, onProgress: channel });
  // NVK <--
}

const ZIP_WRITE_CONFIG: Partial<Configuration> = {
  useWebWorkers: true,
  useCompressionStream: true,
  chunkSize: 1 * 1024 * 1024, // 1MB chunks for streaming
};

/**
 * Create a backup zip in memory, returning an ArrayBuffer.
 * Used on web where streaming to a file is not available.
 */
export async function createBackupZip(
  appService: AppService,
  options: BackupOptions = {},
  onProgress?: ProgressCallback,
  // NVK -->
  run?: RunControl,
  // NVK <--
): Promise<ArrayBuffer> {
  await configureZip(ZIP_WRITE_CONFIG);
  const { BlobWriter, ZipWriter } = await import('@zip.js/zip.js');

  const blobWriter = new BlobWriter('application/zip');
  const writer = new ZipWriter(blobWriter);
  // NVK -->
  // await addBackupEntriesToZip(writer, appService, options, onProgress);
  await addBackupEntriesToZip(writer, appService, options, onProgress, run);
  // NVK <--
  await writer.close();
  const blob = await blobWriter.getData();
  return await blob.arrayBuffer();
}

/**
 * Stream a backup zip directly to a file path on disk.
 * Uses TransformStream so only chunks are held in memory at a time.
 * Only available on Tauri (requires @tauri-apps/plugin-fs).
 */
export async function createBackupZipToFile(
  appService: AppService,
  filePath: string,
  options: BackupOptions = {},
  onProgress?: ProgressCallback,
  // NVK -->
  run?: RunControl,
  // NVK <--
): Promise<void> {
  const { texts, files } = await collectBackupEntries(appService, options);
  const srcDir = await appService.resolveFilePath('', 'Books');
  // A file entry's name is also its path under srcDir (forward slashes; the
  // writer joins them, so host separators never reach it).
  const entries = [...texts, ...files.map(({ entryName }) => ({ name: entryName }))];
  // NVK -->
  // The native writer truncates the chosen file as it opens it.
  run?.startWriting();
  // NVK <--
  try {
    // The writer reports every entry; the dialog's contract counts book files
    // only and echoes their on-disk path (same as the zip.js writer below).
    await invokeZipCommand('write_backup_zip', { dest: filePath, srcDir, entries }, (current) => {
      const index = current - texts.length - 1;
      const file = files[index];
      if (file) onProgress?.(index + 1, files.length, file.file.path);
    });
    return;
  } catch (error) {
    // A non-seekable Android document provider fails on the first seek; a
    // mid-run I/O error leaves a partial archive. Either way stream it the
    // old way, after truncating whatever the native writer left behind.
    console.error('Native backup writer failed, streaming through the IPC bridge instead:', error);
  }

  await configureZip(ZIP_WRITE_CONFIG);
  const { ZipWriter } = await import('@zip.js/zip.js');
  const { writeFile } = await import('@tauri-apps/plugin-fs');

  await writeFile(filePath, new Uint8Array());
  let stream!: TransformStreamDefaultController<Uint8Array>;
  const { readable, writable } = new TransformStream<Uint8Array>({
    start: (controller) => {
      stream = controller;
    },
  });
  // When either side fails, error the stream so the other one stops too:
  // the zip writer would wait on backpressure forever (#6375) and the file
  // write would keep reading, its file open, until the stream ends.
  const failBoth = (error: unknown) => {
    stream.error(error);
    throw error;
  };

  // Start streaming readable side to the file (runs concurrently)
  const writePromise = writeFile(filePath, readable).catch(failBoth);
  const zipPromise = (async () => {
    const writer = new ZipWriter(writable);
    // NVK -->
    // await addBackupEntriesToZip(writer, appService, options, onProgress);
    await addBackupEntriesToZip(writer, appService, options, onProgress, run);
    // NVK <--
    await writer.close();
  })().catch(failBoth);
  // Wait for both: the caller may delete the file as soon as this returns.
  const results = await Promise.allSettled([writePromise, zipPromise]);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

/**
 * Validate that zip entries contain a valid backup structure: library.json
 * or settings.json at the root level (a backup may hold either or both).
 */
export function validateBackupStructure(entryNames: string[]): boolean {
  return entryNames.some(
    (name) => name === getLibraryFilename() || name === SETTINGS_BACKUP_FILENAME,
  );
}

/**
 * Merge the library part of a backup into the current library: book files,
 * book configs and library.json.
 */
async function restoreLibraryEntries(
  appService: AppService,
  fileEntries: FileEntry[],
  libraryEntry: FileEntry,
  source: string | undefined,
  onProgress?: ProgressCallback,
  // NVK -->
  leftOut: Set<LeftOut> = new Set(),
  problems = new RestoreProblems(),
  run?: RunControl,
  // The user ticked the styles saved with books.
  takeStyles = false,
  // NVK <--
): Promise<{ booksAdded: number; booksUpdated: number }> {
  // NVK -->
  // const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
  // const libraryData = await libraryEntry.getData!(new Uint8ArrayWriter());
  const libraryData = await problems.readOrThrow(libraryEntry);
  // NVK <--
  // NVK -->
  // const backupBooks: Book[] = JSON.parse(new TextDecoder().decode(libraryData));
  const listedBooks: Book[] = JSON.parse(new TextDecoder().decode(libraryData));
  // NVK <--

  // Load current library
  const currentBooks = await appService.loadLibraryBooks();
  // NVK -->
  const backupBooks = cleanBackupBooks(listedBooks, currentBooks, leftOut);
  // NVK <--

  const currentBooksMap = new Map<string, Book>();
  for (const book of currentBooks) {
    currentBooksMap.set(book.hash, book);
  }

  // Collect orphan hash directories: in zip but not in library.json
  // NVK -->
  // const backupHashes = new Set(backupBooks.map((b) => b.hash));
  const backupHashes = listedHashes(backupBooks, listedBooks);
  // NVK <--
  const orphanHashes = new Set<string>();
  for (const entry of fileEntries) {
    const slashIdx = entry.filename.indexOf('/');
    if (slashIdx < 0) continue;
    const dir = entry.filename.slice(0, slashIdx);
    if (dir && !backupHashes.has(dir)) {
      orphanHashes.add(dir);
    }
  }

  // NVK -->
  const styles = await bookStyleRule(appService, takeStyles);
  // NVK <--
  let booksAdded = 0;
  let booksUpdated = 0;
  const revivedBooks: RevivedBook[] = [];
  // Plan first so progress can count the whole job: the config.json of a
  // book already in the library is merged in JS, every other entry is
  // extracted in one pass, then orphan books are imported from disk.
  const configMerges: FileEntry[] = [];
  const bulkEntries: FileEntry[] = [];
  const orphanImports: FileEntry[] = [];
  // NVK -->
  // Folders are made once everything is planned; each row as it was, null for a new book.
  const folders = new Set<string>();
  const before = new Map<string, Book | null>();
  const filesOf = groupByFolder(fileEntries);
  // NVK <--

  for (const backupBook of backupBooks) {
    const existingBook = currentBooksMap.get(backupBook.hash);
    const bookDir = backupBook.hash;

    // Get all file entries for this book's directory
    // NVK -->
    // const bookFileEntries = fileEntries.filter((e) => e.filename.startsWith(`${bookDir}/`));
    const bookFileEntries = filesOf(bookDir);
    // NVK <--

    // NVK -->
    if (!before.has(bookDir)) before.set(bookDir, existingBook ? { ...existingBook } : null);
    // NVK <--

    if (existingBook) {
      // Update: override book file and cover, merge config
      for (const entry of bookFileEntries) {
        (entry.filename.endsWith('/config.json') ? configMerges : bulkEntries).push(entry);
      }

      // Merge book metadata (timestamps, deletedAt reconciliation). A book
      // deleted locally but present in the backup is "revived" — collect it
      // so its download state and updatedAt can be fixed up after the loop.
      // Read the tombstone first: the merge clears it.
      const tombstone = backupBook.deletedAt ? null : existingBook.deletedAt;
      Object.assign(existingBook, mergeBookMetadata(existingBook, backupBook));
      if (tombstone) {
        revivedBooks.push({ book: existingBook, backup: backupBook, deletedAt: tombstone });
      }
      booksUpdated++;
    } else {
      // Add new book: extract all files
      // NVK -->
      // if (!(await appService.exists(bookDir, 'Books'))) {
      //   await appService.createDir(bookDir, 'Books');
      // }
      folders.add(bookDir);
      // NVK <--
      bulkEntries.push(...bookFileEntries);
      currentBooks.push(backupBook);
      currentBooksMap.set(backupBook.hash, backupBook);
      booksAdded++;
    }
  }

  // Orphan directories: hash dirs in zip not listed in library.json.
  for (const hash of orphanHashes) {
    const existingBook = currentBooksMap.get(hash);
    if (existingBook && !existingBook.deletedAt) continue;
    // NVK -->
    // const orphanEntries = fileEntries.filter((e) => e.filename.startsWith(`${hash}/`));
    const orphanEntries = filesOf(hash);
    // NVK <--
    // Find the book file by extension, right under the hash dir: a recording
    // paired with the book is in a folder below it.
    const bookEntry = orphanEntries.find((e) => {
      if (e.filename.lastIndexOf('/') !== hash.length) return false;
      const ext = e.filename.split('.').pop()?.toLowerCase() ?? '';
      return BOOK_EXTS.has(ext);
    });
    if (!bookEntry) continue;
    // NVK -->
    // if (!(await appService.exists(hash, 'Books'))) {
    //   await appService.createDir(hash, 'Books');
    // }
    folders.add(hash);
    // NVK <--
    bulkEntries.push(...orphanEntries);
    orphanImports.push(bookEntry);
  }

  const total = configMerges.length + bulkEntries.length + orphanImports.length;
  let done = 0;
  // NVK -->
  // const tick = (name: string) => onProgress?.(++done, total, name);
  // A cancelled run stops at its next step.
  const tick = (name: string) => {
    run?.check();
    onProgress?.(++done, total, name);
  };
  // NVK <--

  // NVK -->
  // Neither writer is given a book's config: it is written after the rest. Run
  // after the total is taken, so each new config it checks counts as a step.
  const writeBookConfigs = await prepareBookConfigs(
    appService,
    bulkEntries,
    configMerges,
    leftOut,
    problems,
    tick,
    styles,
    mergeBookConfigs,
  );
  // NVK <--

  // Merged configs are written only once the book files they describe are
  // on disk, so a failed extraction leaves the current configs untouched.
  // NVK -->
  // const mergedConfigs: { filename: string; json: string }[] = [];
  const mergedConfigs: { filename: string; json: () => Promise<string | undefined> }[] = [];
  // NVK <--
  for (const entry of configMerges) {
    tick(entry.filename);
    // NVK -->
    // const data = await entry.getData!(new Uint8ArrayWriter());
    if (!(await problems.read(entry))) continue;
    // NVK <--
    let currentConfig: Partial<BookConfig> = {};
    try {
      const str = (await appService.readFile(entry.filename, 'Books', 'text')) as string;
      currentConfig = JSON.parse(str);
    } catch {
      /* use empty config if current doesn't exist */
    }
    // NVK -->
    // const backupConfig: Partial<BookConfig> = JSON.parse(new TextDecoder().decode(data));
    // const mergedConfig = mergeBookConfigs(currentConfig, backupConfig);
    // mergedConfigs.push({ filename: entry.filename, json: JSON.stringify(mergedConfig) });
    // Cleaned and merged now, so that nothing can fail once the restore writes,
    // and again as it is written, so that no backup's config is held until then.
    const json = () =>
      mergedContent(entry, currentConfig, mergeBookConfigs, leftOut, problems, styles);
    await json();
    mergedConfigs.push({ filename: entry.filename, json });
    // NVK <--
  }

  // NVK -->
  // Everything above only reads. From here the restore writes, and is not cancelled.
  run?.startWriting();
  for (const folder of folders) {
    if (!(await appService.exists(folder, 'Books'))) await appService.createDir(folder, 'Books');
  }
  const counted = done;
  // await extractEntries(appService, bulkEntries, source, (current, _bulkTotal, name) => {
  //   onProgress?.(configMerges.length + current, total, name);
  // });
  await extractEntries(
    appService,
    bulkEntries,
    source,
    (current, _bulkTotal, name) => {
      onProgress?.(counted + current, total, name);
    },
    problems,
  ).catch(async (error) => {
    await writeBookConfigs(false);
    throw error;
  });
  // NVK <--
  // NVK -->
  // done = configMerges.length + bulkEntries.length;
  done = counted + bulkEntries.length;
  // NVK <--
  for (const { filename, json } of mergedConfigs) {
    // NVK -->
    // await appService.writeFile(filename, 'Books', json);
    const content = await json();
    if (content !== undefined) await appService.writeFile(filename, 'Books', content);
    // NVK <--
  }
  // NVK -->
  await writeBookConfigs();
  // NVK <--

  for (const bookEntry of orphanImports) {
    tick(bookEntry.filename);
    // NVK -->
    if (problems.has(bookEntry.filename)) continue;
    // NVK <--
    try {
      const filePath = await appService.resolveFilePath(bookEntry.filename, 'Books');
      // NVK -->
      // const imported = await appService.importBook(filePath, currentBooks, { overwrite: true });
      // if (imported) {
      //   currentBooksMap.set(imported.hash, imported);
      //   booksAdded++;
      // }
      // The import takes books of one title and author for the same book, keeps
      // one and removes the others: it is only shown the row of this folder.
      const row = currentBooksMap.get(getBookDirOfPath(bookEntry.filename)!);
      const imported = await appService.importBook(filePath, row ? [row] : [], {
        overwrite: true,
      });
      if (imported && (imported === row || !currentBooksMap.has(imported.hash))) {
        if (imported !== row) currentBooks.push(imported);
        currentBooksMap.set(imported.hash, imported);
        booksAdded++;
      }
      // NVK <--
    } catch (error) {
      console.warn(`Failed to import orphan book from ${bookEntry.filename}:`, error);
    }
  }

  // Make revived books out-rank the cloud's deletion tombstone in the
  // next sync, without disturbing the library's "Updated" sort order.
  // NVK -->
  // reviveRestoredBooks(revivedBooks);
  // A book whose file is damaged and not on the device is not restored after all.
  const unsettled = await problems.settleBooks(appService, currentBooks, before);
  booksAdded -= unsettled.notAdded;
  booksUpdated -= unsettled.notUpdated;
  reviveRestoredBooks(revivedBooks.filter(({ book }) => !unsettled.takenBack.has(book.hash)));
  // NVK <--

  // Save merged library
  await appService.saveLibraryBooks(currentBooks);

  return { booksAdded, booksUpdated };
}

/**
 * Restore library from a zip backup, merging with existing data.
 * - Override book files and cover images for existing books
 * - Merge book config files (keep higher progress, merge notes)
 * - Add new books not present in current library
 * - Import orphan hash directories not listed in library.json
 * - Restore global settings (settings.json), deep-merged onto current
 * - Merge reading statistics (statistics.json) into statistics.db
 */
export async function restoreFromBackupZip(
  appService: AppService,
  zipBlob: Blob,
  onProgress?: ProgressCallback,
  /** Where the zip lives (path or picker URI); lets Tauri extract it natively. */
  source?: string,
  // NVK -->
  // Asks about the server connections in the backup; without it none are restored.
  confirmConnections?: ConfirmConnections,
  // Cancels the restore up to its first write.
  run?: RunControl,
  // NVK <--
): Promise<{
  booksAdded: number;
  booksUpdated: number;
  libraryRestored: boolean;
  settingsRestored: boolean;
  // NVK -->
  /** The question about connections was cancelled, so nothing was restored. */
  cancelled?: boolean;
  /** What the backup had that was not restored. */
  leftOut?: LeftOut[];
  /** Files of the backup that could not be restored. */
  problems?: RestoreProblemSummary;
  // NVK <--
}> {
  await configureZip();
  // NVK -->
  // const { BlobReader, ZipReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
  const { BlobReader, ZipReader } = await import('@zip.js/zip.js');
  // NVK <--

  // NVK -->
  // const reader = new ZipReader(new BlobReader(zipBlob));
  // Every entry read is checked against the archive's checksum.
  checkArchiveSize(zipBlob.size);
  const reader = new ZipReader(new BlobReader(zipBlob), { checkSignature: true });
  const problems = new RestoreProblems();
  // NVK <--
  // NVK -->
  // const entries = await reader.getEntries();
  const entries = await listEntries(reader, zipBlob.size);
  // NVK <--

  // Validate structure
  const entryNames = entries.map((e) => e.filename);
  if (!validateBackupStructure(entryNames)) {
    await reader.close();
    throw new Error('Invalid backup file: missing library.json and settings.json');
  }

  // Filter to file entries only (directories don't have getData)
  // NVK -->
  // const fileEntries = entries.filter((e) => !e.directory);
  // A refused name is left out here, so neither writer sees it. Offline audio is
  // never part of a backup.
  // So is a name that occurs twice, and a file over its size limit, before
  // anything is read from them: neither writer is given their names.
  problems.refuseRepeated(entries);
  const fileEntries = problems.usable(
    entries
      .filter((e) => !e.directory)
      .filter((e) => isSafeEntryName(e.filename) && !isAbsOfflineEntry(e.filename)),
  );
  if (!validateBackupStructure(fileEntries.map((e) => e.filename)) && problems.summary()) {
    await reader.close();
    throw problems.unusableError();
  }
  // NVK <--

  // NVK -->
  // Asked before anything from the backup is written (P0-13).
  const listEntry = fileEntries.find((e) => e.filename === getLibraryFilename());
  const approved = await askAboutConnections(
    fileEntries.find((e) => e.filename === SETTINGS_BACKUP_FILENAME),
    () => appService.loadSettings(),
    mergeRestoredSettings,
    confirmConnections,
    listEntry && (() => findBookStyles(appService, fileEntries, listEntry, run)),
  );
  if (!approved) {
    await reader.close();
    return {
      booksAdded: 0,
      booksUpdated: 0,
      libraryRestored: false,
      settingsRestored: false,
      cancelled: true,
    };
  }
  // NVK <--

  // NVK -->
  const leftOut = new Set<LeftOut>();
  // NVK <--

  // A backup may hold the library, the settings, or both (#7752).
  let booksAdded = 0;
  let booksUpdated = 0;
  const libraryEntry = fileEntries.find((e) => e.filename === getLibraryFilename());
  if (libraryEntry) {
    ({ booksAdded, booksUpdated } = await restoreLibraryEntries(
      appService,
      fileEntries,
      libraryEntry,
      source,
      onProgress,
      // NVK -->
      leftOut,
      problems,
      run,
      approved.has(SAVED_STYLES),
      // NVK <--
    ));
  }

  // Restore global settings if the backup carries them. The current
  // device keeps its own values for blacklisted fields.
  let settingsRestored = false;
  const settingsEntry = fileEntries.find((e) => e.filename === SETTINGS_BACKUP_FILENAME);
  if (settingsEntry) {
    try {
      // NVK -->
      // const data = await settingsEntry.getData!(new Uint8ArrayWriter());
      const data = await problems.readOrThrow(settingsEntry);
      // NVK <--
      const backupSettings: Partial<SystemSettings> = JSON.parse(new TextDecoder().decode(data));
      const currentSettings = await appService.loadSettings();
      // NVK -->
      // await appService.saveSettings(mergeRestoredSettings(currentSettings, backupSettings));
      run?.startWriting();
      const restored = mergeRestoredSettings(currentSettings, backupSettings);
      await appService.saveSettings(
        keepDeviceConnections(currentSettings, restored, approved, leftOut),
      );
      // NVK <--
      settingsRestored = true;
    } catch (error) {
      // Settings are the whole restore without a library: report the failure.
      if (!libraryEntry) {
        await reader.close();
        throw error;
      }
      console.warn('Failed to restore settings from backup:', error);
    }
  }

  // Merge reading statistics the same way a stats sync pull does: book rows
  // matched by md5, a session already on this device keeps its longer duration.
  const statsEntry = fileEntries.find((e) => e.filename === STATISTICS_BACKUP_FILENAME);
  if (statsEntry) {
    try {
      // NVK -->
      // const data = await statsEntry.getData!(new Uint8ArrayWriter());
      const data = await problems.readOrThrow(statsEntry);
      // NVK <--
      const { books, events }: { books: StatBook[]; events: PageStatEvent[] } = JSON.parse(
        new TextDecoder().decode(data),
      );
      const stats = await StatisticsDb.open(appService);
      // NVK -->
      // await stats.applyRemoteEvents(books, events);
      const taken = cleanStatistics(books, events);
      await stats.applyRemoteEvents(taken.books, taken.events);
      // NVK <--
    } catch (error) {
      console.warn('Failed to restore statistics from backup:', error);
    }
  }

  // Merge vocabulary like a sync pull, and mark the backed-up words dirty so
  // the next sync pushes them (the server merge makes a repeat push harmless).
  const vocabularyEntry = fileEntries.find((e) => e.filename === VOCABULARY_FILENAME);
  if (vocabularyEntry) {
    try {
      // NVK -->
      // const data = await vocabularyEntry.getData!(new Uint8ArrayWriter());
      const data = await problems.readOrThrow(vocabularyEntry);
      // NVK <--
      // NVK -->
      // const backup = parseVocabularyFile(new TextDecoder().decode(data));
      const backup = cleanVocabulary(parseVocabularyFile(new TextDecoder().decode(data)));
      // NVK <--
      // Let pending saves finish first, so none lands over the restored list.
      await useVocabularyStore.getState().flush();
      const merged = new Map((await readVocabularyFile(appService)).map((e) => [e.id, e]));
      for (const b of backup) {
        const local = merged.get(b.id);
        merged.set(b.id, { ...(local ? mergeEntries(local, b) : b), dirty: true });
      }
      await writeVocabularyFile(appService, [...merged.values()]);
      if (useVocabularyStore.getState().loaded) {
        useVocabularyStore.setState({ loaded: false });
        await useVocabularyStore.getState().load(appService);
      }
    } catch (error) {
      console.warn('Failed to restore vocabulary from backup:', error);
    }
  }

  await reader.close();

  // NVK -->
  // return { booksAdded, booksUpdated, libraryRestored: !!libraryEntry, settingsRestored };
  return {
    booksAdded,
    booksUpdated,
    libraryRestored: !!libraryEntry,
    settingsRestored,
    ...(leftOut.size && { leftOut: [...leftOut] }),
    ...(problems.summary() && { problems: problems.summary() }),
  };
  // NVK <--
}

/**
 * Write zip entries into the Books dir: natively on Tauri when the zip's
 * location is known, otherwise (web, or a native failure) one file at a time
 * through the IPC bridge.
 */
async function extractEntries(
  appService: AppService,
  entries: FileEntry[],
  source: string | undefined,
  onProgress?: ProgressCallback,
  // NVK -->
  problems = new RestoreProblems(),
  // NVK <--
): Promise<void> {
  if (isTauriAppPlatform() && source) {
    try {
      const destDir = await appService.resolveFilePath('', 'Books');
      const names = entries.map((e) => e.filename);
      // NVK -->
      // await invokeZipCommand(
      const damaged = await invokeZipCommand(
        // NVK <--
        'extract_backup_zip',
        // NVK -->
        // { src: source, destDir, entries: names },
        { src: source, destDir, entries: names, checks: entries.map(checkedEntry) },
        // NVK <--
        onProgress,
      );
      // NVK -->
      problems.noteDamaged(damaged);
      // NVK <--
      return;
    } catch (error) {
      console.warn(
        'Native backup extractor failed, writing through the IPC bridge instead:',
        error,
      );
    }
  }
  // NVK -->
  // const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
  // NVK <--
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    onProgress?.(i + 1, entries.length, entry.filename);
    // NVK -->
    // const data = await entry.getData!(new Uint8ArrayWriter());
    // The native extractor checks the checksum itself; a damaged file is not written here either.
    const data = await problems.read(entry);
    if (!data) continue;
    // NVK <--
    await appService.writeFile(entry.filename, 'Books', data.buffer as ArrayBuffer);
  }
}

/**
 * Create and save a backup zip file.
 * On Tauri, streams directly to disk to avoid holding the entire zip in memory.
 * On web, builds the zip in memory and triggers a download.
 */
export async function saveBackupFile(
  appService: AppService,
  filename: string,
  options: BackupOptions = {},
  onProgress?: ProgressCallback,
  // NVK -->
  run?: RunControl,
  // NVK <--
): Promise<boolean> {
  if (isTauriAppPlatform() && appService.isIOSApp) {
    // The iOS save picker only exports a file: the URL it returns is not
    // writable afterwards (EPERM, #6375). Write the zip inside the sandbox
    // and let the share sheet's "Save to Files" copy it out.
    const stagedName = `shared/${filename}`;
    // NVK -->
    run?.check();
    // NVK <--
    await appService.createDir('shared', 'Temp', true);
    const stagedPath = await appService.resolveFilePath(stagedName, 'Temp');
    try {
      // NVK -->
      // await createBackupZipToFile(appService, stagedPath, options, onProgress);
      await createBackupZipToFile(appService, stagedPath, options, onProgress, run);
      // NVK <--
      const { shareFile } = await import('@choochmeque/tauri-plugin-sharekit-api');
      await shareFile(stagedPath, { mimeType: 'application/zip' });
      return true;
    } catch (error) {
      if (error === 'Share cancelled') return false;
      throw error;
    } finally {
      // NVK -->
      // await appService.deleteFile(stagedName, 'Temp').catch(() => {});
      // A cancelled run staged nothing, and a run started since may use the name.
      if (!run?.cancelled) await appService.deleteFile(stagedName, 'Temp').catch(() => {});
      // NVK <--
    }
  } else if (isTauriAppPlatform()) {
    // Tauri: stream directly to the chosen file path
    const { save: saveDialog } = await import('@tauri-apps/plugin-dialog');
    const ext = filename.split('.').pop() || 'zip';
    // NVK -->
    run?.check();
    // NVK <--
    const filePath = await saveDialog({
      defaultPath: filename,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!filePath) return false;
    // NVK -->
    // await createBackupZipToFile(appService, filePath, options, onProgress);
    await createBackupZipToFile(appService, filePath, options, onProgress, run);
    // NVK <--
    return true;
  } else {
    // Web: build zip in memory then save
    // NVK -->
    // const zipData = await createBackupZip(appService, options, onProgress);
    const zipData = await createBackupZip(appService, options, onProgress, run);
    run?.startWriting();
    // NVK <--
    let filePath: string | undefined;
    return appService.saveFile(filename, zipData, { filePath, mimeType: 'application/zip' });
  }
}
