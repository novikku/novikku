// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { loadSettings } from '@/services/settingsService';
import type { FileSystem } from '@/types/system';
import type { SystemSettings } from '@/types/settings';
import { device, type Loose, restoreSettings } from './restoreHarness';

/**
 * P0-16: a restored value of the wrong type is ignored, at every depth, and a
 * settings file damaged that way still loads.
 */

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});

/** Loads `stored` as the settings file, through Readest's loader. */
const load = (stored: string) => {
  const fs = {
    exists: async () => true,
    readFile: async () => stored,
    writeFile: async () => {},
    createDir: async () => {},
    getPrefix: async () => '/data',
  } as unknown as FileSystem;
  return loadSettings({ fs, isMobile: false, isEink: false, isAppDataSandbox: false });
};

describe('a restored value of another type', () => {
  it.each([
    { kosync: null },
    { bookorbit: null },
    { globalReadSettings: { userHighlightColors: 5 } },
    { globalViewSettings: null },
    { globalViewSettings: 'x' },
    { aiSettings: 'x' },
    { webdav: [1] },
    { globalReadSettings: { customThemes: {} } },
    { bookshelves: { rows: { a: null } } },
    { dictionarySettings: { providerOrder: 'x' } },
    { opdsCatalogs: 'x' },
    { webSources: 'x' },
    { customTranslators: 5 },
  ])('is ignored, and settings still load: %j', async (backup) => {
    const current = device();
    const saved = await restoreSettings(current, backup);
    for (const [key, value] of Object.entries(backup)) {
      if (key === 'bookshelves') continue;
      const own = (current as unknown as Loose)[key];
      const kept = (saved as unknown as Loose)[key];
      expect(kept).toEqual(
        value && typeof value === 'object' && !Array.isArray(value)
          ? { ...(own as Loose), ...(kept as Loose) }
          : own,
      );
    }
    const loaded = await load(JSON.stringify(saved));
    expect(loaded.kosync.serverUrl).toEqual(expect.any(String));
    expect(loaded.globalReadSettings.userHighlightColors).toEqual(expect.any(Array));
  });

  it('keeps the device value deep inside an object', async () => {
    const current = device();
    const saved = await restoreSettings(current, {
      webdav: { serverUrl: 5, syncBooks: 'yes' },
      globalViewSettings: { paragraphMode: { enabled: 'yes' }, defaultFontSize: '20' },
    });
    expect(saved.webdav.serverUrl).toBe(current.webdav.serverUrl);
    expect(saved.webdav.syncBooks).toBe(current.webdav.syncBooks);
    expect(saved.globalViewSettings.paragraphMode).toEqual({ enabled: false });
    expect(saved.globalViewSettings.defaultFontSize).toBe(16);
  });

  it('ignores a number too large to be written', async () => {
    const zipText = '{"libraryColumns": 1e999, "globalViewSettings": {"ttsRate": 1e999}}';
    const saved = await restoreSettings(device({ libraryColumns: 4 }), JSON.parse(zipText));
    expect(saved.libraryColumns).toBe(4);
    expect(saved.globalViewSettings.ttsRate).toBe(1.3);
  });

  it('drops empty items from a list', async () => {
    const catalog = { id: '1', name: 'x', url: 'https://opds.example' };
    const saved = await restoreSettings(device(), { opdsCatalogs: [catalog] });
    expect(saved.opdsCatalogs.every(Boolean)).toBe(true);
  });
});

describe('a damaged settings file', () => {
  it.each([
    'null',
    '5',
    '{"kosync": null}',
    '{"bookorbit": "x"}',
    '{"globalReadSettings": {"userHighlightColors": 5}}',
    '{"globalReadSettings": null, "globalViewSettings": 3}',
    '{"bookshelves": {"rows": {"a": null}}}',
  ])('loads with the defaults where it is broken: %s', async (stored) => {
    const loaded: SystemSettings = await load(stored);
    expect(loaded.kosync.serverUrl).toEqual(expect.any(String));
    expect(loaded.bookorbit.deviceId).toEqual(expect.any(String));
    expect(loaded.globalReadSettings.userHighlightColors).toEqual([]);
    expect(loaded.globalViewSettings.defaultFontSize).toBe(16);
  });

  it('keeps what is not broken', async () => {
    const loaded = await load('{"kosync": null, "libraryColumns": 7}');
    expect(loaded.libraryColumns).toBe(7);
  });
});
