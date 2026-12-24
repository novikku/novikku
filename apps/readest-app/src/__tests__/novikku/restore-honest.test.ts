// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { cleanBackupBooks, cleanBookConfig } from '@/novikku/restoreLibrary';
import { repairSettings } from '@/novikku/settingsTypes';
import { mergeRestoredSettings, sanitizeSettingsForBackup } from '@/services/backupService';
import type { SystemSettings } from '@/types/settings';
import type { Book, BookConfig } from '@/types/book';
import { makeBookOrbitAudioFilePath } from '@/services/bookorbit/audiobookId';
import { makeAbsFilePath } from '@/utils/audiobook';
import { device, HASH, type Loose, restoreSettings } from './restoreHarness';

/** P0-16: an honest backup restores exactly as Readest's merge would. */

const mocks = vi.hoisted(() => ({ upstream: false }));

// As shipped: vitest.setup.ts turns it off for Readest's tests.
vi.unmock('@/novikku/bookHash');
vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});
// With the type filter off, the merge is Readest's own.
vi.mock('@/novikku/settingsTypes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/novikku/settingsTypes')>();
  return {
    ...actual,
    dropWrongTypes: (backup: unknown, current: SystemSettings) =>
      mocks.upstream ? backup : actual.dropWrongTypes(backup, current),
  };
});

/** The defaults with what a user changes in the settings screens. */
const usedDevice = () => {
  const settings = device({
    libraryColumns: 5,
    libraryViewMode: 'list',
    librarySortOrder: [{ by: 'title', ascending: true }],
    libraryBackgroundTextureId: 'paper',
    libraryBackgroundOpacity: 0.3,
    libraryBackgroundSize: 'contain',
    screenBrightness: 40,
    opdsCatalogs: [{ id: 'o', name: 'Shelf', url: 'https://opds.example/feed', icon: '*' }],
    customFonts: [
      { id: 'f', name: "O'Brien Serif (Text)", path: 'abc/f.ttf', bundleDir: 'abc', weight: 400 },
      { id: 'g', name: 'Old Font', path: 'Old Font.otf', family: 'Old Font', style: 'italic' },
    ],
    customTextures: [{ id: 't', name: 'Grain', path: 'def/grain.png', bundleDir: 'def' }],
    customDictionaries: [
      {
        id: 'd',
        kind: 'mdict',
        name: 'Dict',
        bundleDir: 'ghi',
        files: { mdx: 'd.mdx', mdd: ['d.mdd'], css: ['d.css'] },
        addedAt: 1,
      },
    ],
    webdav: { ...device().webdav, enabled: true, serverUrl: 'https://dav.example', username: 'me' },
  });
  Object.assign(settings.globalViewSettings, {
    serifFont: 'Literata',
    defaultCJKFont: 'Source Han Serif CN',
    defaultFontSize: 22,
    lineHeight: 1.8,
    letterSpacing: -0.5,
    textIndent: 2,
    marginTopPx: 0,
    writingMode: 'vertical-rl',
    theme: 'light',
    backgroundTextureId: 'paper',
    userStylesheet: 'p { margin: 0 }',
    userUIStylesheet: '.x { color: red }',
    dialogueHighlight: true,
    dialogueHighlightColor: '#ff0000',
    translationColor: '',
    ttsHighlightOptions: { style: 'underline', color: 'rgb(1, 2, 3)' },
    ttsVoice: 'Voice (United Kingdom) - Natural',
    ttsLocation: 'epubcfi(/6/4!/4/2[a;s=b],/1:0,/1:5)',
    proofreadRules: [{ id: '1', pattern: 'a{2};', replacement: '"b"', scope: 'library' }],
    ignorePublisherFonts: ['Times New Roman'],
    annotationQuickAction: 'copy',
    noteExportConfig: { ...settings.globalViewSettings.noteExportConfig, includeDate: false },
  });
  Object.assign(settings.globalReadSettings, {
    sideBarWidth: '22%',
    highlightStyle: 'underline',
    userHighlightColors: [{ hex: '#123456', label: 'the "best"; {ones}' }],
    customTtsHighlightColors: ['#abcdef'],
    customThemes: [
      {
        name: 'My theme (v2)',
        label: 'My theme',
        colors: {
          light: { bg: '#ffffff', fg: '#000000', primary: '#3366ff' },
          dark: { bg: '#000000', fg: '#eeeeee', primary: '#88aaff' },
        },
      },
    ],
  });
  return settings;
};

describe('an honest backup', () => {
  it.each([true, false])('restores as upstream would (with credentials: %s)', async (full) => {
    const backup = JSON.parse(
      JSON.stringify(sanitizeSettingsForBackup(usedDevice(), { includeCredentials: full })),
    ) as Loose;
    const current = device();

    mocks.upstream = true;
    const expected = JSON.parse(JSON.stringify(mergeRestoredSettings(current, backup)));
    mocks.upstream = false;

    expect(await restoreSettings(current, backup)).toEqual(expected);
  });

  it('is left alone by the loader', () => {
    const settings = JSON.parse(JSON.stringify(usedDevice())) as SystemSettings;
    expect(repairSettings(structuredClone(settings), device())).toEqual(settings);
  });

  it('keeps an ordinary library row and book config as they are', () => {
    const book = {
      hash: '0123456789abcdef0123456789abcdef',
      title: 'Book',
      format: 'EPUB',
      createdAt: 1,
      updatedAt: 2,
      deletedAt: null,
      filePath: '/books/Book.epub',
      tags: ['a'],
      progress: [1, 2],
      metadata: { title: 'Book', coverImageUrl: 'data:image/png;base64,AA==' },
    } as unknown as Book;
    expect(cleanBackupBooks([structuredClone(book)], [], new Set())).toEqual([book]);

    const config = {
      location: 'epubcfi(/6/4)',
      progress: [1, 2],
      viewSettings: { zoomLevel: 120, serifFont: 'Literata', theme: 'light' },
      booknotes: [
        { id: '1', type: 'annotation', color: 'yellow', style: 'highlight', note: '{x}' },
      ],
      searchConfig: { matchCase: true },
      audiobook: {
        version: 1,
        files: [{ id: 'a', name: 'a.mp3', path: `${HASH}/audiobook/a.mp3`, duration: 1 }],
      },
    } as unknown as BookConfig;
    expect(cleanBookConfig(structuredClone(config), {}, HASH)).toEqual(config);
  });
});

describe('an honest backup, the less common parts', () => {
  const streamed = (source: Loose, path: string) => ({
    version: 1,
    files: [{ id: 'a', name: 'a', path, duration: 1 }],
    source: { ...source, tracks: [{ index: 0, startOffset: 0, duration: 1, contentUrl: '/a' }] },
  });

  it('keeps both kinds of streamed pairing', () => {
    for (const audiobook of [
      streamed({ kind: 'audiobookshelf', serverId: 's', itemId: 'i' }, makeAbsFilePath('s', 'i')),
      streamed({ kind: 'bookorbit', bookId: 7 }, makeBookOrbitAudioFilePath(7)),
    ]) {
      const config = { audiobook } as unknown as BookConfig;
      expect(cleanBookConfig(structuredClone(config), {}, HASH)).toEqual(config);
    }
  });

  it('keeps rows of every kind the app makes', () => {
    const row = (over: Loose) => ({
      hash: HASH,
      title: 'B',
      author: '',
      format: 'EPUB',
      createdAt: 1,
      updatedAt: 1,
      ...over,
    });
    const rows = [
      row({
        format: 'ABS',
        filePath: makeAbsFilePath('s', 'i'),
        duration: 3,
        absMediaType: 'podcast',
      }),
      row({ url: 'feed://x', metadata: { feedUrl: 'https://feed.example/rss' } }),
      row({ url: 'pse://x', format: 'CBZ' }),
      row({ format: 'OPDSAUDIO', filePath: 'opdsaudio://x' }),
      row({ format: 'BOOKORBIT', filePath: makeBookOrbitAudioFilePath(7) }),
      row({ filePath: '/books/A: B.epub', sourceTitle: 'A: B', groupName: null }),
    ] as unknown as Book[];
    expect(cleanBackupBooks(structuredClone(rows), [], new Set())).toEqual(rows);
  });

  it('takes from a book config only the styles and templates', () => {
    const config = {
      location: 'here',
      viewSettings: {
        userStylesheet: 'a {}',
        userUIStylesheet: 'b {}',
        zoomLevel: 120,
        noteExportConfig: { useCustomTemplate: true, customTemplate: 'x', includeTitle: false },
      },
    } as unknown as BookConfig;
    expect(cleanBookConfig(structuredClone(config), {}, HASH)).toEqual({
      location: 'here',
      viewSettings: { zoomLevel: 120, noteExportConfig: { includeTitle: false } },
    });
  });

  const extras = () => {
    const settings = usedDevice();
    Object.assign(settings, {
      customTranslators: [
        { id: 't', type: 'openai-compatible', name: 'T', baseUrl: 'https://t.example', addedAt: 1 },
      ],
      customTTSServices: [{ id: 's', name: 'S', baseUrl: 'https://s.example', model: 'm' }],
      ankiProfiles: { list: [{ name: 'Mine', deck: 'D' }] },
    });
    Object.assign(settings.globalViewSettings, {
      proofreadRules: [{ id: '1', pattern: 'a', replacement: 'b', isRegex: false }],
    });
    return settings;
  };

  it('restores translators, speech services, Anki profiles and plain rules', async () => {
    const own = extras();
    const backup = JSON.parse(
      JSON.stringify(sanitizeSettingsForBackup(own, { includeCredentials: true })),
    ) as Loose;
    const saved = await restoreSettings(device(), backup);
    for (const key of ['customTranslators', 'customTTSServices', 'ankiProfiles'] as const) {
      expect(saved[key]).toEqual((own as unknown as Loose)[key]);
    }
    expect(saved.globalViewSettings.proofreadRules).toEqual(own.globalViewSettings.proofreadRules);
  });

  it('changes nothing when restored onto the device it came from', async () => {
    const own = JSON.parse(JSON.stringify(extras())) as SystemSettings;
    own.pinCodeEnabled = true;
    const backup = sanitizeSettingsForBackup(own, { includeCredentials: true });
    const saved = await restoreSettings(own, backup);
    expect(saved).toEqual(JSON.parse(JSON.stringify(mergeRestoredSettings(own, backup))));
    expect(saved.pinCodeEnabled).toBe(true);
  });
});
