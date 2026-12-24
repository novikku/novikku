/** Restores a crafted backup through the real functions, for the restore tests. */
import { vi } from 'vitest';
import type { ConnectionChange } from '@/novikku/restoreConnections';
import { restoreFromBackupZip } from '@/services/backupService';
import { DEFAULT_READSETTINGS, DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { getDefaultViewSettings } from '@/services/settingsService';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';

export type Loose = Record<string, unknown>;

const viewDefaults = () =>
  getDefaultViewSettings({ isMobile: false, isEink: false } as Parameters<
    typeof getDefaultViewSettings
  >[0]);

/** A device's loaded settings: the defaults, with `over` on top. */
export const device = (over: Loose = {}): SystemSettings =>
  ({
    ...structuredClone(DEFAULT_SYSTEM_SETTINGS),
    globalViewSettings: viewDefaults(),
    globalReadSettings: structuredClone(DEFAULT_READSETTINGS),
    opdsCatalogs: [],
    absServers: [],
    customFonts: [],
    customTextures: [],
    customDictionaries: [],
    ...over,
  }) as SystemSettings;

export const zipOf = async (files: Record<string, string>) => {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const blobWriter = new BlobWriter('application/zip');
  const writer = new ZipWriter(blobWriter);
  for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text));
  await writer.close();
  return blobWriter.getData();
};

export const approveAll = async (changes: ConnectionChange[]) =>
  new Set(changes.map((change) => change.id));

/** Restores a settings backup onto `current` and returns what would be saved. */
export const restoreSettings = async (current: SystemSettings, backup: unknown) => {
  const zip = await zipOf({ 'settings.json': JSON.stringify(backup) });
  const saveSettings = vi.fn(async (_settings: SystemSettings) => {});
  const appService = {
    loadSettings: vi.fn(async () => structuredClone(current)),
    saveSettings,
  };
  await restoreFromBackupZip(
    appService as unknown as AppService,
    zip,
    undefined,
    undefined,
    approveAll,
  );
  // As it would be read back from disk.
  return JSON.parse(JSON.stringify(saveSettings.mock.lastCall![0])) as SystemSettings;
};

/** Book hashes of the shape the app makes. */
export const HASH = '0123456789abcdef0123456789abcdef';
export const OTHER_HASH = 'fedcba9876543210fedcba9876543210';

/** Restores a library backup onto a device and reports what was written. */
export const restoreLibrary = async (
  books: unknown[],
  files: Record<string, string>,
  own: { books?: Book[]; files?: Record<string, string> } = {},
  /** Where the zip is, to use the native writer. */
  source?: string,
  /** The files on disk, which a stand-in for the native writer adds to. */
  written: Record<string, string> = {},
) => {
  const zip = await zipOf({ 'library.json': JSON.stringify(books), ...files });
  let saved: Book[] = [];
  const appService = {
    loadSettings: async () => device(),
    saveSettings: async () => {},
    loadLibraryBooks: async () => structuredClone(own.books ?? []),
    saveLibraryBooks: async (next: Book[]) => {
      saved = next;
    },
    exists: async (path: string) => path in written || !!own.files?.[path],
    createDir: async () => {},
    resolveFilePath: async (path: string) => `/data/Books/${path}`,
    readFile: async (path: string) => {
      const text = written[path] ?? own.files?.[path];
      if (text === undefined) throw new Error('not found');
      return text;
    },
    writeFile: async (path: string, _base: string, content: string | ArrayBuffer) => {
      written[path] = typeof content === 'string' ? content : new TextDecoder().decode(content);
    },
    deleteFile: async (path: string) => {
      delete written[path];
    },
    importBook: async () => null,
  };
  const result = await restoreFromBackupZip(
    appService as unknown as AppService,
    zip,
    undefined,
    source,
  );
  const config = (hash = HASH) => JSON.parse(written[`${hash}/config.json`] ?? 'null');
  return { written, saved, config, result };
};
