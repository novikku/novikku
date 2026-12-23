// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { NotionClient, type NotionSyncStoreLike } from '@/services/notion/NotionClient';
import type { BookNote } from '@/types/book';
import type { NotionSettings } from '@/types/settings';

vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => false }));
vi.mock('@/utils/access', () => ({ getAccessToken: async () => 'token' }));

const TARGET_ID = '1234567890abcdef1234567890abcdef';
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

/** Syncs one note of `book-hash` from a device that has synced nothing before. */
const syncWithPageMarked = async (marker: string) => {
  const created: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = input.split('?')[0]!;
      if (path.endsWith('/query')) return json({ results: [{ id: 'page' }], has_more: false });
      if (path.endsWith('/pages')) {
        created.push(path);
        return json({ id: 'second-page' });
      }
      if (init?.method === 'PATCH') {
        const { children } = JSON.parse(init.body as string) as { children: unknown[] };
        return json({ results: children.map((_, i) => ({ id: `new-${i}` })) });
      }
      const text = { type: 'text', text: { content: 'Synced', link: { url: marker } } };
      const block = { id: 'marker', type: 'paragraph', paragraph: { rich_text: [text] } };
      return json({ results: [block], has_more: false });
    }),
  );
  const setPageMapping = vi.fn(async () => {});
  const store: NotionSyncStoreLike = {
    getPageMapping: async () => null,
    setPageMapping,
    clearBookMappings: async () => {},
    getNoteMapping: async () => null,
    setNoteMapping: async () => {},
  };
  const settings = { enabled: true, accessToken: 'secret', databaseId: TARGET_ID, lastSyncedAt: 0 };
  const note = { id: 'n1', type: 'annotation', cfi: 'epubcfi(/6/2!/4)', text: 'Text', note: '' };
  const result = await new NotionClient(settings as NotionSettings, store).syncBookNotes(
    'book-hash',
    'Book',
    [{ ...note, createdAt: 1, updatedAt: 1 } as BookNote],
    () => 'Chapter',
  );
  expect(result).toMatchObject({ success: true, inserted: 1 });
  return { created, setPageMapping };
};

it.each([
  ['Readest or an earlier build', 'https://web.readest.com/reader/book-hash'],
  ['an older Readest', 'https://readest.com/notion-sync/book/book-hash'],
  ['this build', 'https://web.novikku.invalid/reader/book-hash'],
])('adds to the page that %s made', async (_by, marker) => {
  const { created, setPageMapping } = await syncWithPageMarked(marker);
  expect(created).toEqual([]);
  expect(setPageMapping).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'page' }));
});

it("makes its own page beside another book's", async () => {
  const { created } = await syncWithPageMarked('https://web.readest.com/reader/other-book');
  expect(created).toHaveLength(1);
});
