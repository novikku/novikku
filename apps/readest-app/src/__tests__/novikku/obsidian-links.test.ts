// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';
import { syncBookToVault, toVaultHighlights } from '@/services/obsidian/vaultSync';
import { READEST_WEB_BASE_URL } from '@/services/constants';
import { parseAnnotationDeepLink } from '@/utils/deeplink';
import type { Book, BookNote } from '@/types/book';
import type { AppService } from '@/types/system';

// The links Novikku writes into Obsidian notes open the app: the web address
// Readest used leads nowhere for Novikku.

const FOLDER = '/vault/Novikku';
const book = { hash: 'h1', title: 'Dune', author: 'Frank Herbert' } as Book;
const CFI = 'epubcfi(/6/4!/4/2,/1:0,/1:5)';
const ENCODED_CFI = 'epubcfi%28%2F6%2F4!%2F4%2F2%2C%2F1%3A0%2C%2F1%3A5%29';
const appLink = (id: string) => `novikku://book/h1/annotation/${id}?cfi=${ENCODED_CFI}`;
const oldLink = (base: string, id: string) =>
  `${base}/o/book/h1/annotation/${id}?cfi=${ENCODED_CFI}`;

const note = (id: string, patch: Partial<BookNote> = {}): BookNote =>
  ({
    id,
    type: 'annotation',
    cfi: CFI,
    text: `${id} text`,
    note: '',
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  }) as BookNote;

const highlights = (...notes: BookNote[]) => toVaultHighlights('h1', notes, () => 'One');

const fakeVault = () => {
  const files = new Map<string, string>();
  const key = (path: string, base: string) => `${base}:${path}`;
  const appService = {
    exists: async (path: string, base: string) => files.has(key(path, base)),
    readFile: async (path: string, base: string) => {
      const text = files.get(key(path, base));
      if (text === undefined) throw new Error(`missing ${path}`);
      return text;
    },
    writeFile: async (path: string, base: string, text: string) => {
      files.set(key(path, base), text);
    },
    readDirectory: async (folder: string) =>
      [...files.keys()]
        .filter((name) => name.startsWith(`None:${folder}/`))
        .map((name) => ({ path: name.slice(`None:${folder}/`.length), size: 0 })),
    createDir: async () => {},
    copyFile: async () => {},
  } as unknown as AppService;
  const vaultFiles = () => [...files.keys()].filter((name) => name.startsWith('None:'));
  return { appService, files, vaultFiles };
};

const sync = (appService: AppService, list: ReturnType<typeof highlights>) =>
  syncBookToVault(appService, FOLDER, book, undefined, list);

describe('Obsidian note links', () => {
  test('a synced highlight links to the app', async () => {
    const { appService, files } = fakeVault();

    await sync(appService, highlights(note('a1')));

    const text = files.get(`None:${FOLDER}/Dune.md`)!;
    expect(text).toContain(`> [!quote|yellow] [One](${appLink('a1')})`);
    expect(text).not.toContain('https://');
    expect(parseAnnotationDeepLink(appLink('a1'))).toEqual({
      bookHash: 'h1',
      noteId: 'a1',
      cfi: CFI,
    });
  });

  test.each([
    'https://web.readest.com',
    'https://web.novikku.invalid',
  ])('a note synced before with %s links is updated in place', async (base) => {
    const { appService, files, vaultFiles } = fakeVault();
    const withOldLinks = (...notes: BookNote[]) =>
      highlights(...notes).map((h) => ({ ...h, url: oldLink(base, h.id) }));
    // What the earlier version left behind: two blocks this device wrote...
    await sync(appService, withOldLinks(note('mine'), note('edited')));
    // ...one of which the user then edited, plus one another device wrote.
    const other = fakeVault();
    await sync(other.appService, withOldLinks(note('theirs')));
    const otherText = other.files.get(`None:${FOLDER}/Dune.md`)!;
    const theirs = otherText.slice(otherText.indexOf('> [!quote'));
    const before = files.get(`None:${FOLDER}/Dune.md`)!;
    // The user also renamed the note.
    files.delete(`None:${FOLDER}/Dune.md`);
    files.set(
      `None:${FOLDER}/My Dune.md`,
      `${before.replace('> edited text', '> edited text, my way')}\n${theirs}`,
    );

    const all = highlights(note('mine'), note('edited'), note('theirs'));
    const changed = await sync(appService, all);

    expect(vaultFiles()).toEqual([`None:${FOLDER}/My Dune.md`]);
    const text = files.get(`None:${FOLDER}/My Dune.md`)!;
    for (const id of ['mine', 'edited', 'theirs']) {
      expect(text.split(`^rd-${id}`)).toHaveLength(2);
    }
    expect(text).toContain(`](${appLink('mine')})`);
    expect(text).not.toContain(oldLink(base, 'mine'));
    expect(text).toContain(`](${oldLink(base, 'edited')})`);
    expect(text).toContain(`](${appLink('theirs')})`);
    expect(changed).toBe(2);
    expect(await sync(appService, all)).toBe(0);
  });
});

// A second device on a shared vault, or one that lost its app data, has no
// record of the blocks: it has to adopt them or they are never updated again.
describe.each([
  'https://web.readest.com',
  'https://web.novikku.invalid',
])('blocks with %s links this device has no record of', (base) => {
  const FILE = `None:${FOLDER}/Dune.md`;
  const header = (link: string, day = ' · 1970-01-01') => `> [!quote|yellow] [One](${link})${day}`;
  const block = (id: string, link: string, text = `${id} text`, day?: string) =>
    `${header(link, day)}\n> ${text}\n\n^rd-${id}\n`;
  const vaultWith = (...blocks: string[]) => {
    const vault = fakeVault();
    vault.files.set(FILE, `---\nreadest_book_id: h1\n---\n\n# Highlights\n\n${blocks.join('\n')}`);
    return vault;
  };
  const made = new Date(1970, 0, 1, 12).getTime();
  const mine = (patch: Partial<BookNote> = {}) => note('a1', { createdAt: made, ...patch });

  test.each([
    ['dated', ' · 1970-01-01'],
    ['undated', ''],
  ])('a %s one is adopted, then follows note edits and deletions', async (_, day) => {
    const { appService, files, vaultFiles } = vaultWith(
      block('a1', oldLink(base, 'a1'), 'a1 text', day),
    );

    const changed = await sync(appService, highlights(mine()));
    const adopted = files.get(FILE)!;
    expect(adopted).toContain(header(appLink('a1')));
    expect(adopted).not.toContain(base);
    expect(changed).toBe(1);
    expect(await sync(appService, highlights(mine()))).toBe(0);
    expect(files.get(FILE)).toBe(adopted);

    await sync(appService, highlights(mine({ note: 'a thought' })));
    expect(files.get(FILE)).toContain('> > a thought');
    expect(files.get(FILE)!.split('^rd-a1')).toHaveLength(2);

    await sync(appService, highlights(mine({ deletedAt: 1 })));
    expect(files.get(FILE)).not.toContain('^rd-a1');
    expect(vaultFiles()).toEqual([FILE]);
  });

  test.each([
    ['the user also edited', block('a1', oldLink(base, 'a1'), 'a1 text, my way')],
    ['linking to another annotation', block('a1', oldLink(base, 'a2'))],
    ['linking to another book', block('a1', oldLink(base, 'a1').replace('/book/h1/', '/book/h2/'))],
    ['linking to another place', block('a1', oldLink(base, 'a1').replace('1%3A5', '1%3A9'))],
    ['linking to another site', block('a1', oldLink('https://example.com', 'a1'))],
    ['with a parameter added to the link', block('a1', `${oldLink(base, 'a1')}&utm=mine`)],
    ['with a second cfi in the link', block('a1', `${oldLink(base, 'a1')}&cfi=mine`)],
    ['with an anchor added to the link', block('a1', `${oldLink(base, 'a1')}#my-anchor`)],
    [
      'with a detour in the link path',
      block('a1', oldLink(base, 'a1').replace('/book/h1/', '/book/zz/../h1/')),
    ],
    ['with the link encoding rewritten', block('a1', oldLink(base, 'a1').replace(/%3A/g, '%3a'))],
    // The sync never wrote the flat form into a vault: the user did.
    [
      'with a flat link',
      block('a1', oldLink(base, 'a1').replace('book/h1/annotation', 'annotation/h1')),
    ],
  ])('one %s is left alone', async (_, old) => {
    // The block beside it is adoptable, so the sync does run over this note.
    const { appService, files, vaultFiles } = vaultWith(old, block('b1', oldLink(base, 'b1')));
    const all = highlights(mine(), note('b1', { createdAt: made }));

    const changed = await sync(appService, all);
    const text = files.get(FILE)!;
    expect(text).toContain(`](${appLink('b1')})`);
    expect(text).toContain(old);
    expect(changed).toBe(1);
    expect(text.split('^rd-a1')).toHaveLength(2);
    expect(await sync(appService, all)).toBe(0);
    expect(vaultFiles()).toEqual([FILE]);
  });
});

// Old notes, exports and synced pages hold each of these: none may stop opening.
describe('annotation links Novikku still opens', () => {
  test.each([
    'novikku://book/h1/annotation/n1',
    'novikku://annotation/h1/n1',
    'https://web.readest.com/o/book/h1/annotation/n1',
    'https://web.readest.com/o/annotation/h1/n1',
    `${READEST_WEB_BASE_URL}/o/book/h1/annotation/n1`,
    `${READEST_WEB_BASE_URL}/o/annotation/h1/n1`,
  ])('%s', (url) => {
    expect(parseAnnotationDeepLink(`${url}?cfi=${ENCODED_CFI}`)).toEqual({
      bookHash: 'h1',
      noteId: 'n1',
      cfi: CFI,
    });
  });
});
