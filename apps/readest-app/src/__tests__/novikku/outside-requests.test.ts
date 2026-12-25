import { beforeEach, describe, expect, it, vi } from 'vitest';

// Addresses that a catalogue, an audiobook server or a feed names: what is asked for
// and what is refused before a request.

const httpFetch = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: httpFetch }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
  isWebAppPlatform: () => false,
}));

import { probeAuth } from '@/app/opds/utils/opdsReq';
import { buildOpdsAudioUrl } from '@/services/opds/audioStream';
import { fetchAndParseFeed, fetchFeedText } from '@/services/rss/feedClient';
import { guardedFetchText } from '@/services/rss/feedGuardedFetch';
import { refreshFeedManifest } from '@/services/rss/feedReader';
import type { FileSystem } from '@/types/system';
import { buildAbsMediaUrl } from '@/utils/audiobook';
import { tlsFetch } from '@/utils/tls';

const READEST = 'https://web.readest.com/opds/track.mp3';
const REFUSED = /Readest's web site/;
const requested = () => httpFetch.mock.calls.map(([url]) => url);

beforeEach(() => {
  httpFetch.mockReset().mockImplementation(async () => new Response('<rss/>'));
});

describe('a catalogue that names a Readest address', () => {
  it('does not get its audio played', () => {
    expect(() => buildOpdsAudioUrl(READEST)).toThrow(REFUSED);
    expect(buildOpdsAudioUrl('https://example.com/a.mp3')).toBe('https://example.com/a.mp3');
  });

  it('does not get a sign-in request sent there', async () => {
    await expect(probeAuth(READEST, 'user', 'password')).rejects.toThrow(REFUSED);
    expect(requested()).toEqual([]);
    await probeAuth('https://example.com/opds', 'user', 'password');
    expect(requested()).toEqual(['https://example.com/opds']);
  });

  it('does not get there by a redirect', async () => {
    httpFetch.mockImplementation(
      async () => new Response(null, { status: 302, headers: { Location: READEST } }),
    );
    await expect(tlsFetch(httpFetch, 'https://example.com/a', {}, false)).rejects.toThrow(REFUSED);
    expect(requested()).toEqual(['https://example.com/a']);
  });
});

describe('the media address of an Audiobookshelf server', () => {
  const media = (url: string, path: string) =>
    buildAbsMediaUrl({ url, accessToken: 'TOKEN' }, path);

  it.each([
    '@other.example/a.mp3',
    '.other.example/a.mp3',
    ':8443/a.mp3',
    ':x@other.example/a.mp3',
    'https://other.example/a.mp3',
  ])('is refused when the server names %s', (path) => {
    expect(() => media('https://abs.example', path)).toThrow(/outside itself/);
  });

  it.each([
    ['https://abs.example/', '/api/items/1/file/2', 'https://abs.example/api/items/1/file/2'],
    ['http://192.168.1.5:13378', '/s/item/1/a b.mp3', 'http://192.168.1.5:13378/s/item/1/a b.mp3'],
    ['https://home.example/abs', '/api/1', 'https://home.example/abs/api/1'],
    ['https://abs.example', '//other.example/a', 'https://abs.example//other.example/a'],
  ])('is on the server: %s with %s', (url, path, address) => {
    expect(media(url, path)).toBe(`${address}?token=TOKEN`);
  });
});

describe('a feed', () => {
  const PRIVATE = 'http://192.168.1.5/feed';
  const PUBLIC = 'https://example.com/feed';
  const FEED =
    '<rss version="2.0"><channel><title>A feed</title><item><title>One</title><link>https://example.com/1</link></item></channel></rss>';
  const answers = (by: Record<string, string>) =>
    httpFetch.mockImplementation(async (url: string) =>
      by[url]!.startsWith('<')
        ? new Response(by[url])
        : new Response(null, { status: 302, headers: { Location: by[url]! } }),
    );
  const page = (href: string) =>
    `<!doctype html><link rel="alternate" type="application/rss+xml" href="${href}">`;

  it('of the user works on their own network', async () => {
    answers({ [PRIVATE]: FEED });
    expect((await fetchAndParseFeed(PRIVATE)).title).toBe('A feed');
  });

  it('on their own network may lead to another place there', async () => {
    answers({ [PRIVATE]: 'http://nas.local/rss', 'http://nas.local/rss': FEED });
    expect((await fetchAndParseFeed(PRIVATE)).title).toBe('A feed');
  });

  it.each([
    'http://192.168.1.1/',
    'http://localhost:8080/',
    'http://[64:ff9b::a00:1]/',
    'https://web.readest.com/x',
  ])('of a public site is not followed to %s', async (location) => {
    for (const fetchText of [fetchFeedText, guardedFetchText]) {
      httpFetch.mockClear();
      answers({ [PUBLIC]: location, [location]: FEED });
      await expect(fetchText(PUBLIC)).rejects.toThrow(/Blocked host|Readest's web site/);
      expect(requested()).toEqual([PUBLIC]);
    }
  });

  it('is followed to another public site', async () => {
    answers({ [PUBLIC]: 'https://feeds.example.net/a', 'https://feeds.example.net/a': FEED });
    expect(await fetchFeedText(PUBLIC)).toBe(FEED);
    expect(await guardedFetchText(PUBLIC)).toBe(FEED);
  });

  it('is not asked for at a private address that a public page names', async () => {
    answers({ [PUBLIC]: page('http://10.0.0.1/feed') });
    await expect(fetchAndParseFeed(PUBLIC)).rejects.toThrow(/Blocked host/);
    expect(requested()).toEqual([PUBLIC]);
  });

  it('is asked for at the address that a page on the same network names', async () => {
    answers({ [PRIVATE]: page('http://192.168.1.5/rss'), 'http://192.168.1.5/rss': FEED });
    expect((await fetchAndParseFeed(PRIVATE)).title).toBe('A feed');
  });

  describe('its articles', () => {
    const ARTICLE = 'http://192.168.1.5/articles/1';
    const TEXT = `<!doctype html><html><body><article><p>${'The text of the article. '.repeat(40)}</p></article></body></html>`;
    /** Opens the feed at `address`, whose one entry links to `link`. */
    const read = async (address: string, link: string) => {
      const files = new Map<string, unknown>();
      const fs = {
        exists: async (path: string) => files.has(path),
        createDir: async () => {},
        readFile: async (path: string) => {
          if (!files.has(path)) throw new Error('no such file');
          return files.get(path);
        },
        writeFile: async (path: string, _base: string, content: unknown) => {
          files.set(path, content);
        },
      } as unknown as FileSystem;
      answers({
        [address]: `<rss version="2.0"><channel><title>A feed</title><item><title>One</title><link>${link}</link></item></channel></rss>`,
        [link]: TEXT,
      });
      await refreshFeedManifest(fs, 'hash', address, 'A feed');
      return JSON.stringify([...files]).includes('The text of the article.');
    };

    it('are loaded from the network of a feed there', async () => {
      expect(await read(PRIVATE, ARTICLE)).toBe(true);
      expect(await read(PRIVATE, 'https://example.com/1')).toBe(true);
    });

    it('are not loaded from a private address that a public feed names', async () => {
      expect(await read(PUBLIC, 'https://example.com/1')).toBe(true);
      httpFetch.mockClear();
      expect(await read(PUBLIC, ARTICLE)).toBe(false);
      expect(requested()).toEqual([PUBLIC]);
    });
  });

  it('is only asked for over http', async () => {
    await expect(fetchFeedText('file:///a')).rejects.toThrow(/Blocked scheme/);
    expect(requested()).toEqual([]);
  });
});
