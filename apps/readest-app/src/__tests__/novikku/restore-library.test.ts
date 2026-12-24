// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import { HASH, type Loose, OTHER_HASH, restoreLibrary } from './restoreHarness';

/** P0-16: what the library part of a restore accepts. */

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

const book = (over: Loose = {}) =>
  ({
    hash: HASH,
    title: 'Book',
    format: 'EPUB',
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }) as Book;

const unsafeView = {
  allowScript: true,
  userStylesheet: 'a { background: url(https://restore.example) }',
  userUIStylesheet: 'b {}',
  translationEnabled: true,
  serifFont: 'x; } body {',
  noteExportConfig: { useCustomTemplate: true, customTemplate: '{{ theirs }}', includeTitle: true },
  zoomLevel: 120,
};

afterEach(() => {
  mocks.native = false;
  mocks.invoke.mockReset();
});

const restoreOnto = (
  books: unknown[],
  files: Record<string, string>,
  own?: Parameters<typeof restoreLibrary>[2],
) => restoreLibrary(books, files, own, mocks.native ? '/tmp/backup.zip' : undefined);

describe("a restored book's config", () => {
  const stored = JSON.stringify({ viewSettings: unsafeView, location: 'here' });
  const clean = { noteExportConfig: { includeTitle: true }, zoomLevel: 120 };

  it('brings no scripts, styles, templates or automatic translation to a new book', async () => {
    const { config } = await restoreOnto([book()], { [`${HASH}/config.json`]: stored });
    expect(config()).toEqual({ viewSettings: clean, location: 'here' });
  });

  it('is checked for a book the list does not name', async () => {
    const { config } = await restoreOnto([], {
      [`${OTHER_HASH}/config.json`]: stored,
      [`${OTHER_HASH}/b.epub`]: 'x',
    });
    expect(config(OTHER_HASH)).toEqual({ viewSettings: clean, location: 'here' });
  });

  it("keeps the device's own values for a book it has", async () => {
    const mine = { allowScript: false, userStylesheet: 'mine {}', serifFont: 'Mine' };
    const { config } = await restoreOnto(
      [book()],
      { [`${HASH}/config.json`]: JSON.stringify({ viewSettings: unsafeView, progress: [9, 10] }) },
      {
        books: [book()],
        files: { [`${HASH}/config.json`]: JSON.stringify({ viewSettings: mine }) },
      },
    );
    expect(config().viewSettings).toMatchObject({ ...mine, zoomLevel: 120 });
    expect(config().viewSettings.userUIStylesheet).toBeUndefined();
    expect(config().viewSettings.translationEnabled).toBeUndefined();
    expect(config().viewSettings.noteExportConfig.useCustomTemplate).toBeUndefined();
  });

  it('takes a note colour only when it is one', async () => {
    const booknotes = [
      { id: '1', color: 'red; } body {', style: 'x; }' },
      { id: '2', color: '#112233', style: 'underline' },
    ];
    const { config } = await restoreOnto([book()], {
      [`${HASH}/config.json`]: JSON.stringify({ booknotes }),
    });
    expect(config().booknotes).toEqual([{ id: '1' }, booknotes[1]]);
  });

  it.each([
    ['a file outside the book', { files: [{ path: 'other/a.mp3' }] }],
    ['a file at an address', { files: [{ path: 'https://restore.example/a.mp3' }] }],
    ['a climbing file', { files: [{ path: `${HASH}/../other/a.mp3` }] }],
    [
      'a track address that is not a path on its server',
      { files: [], source: { tracks: [{ contentUrl: '@restore.example/a' }] } },
    ],
  ])('drops a paired audiobook with %s', async (_label, audiobook) => {
    const { config } = await restoreOnto([book()], {
      [`${HASH}/config.json`]: JSON.stringify({ audiobook }),
    });
    expect(config().audiobook).toBeUndefined();
  });

  it('keeps an ordinary config byte for byte', async () => {
    const text = '{"location":"here",  "viewSettings":{"zoomLevel":120}}';
    const { written } = await restoreOnto([book()], { [`${HASH}/config.json`]: text });
    expect(written[`${HASH}/config.json`]).toBe(text);
  });
});

describe('the restored library list', () => {
  const remote = 'https://restore.example/cover.png';

  it('brings no remote cover, book or file address', async () => {
    const { saved } = await restoreOnto(
      [
        book({
          coverImageUrl: remote,
          metadata: { coverImageUrl: remote },
          url: 'https://restore.example/b.epub',
          filePath: 'https://restore.example/b.epub',
          altFilePaths: ['https://restore.example/c.epub', '/books/c.epub'],
        }),
      ],
      {},
    );
    expect(JSON.stringify(saved)).not.toContain('restore.example');
    expect(saved[0]!.altFilePaths).toEqual(['/books/c.epub']);
  });

  it("keeps the addresses the device's own row has", async () => {
    const mine = book({
      metadata: { coverImageUrl: 'https://mine.example/c.png' },
      url: 'https://mine.example/b.epub',
    });
    const { saved } = await restoreOnto(
      [book({ updatedAt: 5, metadata: { coverImageUrl: remote }, url: remote })],
      {},
      { books: [mine] },
    );
    expect(saved[0]).toMatchObject({ metadata: mine.metadata, url: mine.url });
  });

  it.each([
    'ht\ttps://restore.example/b',
    ' HTTPS://restore.example/b',
    'https:restore.example',
  ])('reads %j as the address a request would use', async (filePath) => {
    const { saved } = await restoreOnto([book({ filePath, url: filePath })], {});
    expect(saved[0]!.filePath).toBeUndefined();
    expect(saved[0]!.url).toBeUndefined();
  });

  it.each(['..', '.', 'a/b', 'a\\b', '', 'x.', 7])('skips a row with the hash %j', async (hash) => {
    const { saved, written } = await restoreOnto([book({ hash }), book()], {});
    expect(saved.map((row) => row.hash)).toEqual([HASH]);
    expect(Object.keys(written)).toEqual([]);
  });
});

describe('the names of restored files', () => {
  const bad = [
    '../settings.json',
    '/abs.json',
    './library.json',
    `${HASH}/../../e.json`,
    './abc/config.json',
    `${HASH}/./config.json`,
    `${HASH}//config.json`,
    `${HASH}/CONFIG.JSON`,
    `${HASH}/config.json.`,
    'abc\\config.json',
    `${HASH}/abs-offline/manifest.json`,
  ];
  const files = Object.fromEntries(bad.map((name) => [name, '{}']));

  it('writes none that is not a plain name inside the Books folder', async () => {
    const { written } = await restoreOnto([book()], { ...files, [`${HASH}/cover.png`]: 'png' });
    expect(Object.keys(written)).toEqual([`${HASH}/cover.png`]);
  });

  it('passes none to the native writer, or to the other one when it fails', async () => {
    mocks.native = true;
    mocks.invoke.mockRejectedValue(new Error('refused'));
    const { written } = await restoreOnto([book()], { ...files, [`${HASH}/cover.png`]: 'png' });
    expect(mocks.invoke.mock.calls[0]![1]).toMatchObject({ entries: [`${HASH}/cover.png`] });
    expect(Object.keys(written)).toEqual([`${HASH}/cover.png`]);
  });
});
