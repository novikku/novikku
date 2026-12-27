import { describe, expect, it, vi } from 'vitest';
import { FileSyncEngine } from '@/services/sync/file/engine';
import type { LocalStore } from '@/services/sync/file/localStore';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import type { Book } from '@/types/book';
import {
  bookRow,
  device,
  HASH,
  type Loose,
  OTHER_HASH,
  restoreLibrary,
  restoreSettings,
} from './restoreHarness';

/** P0-25: a restore brings books, and never a deletion. */

const HOUR = 3600 * 1000;
const AGO = Date.now() - HOUR;
const deleted = (over: Loose = {}) => bookRow(HASH, { updatedAt: AGO, deletedAt: AGO, ...over });
const requested = { fileSyncDeletionRequestedAt: AGO };

/** The folders a two-way sync of this library removes from a provider that has the book. */
const removedBySync = async (library: Book[]) => {
  const removed: string[] = [];
  const none = async () => null;
  const nothing = async () => {};
  const provider = {
    rootPath: '/',
    readText: none,
    readBinary: none,
    head: none,
    list: async (path: string) =>
      path.endsWith('/books')
        ? [{ name: HASH, path: `/Readest/books/${HASH}`, isDirectory: true }]
        : [],
    writeText: nothing,
    writeBinary: nothing,
    ensureDir: nothing,
    deleteDir: async (path: string) => {
      removed.push(path);
    },
  } as unknown as FileSyncProvider;
  const store = {
    loadConfig: none,
    loadBookFile: none,
    loadBookCover: none,
    resolveLocalBookPath: none,
    ...Object.fromEntries(
      [
        'saveBookConfig',
        'saveBookFile',
        'saveBookCover',
        'addBookToLibrary',
        'updateBookMetadata',
        'deleteBookLocally',
        'markBooksUploaded',
      ].map((name) => [name, nothing]),
    ),
  } as unknown as LocalStore;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await new FileSyncEngine(provider, store).syncLibrary(library, {
    strategy: 'silent',
    syncBooks: false,
    deviceId: 'd',
  });
  vi.restoreAllMocks();
  return removed;
};

describe('a deleted row of a backup', () => {
  it('is not restored for a book the device does not have', async () => {
    const { saved } = await restoreLibrary([deleted(requested), bookRow(OTHER_HASH)], {});
    expect(saved.map((row) => row.hash)).toEqual([OTHER_HASH]);
  });

  it('makes no later sync remove the book from the provider', async () => {
    const { saved } = await restoreLibrary([deleted(requested)], {});
    expect(await removedBySync(saved)).toEqual([]);
    // The device's own request does.
    expect(await removedBySync([deleted(requested)])).toHaveLength(1);
  });

  it('does not bring the book back from a file left in the backup', async () => {
    const { saved, written, result } = await restoreLibrary([deleted()], {
      [`${HASH}/Book.epub`]: 'left over',
    });
    expect(saved).toEqual([]);
    expect(written).toEqual({});
    expect(result).toMatchObject({ booksAdded: 0, booksUpdated: 0 });
  });

  it('changes nothing in the row of a book the device has', async () => {
    const mine = bookRow(HASH, { updatedAt: 5, downloadedAt: 4, progress: [3, 9], title: 'Mine' });
    const { saved } = await restoreLibrary(
      [deleted({ ...requested, downloadedAt: null, progress: null, title: 'Theirs' })],
      {},
      { books: [mine] },
    );
    expect(saved).toEqual([{ ...mine, deletedAt: null }]);
    expect(await removedBySync(saved)).toEqual([]);
  });

  it('does not date the device’s own deletion later', async () => {
    const mine = bookRow(HASH, { updatedAt: 5, deletedAt: 5, fileSyncDeletionRequestedAt: 5 });
    const { saved } = await restoreLibrary([deleted(requested)], {}, { books: [mine] });
    expect(saved).toEqual([mine]);
  });
});

describe('a request to remove a book from the provider', () => {
  it('is not taken from a backup, for a new book or a known one', async () => {
    const { saved } = await restoreLibrary(
      [bookRow(HASH, requested), bookRow(OTHER_HASH, { ...requested, updatedAt: AGO })],
      {},
      { books: [bookRow(OTHER_HASH)] },
    );
    expect(saved).toHaveLength(2);
    for (const row of saved) expect(row.fileSyncDeletionRequestedAt).toBeUndefined();
  });
});

const NEWER = AGO;
const OLDER = 3;
/** When the backup's mark was set; the device's item is dated 5. */
const MARKS: [string, number][] = [
  ['newer', NEWER],
  ['older', OLDER],
];
const gone = (item: Loose, at: number) => ({
  ...item,
  name: 'Theirs',
  updatedAt: at,
  deletedAt: at,
});

describe.each(MARKS)('a deletion in a book config that is %s than the device’s item', (_l, at) => {
  const path = `${HASH}/config.json`;
  const note = { id: 'n', type: 'annotation', cfi: 'c', note: 'mine', updatedAt: 5 };
  const rule = { id: 'r', scope: 'book', pattern: 'a', replacement: 'b', updatedAt: 5 };
  const configOf = (page: number, notes: Loose[], rules: Loose[]) =>
    JSON.stringify({
      progress: [page, 10],
      updatedAt: 5,
      booknotes: notes,
      viewSettings: { proofreadRules: rules },
    });
  // Read further than the device, so that its view settings are the ones taken.
  const backup = {
    [path]: configOf(
      9,
      [gone(note, at), gone({ ...note, id: 'unknown' }, at), { ...note, id: 'theirs' }],
      [gone(rule, at), gone({ ...rule, id: 'unknown' }, at), { ...rule, id: 'theirs' }],
    ),
  };

  it('leaves the notes and rules of a known book as they are', async () => {
    const { config } = await restoreLibrary([bookRow(HASH)], backup, {
      books: [bookRow(HASH)],
      files: { [path]: configOf(1, [note], [rule]) },
    });
    expect(config().booknotes).toEqual([note, { ...note, id: 'theirs' }]);
    expect(config().viewSettings.proofreadRules).toEqual([rule, { ...rule, id: 'theirs' }]);
  });

  it('is not recorded for a new book', async () => {
    const { config } = await restoreLibrary([bookRow(HASH)], backup);
    expect(config().booknotes).toEqual([{ ...note, id: 'theirs' }]);
    expect(config().viewSettings.proofreadRules).toEqual([{ ...rule, id: 'theirs' }]);
  });

  it('finds a rule of the device that has no id', async () => {
    const { id: _id, ...plain } = rule;
    const { config } = await restoreLibrary(
      [bookRow(HASH)],
      { [path]: configOf(9, [], [gone(plain, at)]) },
      { books: [bookRow(HASH)], files: { [path]: configOf(1, [], [plain]) } },
    );
    expect(config().viewSettings.proofreadRules).toEqual([plain]);
  });
});

describe.each(MARKS)('a deletion in the settings that is %s than the device’s entry', (_l, at) => {
  it.each<[string, Loose, string?]>([
    ['opdsCatalogs', { url: 'https://opds.home.example/feed' }],
    ['absServers', { url: 'https://abs.home.example', accessToken: 'made-up' }],
    ['customTranslators', { type: 'openai-compatible', baseUrl: 'https://llm.home.example' }],
    ['customTTSServices', { baseUrl: 'https://voice.home.example' }],
    ['translationPrompts', { systemPrompt: 'Translate.' }],
    ['webSearches', { urlTemplate: 'https://search.home.example/%WORD%' }, 'dictionarySettings'],
    ['proofreadRules', { pattern: 'a', replacement: 'b', isRegex: false }, 'globalViewSettings'],
    ['proofreadRules', { pattern: 'a+', replacement: 'b', isRegex: true }, 'globalViewSettings'],
    ['customFonts', { path: 'mine/a.ttf', bundleDir: 'mine' }],
    ['customTextures', { path: 'mine/a.png', bundleDir: 'mine' }],
    ['customDictionaries', { bundleDir: 'mine', kind: 'mdict' }],
  ])('leaves %s as they are', async (key, fields, parent) => {
    const entry = (id: string, over: Loose = {}): Loose => ({
      ...fields,
      id,
      name: 'Mine',
      updatedAt: 5,
      ...over,
    });
    const own = [entry('live'), entry('deleted', { deletedAt: 4 })];
    const wrap = (list: Loose[]) => (parent ? { [parent]: { [key]: list } } : { [key]: list });
    const base = device() as unknown as Record<string, Loose>;
    const current = device(parent ? { [parent]: { ...base[parent], [key]: own } } : { [key]: own });
    const saved = await restoreSettings(
      current,
      wrap([gone(own[0]!, at), gone(own[1]!, at), gone(entry('unknown'), at)]),
    );
    const from = (parent ? saved[parent as keyof typeof saved] : saved) as Loose;
    expect(from[key]).toEqual(own);
  });
});

it('keeps a pattern rule of the device that was deleted once and added again', async () => {
  const rule = (id: string, over: Loose = {}) => ({ id, pattern: 'a+', isRegex: true, ...over });
  const own = [rule('first', { deletedAt: 4 }), rule('again')];
  const view = device().globalViewSettings;
  const saved = await restoreSettings(
    device({ globalViewSettings: { ...view, proofreadRules: own } }),
    { globalViewSettings: { proofreadRules: [rule('again', { name: 'Theirs' })] } },
  );
  expect(saved.globalViewSettings.proofreadRules).toEqual([rule('again')]);
});

it('takes a live entry of the backup over a deleted one of the same id', async () => {
  const mine = { id: 'p', name: 'Mine', systemPrompt: 'x' };
  const saved = await restoreSettings(device({ translationPrompts: [mine] }), {
    translationPrompts: [gone(mine, NEWER), { ...mine, name: 'Theirs' }],
  });
  expect(saved.translationPrompts).toEqual([{ ...mine, name: 'Theirs' }]);
});

it('finds an entry that the device has under another id by its content', async () => {
  const mine = { id: '1', name: 'Mine', url: 'https://opds.home.example', contentId: 'same' };
  const saved = await restoreSettings(device({ opdsCatalogs: [mine] }), {
    opdsCatalogs: [gone({ ...mine, id: '2' }, NEWER)],
  });
  expect(saved.opdsCatalogs).toEqual([mine]);
});

describe('a config on disk for a book that is not in the library', () => {
  const path = `${HASH}/config.json`;
  const note = (id: string) => ({ id, type: 'annotation', cfi: 'c', note: id, updatedAt: 5 });
  const configOf = (page: number, id: string) =>
    JSON.stringify({ progress: [page, 10], location: id, updatedAt: 5, booknotes: [note(id)] });

  it.each([
    ['earlier', 2, 'mine'],
    ['later', 9, 'theirs'],
  ])('is merged with a backup that is at an %s position', async (_label, page, location) => {
    const { config } = await restoreLibrary(
      [bookRow(HASH)],
      { [path]: configOf(page, 'theirs') },
      { files: { [path]: configOf(5, 'mine') } },
    );
    expect(config()).toMatchObject({ progress: [Math.max(page, 5), 10], location });
    expect(config().booknotes).toEqual([note('mine'), note('theirs')]);
  });

  it('is replaced when it can’t be parsed', async () => {
    const { config } = await restoreLibrary(
      [bookRow(HASH)],
      { [path]: configOf(2, 'theirs') },
      { files: { [path]: '{' } },
    );
    expect(config()).toMatchObject({ location: 'theirs' });
  });
});

describe('an entry of the device that a backup does not list', () => {
  const LISTS: [string, Loose, string?][] = [
    ['opdsCatalogs', { url: 'https://opds.home.example/feed' }],
    ['absServers', { url: 'https://abs.home.example', accessToken: 'made-up' }],
    ['customTranslators', { type: 'openai-compatible', baseUrl: 'https://llm.home.example' }],
    ['customTTSServices', { baseUrl: 'https://voice.home.example' }],
    ['translationPrompts', { systemPrompt: 'Translate.' }],
    ['webSearches', { urlTemplate: 'https://search.home.example/%WORD%' }, 'dictionarySettings'],
    ['proofreadRules', { pattern: 'a', replacement: 'b', isRegex: false }, 'globalViewSettings'],
    ['proofreadRules', { pattern: 'a+', replacement: 'b', isRegex: true }, 'globalViewSettings'],
    ['customFonts', { path: 'mine/a.ttf', bundleDir: 'mine' }],
    ['customTextures', { path: 'mine/a.png', bundleDir: 'mine' }],
    ['customDictionaries', { bundleDir: 'mine', kind: 'mdict' }],
  ];

  it.each(LISTS)('stays in %s, also when the list is empty', async (key, fields, parent) => {
    const mine = { ...fields, id: 'mine', name: 'Mine' };
    const own = [mine, { ...mine, id: 'gone', deletedAt: 4 }];
    const wrap = (list: Loose[]) => (parent ? { [parent]: { [key]: list } } : { [key]: list });
    const base = device() as unknown as Record<string, Loose>;
    const current = device(parent ? { [parent]: { ...base[parent], [key]: own } } : { [key]: own });
    const saved = await restoreSettings(current, wrap([]));
    const from = (parent ? saved[parent as keyof typeof saved] : saved) as Loose;
    expect(from[key]).toEqual([mine]);
  });

  it('stays beside the entries that are added', async () => {
    const prompt = (id: string) => ({ id, name: id, systemPrompt: id });
    const current = device({ translationPrompts: [prompt('mine'), prompt('both')] });
    const both = { ...prompt('both'), name: 'Theirs' };
    const saved = await restoreSettings(current, { translationPrompts: [prompt('new'), both] });
    expect(saved.translationPrompts).toEqual([prompt('new'), both, prompt('mine')]);
  });
});
