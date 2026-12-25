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
