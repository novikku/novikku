// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A catalogue on another host can name a file on Readest's servers. The app does
// not fetch it: not through the native downloader, which has no deny list of its
// own, and not through the proxy of a web build.

// The app's own strings are loaded over fetch, and asked for again for seconds when
// that fails, as it does here. A slow run would find them in a test's fake fetch.
vi.mock('i18next-http-backend', () => ({
  default: {
    type: 'backend',
    read: (_lng: string, _ns: string, done: (error: null, strings: object) => void) =>
      done(null, {}),
  },
}));

const platform = vi.hoisted(() => ({ tauri: true }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => platform.tauri,
  isWebAppPlatform: () => !platform.tauri,
}));
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  invoke,
  Channel: class {},
}));
const httpFetch = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: httpFetch }));

import { fetchWithAuth, getProxiedURL } from '@/app/opds/utils/opdsReq';
import { downloadFile } from '@/libs/storage';
import { syncSubscribedCatalogs } from '@/services/opds/autoDownload';
import { applyOPDSCover } from '@/services/opds/cover';
import { fetchFeedText } from '@/services/rss/feedClient';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';

const CATALOG = 'https://books.example.org/opds';
const READEST_FILE = 'https://cdn.readest.com/books/x.epub';
const REFUSED = /Readest's web site/;

const entry = (id: string, href: string, cover?: string) => `
  <entry><title>${id}</title><id>${id}</id><updated>2026-01-01T00:00:00Z</updated>
    <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="${href}"/>
    ${cover ? `<link rel="http://opds-spec.org/image" type="image/png" href="${cover}"/>` : ''}
  </entry>`;
const feed = (content: string) =>
  `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><id>a</id>${content}</feed>`;
const folder = (href: string) => `
  <entry><title>Folder</title><id>${href}</id><updated>2026-01-01T00:00:00Z</updated>
    <link rel="subsection" type="application/atom+xml;profile=opds-catalog" href="${href}"/>
  </entry>`;

const serve = (pages: Record<string, string>) =>
  httpFetch.mockImplementation(async (url: string) => {
    const response = new Response(pages[url] ?? '', { status: pages[url] ? 200 : 404 });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });

let imported = 0;
const appService = {
  resolveFilePath: async (path: string) => `/cache/${path}`,
  importBook: async () => ({ hash: `book-${++imported}`, title: 'A book' }) as Book,
  exists: async () => false,
  createDir: async () => {},
  copyFile: async () => {},
  deleteFile: async () => {},
  readFile: async () => new ArrayBuffer(1),
  writeFile: async () => {},
  computeCoverHash: async () => 'hash',
  generateCoverImageUrl: async () => 'blob:cover',
} as unknown as AppService;

const requested = () => [
  ...httpFetch.mock.calls.map(([url]) => String(url)),
  ...invoke.mock.calls
    .filter(([command]) => command === 'download_file')
    .map(([, args]) => (args as { url: string }).url),
];
const sync = () =>
  syncSubscribedCatalogs(
    [{ id: 'cat', name: 'Books', url: CATALOG, autoDownload: true }],
    appService,
    [],
  );

/** Whether an address is on a Readest host, or carries one in its query as a proxy's does. */
const namesReadest = (address: string): boolean => {
  if (!URL.canParse(address, 'http://localhost')) return false;
  const url = new URL(address, 'http://localhost');
  return (
    url.hostname === 'readest.com' ||
    url.hostname.endsWith('.readest.com') ||
    [...url.searchParams.values()].some((value) => /^https?:/i.test(value) && namesReadest(value))
  );
};

/** The requests of a fake `fetch` that name Readest, the ones through a proxy included. */
const toReadest = (fetch: { mock: { calls: unknown[][] } }) =>
  fetch.mock.calls.filter(([url]) => namesReadest(String(url)));

beforeEach(() => {
  platform.tauri = true;
  imported = 0;
  invoke.mockReset().mockResolvedValue({});
  httpFetch.mockReset();
});

describe('a subscribed catalogue', () => {
  it('downloads its other books and skips a file on Readest', async () => {
    serve({
      [CATALOG]: feed(
        entry('first', READEST_FILE) + entry('second', 'https://books.example.org/b.epub'),
      ),
    });
    const result = await sync();
    expect(requested()).toEqual([CATALOG, 'https://books.example.org/b.epub']);
    expect(result.newBooks).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });

  it('keeps a book whose cover is on Readest, without the cover', async () => {
    serve({
      [CATALOG]: feed(
        entry('first', 'https://books.example.org/a.epub', 'https://assets.readest.com/a.png'),
      ),
    });
    const result = await sync();
    expect(requested()).toEqual([CATALOG, 'https://books.example.org/a.epub']);
    expect(result.newBooks).toHaveLength(1);
    expect(result.newBooks[0]!.coverHash).toBeUndefined();
  });

  it('reads its other folders and skips one on Readest', async () => {
    const other = 'https://books.example.org/more';
    serve({
      [CATALOG]: feed(folder('https://web.readest.com/opds') + folder(other)),
      [other]: feed(entry('second', 'https://books.example.org/b.epub')),
    });
    const result = await sync();
    expect(requested()).toEqual([CATALOG, other, 'https://books.example.org/b.epub']);
    expect(result.newBooks).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });
});

describe('a cover on Readest', () => {
  it.each([true, false])('stays missing (native: %s)', async (tauri) => {
    platform.tauri = tauri;
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const book = { hash: 'a' } as Book;
    const coverUrl = 'https://assets.readest.com/a.png';
    expect(await applyOPDSCover({ appService, book, coverUrl })).toBe(false);
    expect([...requested(), ...toReadest(fetch)]).toEqual([]);
    expect(book.coverHash).toBeUndefined();
    vi.unstubAllGlobals();
  });
});

it('the download button and a cached cover do not reach the downloader', async () => {
  const download = (url: string) =>
    downloadFile({ appService, dst: '/cache/a', cfp: '', url, singleThreaded: true });
  await expect(download(READEST_FILE)).rejects.toThrow(REFUSED);
  expect(invoke).not.toHaveBeenCalled();
  await download('https://books.example.org/a.epub');
  expect(requested()).toEqual(['https://books.example.org/a.epub']);
});

describe('a web build', () => {
  const link = 'https://web.readest.com/opds';

  it('sends no link to Readest to its proxy', async () => {
    platform.tauri = false;
    const fetch = vi.fn(async (_url: string) => new Response(feed('')));
    vi.stubGlobal('fetch', fetch);
    expect(() => getProxiedURL(link)).toThrow(REFUSED);
    // The catalogue page and a feed.
    await expect(fetchWithAuth(link, '', '', true)).rejects.toThrow(REFUSED);
    await expect(fetchFeedText(link)).rejects.toThrow(REFUSED);
    expect(toReadest(fetch)).toEqual([]);
    expect(getProxiedURL('https://example.com/opds')).toContain('example.com');
    vi.unstubAllGlobals();
  });
});
