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
  it.each([
    'http://192.168.1.1/feed',
    'http://127.0.0.1:8080/',
    'http://nas.local/rss',
    'file:///a',
  ])('is not asked for at %s', async (url) => {
    await expect(fetchFeedText(url)).rejects.toThrow(/Blocked/);
    expect(requested()).toEqual([]);
  });

  it('is not asked for at a private address that a page names', async () => {
    const page =
      '<!doctype html><link rel="alternate" type="application/rss+xml" href="http://10.0.0.1/feed">';
    httpFetch.mockImplementation(async () => new Response(page));
    await expect(fetchAndParseFeed('https://example.com/')).rejects.toThrow(/Blocked/);
    expect(requested()).toEqual(['https://example.com/']);
  });
});
