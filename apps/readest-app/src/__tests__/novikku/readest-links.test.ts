// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A link to Readest's web site that reaches the app is not fetched: not the kinds
// Readest's own code recognises, and not one it takes for an article.

// The app's own strings are loaded over fetch, and asked for again for seconds when
// that fails, as it does here. A slow run would find them in a test's fake fetch.
vi.mock('i18next-http-backend', () => ({
  default: {
    type: 'backend',
    read: (_lng: string, _ns: string, done: (error: null, strings: object) => void) =>
      done(null, {}),
  },
}));

const invoke = vi.hoisted(() => vi.fn());
const convert = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
const httpFetch = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: httpFetch }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));
vi.mock('@/context/EnvContext', () => {
  const env = { appService: {}, envConfig: {} };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/services/send/clipOptions', () => ({ getClipOptions: () => ({}) }));
vi.mock('@/services/send/conversion/conversionWorker', () => ({
  convertToEpubWithWorker: convert,
}));

import { useClipUrlIngress } from '@/hooks/useClipUrlIngress';
import { useOutsideClips } from '@/novikku/outsideClips';
import { isReadestLink } from '@/novikku/readestHosts';
import { assertNovelUrlAllowed } from '@/services/novel/renderNovelPage';
import { openFeedArticle, type OpenFeedArticleParams } from '@/services/rss/articleIngest';
import { fetchAndParseFeed, fetchFeedText } from '@/services/rss/feedClient';
import { assertFetchAllowed } from '@/services/rss/feedGuardedFetch';
import { WebAppService } from '@/services/webAppService';
import { openWebBrowser } from '@/services/webBrowser/webBrowser';
import type { WebBrowserOptions } from '@/services/webBrowser/webBrowserOptions';
import { eventDispatcher } from '@/utils/event';

const READEST = [
  'https://web.readest.com/o/book/abc/annotation/def?cfi=epubcfi(/6/2)',
  'https://web.readest.com/s/abcdefghijklmnopqrstuv',
  'https://web.readest.com/link?code=ABCD',
  'https://web.readest.com/o/book/abc',
  'https://web.readest.com/',
  'https://web.readest.com/some/other/page',
  'http://web.readest.com/reader/abc',
  'HTTPS://WEB.READEST.COM/reader/abc',
  'https://web.readest.com./reader/abc',
  'https://web.readest.com:443/reader/abc',
  'https://user@web.readest.com/reader/abc',
  'https://readest.com/blog',
];
const OTHERS = [
  'https://example.com/article',
  'https://example.com/?u=https://web.readest.com/s/abc',
  'https://web.readest.com.example.com/article',
  'https://notreadest.com/article',
];

// The user says yes to every link from outside (`outside-clip.test.tsx` asks).
useOutsideClips.subscribe(({ waiting }) => waiting[0]?.answer(true));

type Pending = { __readestOnShareExtensionPending: (saves: { url: string }[]) => boolean };
const toasts: { type: string; message: string }[] = [];
eventDispatcher.on('toast', (event: CustomEvent) => {
  toasts.push(event.detail);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  invoke.mockReset().mockRejectedValue(new Error('stub'));
  convert.mockReset();
  toasts.length = 0;
});

describe('isReadestLink', () => {
  it.each(READEST)('knows %s', (url) => expect(isReadestLink(url)).toBe(true));
  it.each([...OTHERS, 'novikku://book/abc', 'not a link', ''])('is not fooled by %s', (url) =>
    expect(isReadestLink(url)).toBe(false));
});

describe('the article clipper', () => {
  const ROUTES: [string, (url: string) => Promise<unknown> | unknown][] = [
    ['another app', (url) => eventDispatcher.dispatch('app-incoming-url', { urls: [url] })],
    [
      'a clip link',
      (url) =>
        eventDispatcher.dispatch('app-incoming-url', {
          urls: [`novikku://clip?url=${encodeURIComponent(url)}`],
        }),
    ],
    [
      'the iOS share sheet',
      (url) =>
        (window as unknown as Pending).__readestOnShareExtensionPending([{ url }]) &&
        Promise.resolve(),
    ],
  ];

  describe.each(ROUTES)('from %s', (_name, send) => {
    it.each(READEST)('leaves %s alone', async (url) => {
      const { unmount } = renderHook(() => useClipUrlIngress());
      await send(url);
      await settle();
      expect(invoke).not.toHaveBeenCalled();
      expect(convert).not.toHaveBeenCalled();
      unmount();
    });

    it.each(OTHERS)('clips %s', async (url) => {
      const { unmount } = renderHook(() => useClipUrlIngress());
      await send(url);
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('clip_url', expect.objectContaining({ url })),
      );
      unmount();
    });
  });

  it('says so, unless the link opens a book', async () => {
    const { unmount } = renderHook(() => useClipUrlIngress());
    await eventDispatcher.dispatch('app-incoming-url', {
      urls: ['https://web.readest.com/o/book/abc'],
    });
    await settle();
    expect(toasts).toEqual([]);
    await eventDispatcher.dispatch('app-incoming-url', { urls: ['https://web.readest.com/x'] });
    await settle();
    expect(toasts.map(({ type, message }) => [type, message])).toEqual([
      ['error', 'Could not fetch this page'],
    ]);
    unmount();
  });
});

describe('a link typed or pasted', () => {
  const link = 'https://web.readest.com/o/book/abc';

  it('is not opened in the app browser', async () => {
    invoke.mockResolvedValue(null);
    await expect(openWebBrowser(link, {} as WebBrowserOptions)).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
    await openWebBrowser('https://example.com/', {} as WebBrowserOptions);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('is not imported as a web novel', () => {
    expect(() => assertNovelUrlAllowed(link)).toThrow();
    expect(() => assertNovelUrlAllowed('https://example.com/novel')).not.toThrow();
  });

  it('is not fetched as a feed', async () => {
    httpFetch.mockReset().mockImplementation(async () => new Response('<rss/>'));
    await expect(fetchFeedText(link)).rejects.toThrow(/Readest's web site/);
    expect(httpFetch).not.toHaveBeenCalled();
    await fetchFeedText('https://example.com/feed');
    expect(httpFetch).toHaveBeenCalledTimes(1);
  });

  it('is not fetched as a feed that another page names', async () => {
    const page = `<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="${link}"></head></html>`;
    httpFetch.mockReset().mockImplementation(async () => new Response(page));
    await expect(fetchAndParseFeed('https://example.com/')).rejects.toThrow(/Readest's web site/);
    expect(httpFetch.mock.calls.map(([url]) => url)).toEqual(['https://example.com/']);
  });

  it('is not fetched as an article of a feed', () => {
    expect(() => assertFetchAllowed(link)).toThrow();
    expect(() => assertFetchAllowed('https://example.com/feed')).not.toThrow();
  });

  it('is not imported as a book by the web app', async () => {
    const fetch = vi.fn(async (_url: string) => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const requests = (host: string) => fetch.mock.calls.filter(([url]) => url.includes(host));
    const app = new WebAppService();
    await expect(app.openFile(link, 'None')).rejects.toThrow(/Readest's web site/);
    expect(requests('readest.com')).toEqual([]);
    await app.openFile('https://example.com/a.epub', 'None').catch(() => {});
    expect(requests('example.com')).not.toEqual([]);
    vi.unstubAllGlobals();
  });

  it('is not clipped as an article of a feed', async () => {
    const clip = vi.fn(async () => '<html></html>');
    const params = { item: { link }, feed: { title: 'A feed' }, translate: String, clip };
    await expect(openFeedArticle(params as unknown as OpenFeedArticleParams)).rejects.toThrow();
    expect(clip).not.toHaveBeenCalled();
  });
});
