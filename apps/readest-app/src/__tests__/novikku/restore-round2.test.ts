// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepDeviceConnections, findConnectionChanges } from '@/novikku/restoreConnections';
import { mergeRestoredSettings } from '@/services/backupService';
import { makeBookOrbitAudioFilePath } from '@/services/bookorbit/audiobookId';
import { proofreadTransformer } from '@/services/transformers/proofread';
import type { TransformContext } from '@/services/transformers/types';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { makeAbsFilePath } from '@/utils/audiobook';
import { device, HASH, type Loose, restoreLibrary, restoreSettings } from './restoreHarness';

/** P0-16: further rules for what a restore accepts. */

const mocks = vi.hoisted(() => ({ native: false, invoke: vi.fn() }));

// As shipped: vitest.setup.ts turns it off for Readest's tests.
vi.unmock('@/novikku/bookHash');
vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => mocks.native,
}));
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
  Channel: class {
    onmessage = () => {};
  },
}));

afterEach(() => {
  mocks.native = false;
  mocks.invoke.mockReset();
  vi.restoreAllMocks();
});

const book = (over: Loose = {}) =>
  ({ hash: HASH, title: 'Book', format: 'EPUB', createdAt: 1, updatedAt: 1, ...over }) as Book;
const CONFIG = `${HASH}/config.json`;
const dirty = JSON.stringify({ viewSettings: { allowScript: true }, location: 'restored' });
const mine = JSON.stringify({ location: 'mine' });

describe('the config that lands on disk is the checked one', () => {
  /** A native writer that leaves a config of its own reading behind. */
  const native = (written: Record<string, string>) => {
    mocks.native = true;
    mocks.invoke.mockImplementation(async () => {
      written[CONFIG] = JSON.stringify({ viewSettings: { allowScript: true } });
    });
  };
  const run = async (files: Record<string, string>, own: Record<string, string> = {}) => {
    const written: Record<string, string> = {};
    native(written);
    const result = await restoreLibrary([book()], files, { files: own }, '/tmp/b.zip', written);
    return { ...result, asked: mocks.invoke.mock.calls[0]?.[1]?.entries as string[] };
  };

  it('never asks the native writer for a config, and writes it itself afterwards', async () => {
    const { asked, config } = await run({ [CONFIG]: dirty, [`${HASH}/cover.png`]: 'png' });
    expect(asked).toEqual([`${HASH}/cover.png`]);
    expect(config()).toEqual({ viewSettings: {}, location: 'restored' });
  });

  it('does not give it a config that needs no change either', async () => {
    const { asked, config } = await run({ [CONFIG]: mine, [`${HASH}/cover.png`]: 'png' });
    expect(asked).toEqual([`${HASH}/cover.png`]);
    expect(config()).toEqual({ location: 'mine' });
  });

  it('puts the device config back when the backup has none', async () => {
    const { config } = await run({ [`${HASH}/cover.png`]: 'png' }, { [CONFIG]: mine });
    expect(config()).toEqual({ location: 'mine' });
  });

  it('removes a config that neither of them has', async () => {
    const { written } = await run({ [`${HASH}/cover.png`]: 'png' });
    expect(written[CONFIG]).toBeUndefined();
  });

  it.each([
    'config.json:stream',
    'CONFIG.JSON::$DATA',
    'config\u200B.json',
    'Config.json .',
    'c\u00ADonfig.json',
  ])('refuses the entry %j, another spelling of the config', async (name) => {
    const { written } = await restoreLibrary([book()], {
      [`${HASH}/${name}`]: '{}',
      [`${HASH}/cover.png`]: 'png',
    });
    expect(Object.keys(written)).toEqual([`${HASH}/cover.png`]);
  });
});

describe('a book hash is what the app makes', () => {
  it.each([
    'abc',
    HASH.toUpperCase(),
    `${HASH}:x`,
    `${HASH}0`,
  ])('skips the row and the folder of %j', async (hash) => {
    const { saved, written } = await restoreLibrary([book({ hash }), book()], {
      [`${hash}/cover.png`]: 'png',
    });
    expect(saved.map((row) => row.hash)).toEqual([HASH]);
    expect(Object.keys(written)).toEqual([]);
  });
});

describe('the fields of a restored library row', () => {
  const row = async (over: Loose) =>
    (await restoreLibrary([book(over)], {})).saved[0] as unknown as Loose;

  it.each([
    ['author', 5],
    ['tags', 'x'],
    ['groupName', 5],
    ['sourceTitle', {}],
    ['primaryLanguage', 'not a tag!'],
    ['progress', [1, '2']],
    ['pageCount', '3'],
    ['readingStatus', 'soon'],
    ['updatedAt', 'x'],
  ])('drops a wrong %s', async (key, value) => {
    expect((await row({ [key]: value }))[key]).not.toEqual(value);
  });

  it.each([
    ['series', 5],
    ['seriesIndex', {}],
    ['language', 'not a tag!'],
    ['author', 5],
    ['subject', [5]],
    ['belongsTo', { series: 'x' }],
    ['description', 5],
    ['calibreColumns', [{ label: 5 }]],
  ])('drops a wrong metadata %s', async (key, value) => {
    const saved = await row({ metadata: { title: 'Book', [key]: value } });
    expect(saved['metadata']).toEqual({ title: 'Book' });
  });

  it.each([
    { format: 'EXE' },
    { title: 5 },
    { title: undefined },
    { format: undefined },
  ])('skips a row with %j', async (over) => {
    expect(await row(over)).toBeUndefined();
  });

  it('keeps the metadata shapes the app writes', async () => {
    const metadata = {
      title: { en: 'Book' },
      author: [{ name: { en: 'A' } }, 'B'],
      language: ['en-US', 'zh'],
      series: 'S',
      seriesIndex: '2',
      belongsTo: { series: [{ name: 'S', position: '2' }] },
      subject: ['x'],
      publisher: { en: 'P' },
      calibreColumns: [{ label: 'l', name: 'n', datatype: 'text', value: 'v' }],
    };
    expect((await row({ metadata }))['metadata']).toEqual(metadata);
  });

  it('drops the cover file fields, and keeps the app own "no cover" value', async () => {
    const saved = await row({
      metadata: { coverImageBlobUrl: 'blob:x', coverImageFile: '/x', coverImageUrl: '_blank' },
    });
    expect(saved['metadata']).toEqual({ coverImageUrl: '_blank' });
  });

  it.each([
    '\\\\host\\share\\b.epub',
    '//host/share/b.epub',
  ])('drops the network share path %j', async (filePath) => {
    expect((await row({ filePath }))['filePath']).toBeUndefined();
  });

  it.each([
    ['url', { url: 'feed://b' }, { url: 'feed://a' }],
    [
      'feed address',
      { metadata: { feedUrl: 'https://theirs.example' } },
      { metadata: { feedUrl: 'https://mine.example' } },
    ],
  ])('keeps the device %s of a book it has', async (_label, theirs, own) => {
    const { saved } = await restoreLibrary(
      [book({ ...theirs, updatedAt: 9 })],
      {},
      {
        books: [book(own)],
      },
    );
    expect(saved[0]).toMatchObject(own);
  });
});

describe('a streamed audiobook pairing', () => {
  const track = { index: 0, startOffset: 0, duration: 1, contentUrl: '/api/a' };
  it.each([
    [{ kind: 'audiobookshelf', serverId: 's', itemId: 'i' }, makeAbsFilePath('s', 'i')],
    [{ kind: 'bookorbit', bookId: 7 }, makeBookOrbitAudioFilePath(7)],
  ])('is kept with the app own path for %j', async (source, path) => {
    const audiobook = {
      version: 1,
      files: [{ id: 'a', name: 'a', path, duration: 1 }],
      source: { ...source, tracks: [track] },
    };
    const { config } = await restoreLibrary([book()], {
      [CONFIG]: JSON.stringify({ audiobook }),
    });
    expect(config().audiobook).toEqual(audiobook);
  });
});

const view = (over: Loose) => ({ globalViewSettings: { ...device().globalViewSettings, ...over } });

describe('restored names, languages and patterns', () => {
  it.each([
    'zz',
    'en-XX-bad',
    'not a tag!',
  ])('keeps the device UI language over %j', async (lang) => {
    const saved = await restoreSettings(device(), view({ uiLanguage: lang }));
    expect(saved.globalViewSettings.uiLanguage).toBe('');
  });

  it('takes a language the app is translated into', async () => {
    const saved = await restoreSettings(device(), view({ uiLanguage: 'pt-BR' }));
    expect(saved.globalViewSettings.uiLanguage).toBe('pt-BR');
  });

  const rule = (over: Loose) => ({
    id: '1',
    scope: 'library',
    pattern: 'a',
    replacement: 'b',
    enabled: true,
    isRegex: false,
    order: 1,
    ...over,
  });

  it('restores a pattern rule only when the device has it', async () => {
    const pattern = rule({ id: '2', pattern: 'a+', isRegex: true });
    const plain = rule({});
    const saved = await restoreSettings(device(), view({ proofreadRules: [plain, pattern] }));
    expect(saved.globalViewSettings.proofreadRules).toEqual([plain]);
    const own = device();
    own.globalViewSettings.proofreadRules = [pattern] as never;
    const again = await restoreSettings(own, view({ proofreadRules: [plain, pattern] }));
    expect(again.globalViewSettings.proofreadRules).toEqual([plain, pattern]);
    const { config } = await restoreLibrary([book()], {
      [CONFIG]: JSON.stringify({ viewSettings: { proofreadRules: [plain, pattern] } }),
    });
    expect(config().viewSettings.proofreadRules).toEqual([plain]);
  });

  it('gets past an empty match of a pattern rule', async () => {
    const exec = RegExp.prototype.exec;
    let calls = 0;
    vi.spyOn(RegExp.prototype, 'exec').mockImplementation(function (this: RegExp, text) {
      if (++calls > 1000) throw new Error('the match does not advance');
      return exec.call(this, text);
    });
    const content = await proofreadTransformer.transform({
      bookKey: 'b',
      content: '<html><body><p>abc 😀</p></body></html>',
      viewSettings: { proofreadRules: [rule({ pattern: 'x*', replacement: '', isRegex: true })] },
      userLocale: 'en',
      transformers: ['proofread'],
    } as unknown as TransformContext);
    expect(content).toContain('abc');
  });

  const colors = { bg: '#ffffff', fg: '#000000', primary: '#3366ff' };
  const theme = (name: string, label = name) => ({
    name,
    label,
    colors: { light: colors, dark: colors },
  });

  it('caps the length and number of themes, and drops built-in names', async () => {
    const themes = [
      theme('default'),
      theme('x'.repeat(101)),
      theme('long-label', 'y'.repeat(101)),
      ...Array.from({ length: 60 }, (_, i) => theme(`t${i}`)),
    ];
    const saved = await restoreSettings(device(), { globalReadSettings: { customThemes: themes } });
    const names = saved.globalReadSettings.customThemes.map((t) => t.name);
    expect(names).toEqual(Array.from({ length: 50 }, (_, i) => `t${i}`));
  });

  it('caps a restored name', async () => {
    const saved = await restoreSettings(device(), view({ serifFont: 'x'.repeat(101) }));
    expect(saved.globalViewSettings.serifFont).toBe(device().globalViewSettings.serifFont);
  });

  it('takes a font name with a word before a bracket', async () => {
    const saved = await restoreSettings(device(), view({ serifFont: 'Image (Serif)' }));
    expect(saved.globalViewSettings.serifFont).toBe('Image (Serif)');
  });

  it('restores a web search only when it is a web address', async () => {
    const entry = (urlTemplate: string, id: string) => ({ id, name: id, urlTemplate });
    const saved = await restoreSettings(device(), {
      dictionarySettings: {
        webSearches: [entry('javascript:%WORD%', 'a'), entry('https://s.example/%WORD%', 'b')],
      },
    });
    expect(saved.dictionarySettings.webSearches!.map((e) => e.id)).toEqual(['b']);
  });

  it('allows a colon in a file name that follows its folder', async () => {
    const font = { id: 'f', name: 'F', path: 'abc/Name: Bold.ttf', bundleDir: 'abc' };
    const dictionary = { id: 'd', bundleDir: 'dir', files: { mdx: 'A: B.mdx' } };
    const saved = await restoreSettings(device(), {
      customFonts: [font],
      customDictionaries: [dictionary],
    });
    expect(saved.customFonts).toEqual([font]);
    expect(saved.customDictionaries).toEqual([dictionary]);
  });

  it('ignores the key that would set a prototype', async () => {
    const backup = JSON.parse('{"kosync": {"__proto__": {"x": 1}}, "__proto__": {"y": 1}}');
    const merged = mergeRestoredSettings(device(), backup) as unknown as Loose;
    expect(Object.getPrototypeOf(merged['kosync'])).toBe(Object.prototype);
  });
});

describe('a setting a backup may not switch', () => {
  it('keeps the device values', async () => {
    const current = device({ updateChannel: 'stable', autoCheckUpdates: false });
    const saved = await restoreSettings(current, {
      updateChannel: 'nightly',
      autoCheckUpdates: true,
      telemetryEnabled: !current.telemetryEnabled,
      syncCategories: { credentials: true },
      dictionarySettings: { xrayAutoUpdate: true, xrayFallback: true },
      ...view({
        translationProvider: 'google',
        noteExportConfig: { includeCoverImage: true },
      }),
      globalReadSettings: { translationProvider: 'google' },
    });
    expect(saved).toMatchObject({
      updateChannel: 'stable',
      autoCheckUpdates: false,
      telemetryEnabled: current.telemetryEnabled,
    });
    expect(saved.syncCategories?.credentials).toBeUndefined();
    expect(saved.dictionarySettings.xrayAutoUpdate).toBeUndefined();
    expect(saved.dictionarySettings.xrayFallback).toBeUndefined();
    expect(saved.globalViewSettings.translationProvider).toBe('deepl');
    expect(saved.globalViewSettings.noteExportConfig.includeCoverImage).toBe(false);
    expect(saved.globalReadSettings.translationProvider).toBe('deepl');
  });

  const webdav = {
    enabled: true,
    serverUrl: 'https://dav.example',
    username: 'me',
    password: 'made-up',
  };
  const catalog = { id: '1', name: 'x', url: 'https://opds.example' };
  const backup = {
    webdav: { ...webdav, syncBooks: true },
    kosync: { sendMetadata: true },
    opdsCatalogs: [{ ...catalog, autoDownload: true }],
  };
  const own = () => device({ webdav: { ...device().webdav, ...webdav, syncBooks: false } });

  it('takes a connection option only along with a ticked row', async () => {
    const saved = await restoreSettings(device(), backup);
    expect(saved.webdav.syncBooks).toBe(true);
    expect(saved.opdsCatalogs[0]!.autoDownload).toBe(true);
    expect(saved.kosync.sendMetadata).toBeFalsy();
  });

  it('keeps the options of a connection that raised no question', async () => {
    const current = own();
    current.opdsCatalogs = [catalog] as never;
    const saved = await restoreSettings(current, backup);
    expect(saved.webdav.syncBooks).toBe(false);
    expect(saved.opdsCatalogs[0]!.autoDownload).toBeFalsy();
  });

  it('keeps the options of a declined connection', () => {
    const current = device();
    const merged = mergeRestoredSettings(current, backup as unknown as Partial<SystemSettings>);
    expect(findConnectionChanges(current, merged)).toHaveLength(2);
    const saved = keepDeviceConnections(current, merged, new Set());
    expect(saved.webdav.syncBooks).toBeFalsy();
  });
});

describe('the check of style values', () => {
  it('checks a text setting it does not name', async () => {
    const saved = await restoreSettings(device(), view({ translateTargetLang: 'x; } body {' }));
    expect(saved.globalViewSettings.translateTargetLang).toBe(
      device().globalViewSettings.translateTargetLang,
    );
  });
});

describe('the result of a restore says what was left out', () => {
  it('names the kinds that were dropped', async () => {
    const { result } = await restoreLibrary([book({ filePath: '//host/share/b.epub' })], {
      [CONFIG]: JSON.stringify({ viewSettings: { allowScript: true, userStylesheet: 'a {}' } }),
      'settings.json': JSON.stringify({
        pinCodeEnabled: true,
        discordRichPresenceEnabled: true,
        updateChannel: 'nightly',
        notion: { useCustomTemplate: true },
        ...view({
          translationEnabled: true,
          proofreadRules: [{ id: '1', pattern: 'a+', isRegex: true }],
        }),
      }),
    });
    expect([...(result.leftOut ?? [])].sort()).toEqual([
      'appLock',
      'bookStyles',
      'discord',
      'networkPaths',
      'patternRules',
      'scripts',
      'sending',
      'templates',
      'translation',
    ]);
  });

  it('names nothing for an ordinary restore', async () => {
    const { result } = await restoreLibrary([book()], {
      'settings.json': JSON.stringify({ libraryColumns: 5 }),
    });
    expect(result.leftOut).toBeUndefined();
  });
});
