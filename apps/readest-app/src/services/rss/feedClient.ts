import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { getProxiedURL, needsProxy } from '@/app/opds/utils/opdsReq';
import { isTauriAppPlatform } from '@/services/environment';
import { parseFeed } from './feedParser';
import { discoverFeedUrls } from './feedDiscovery';
import type { ParsedFeed } from '@/types/rss';
import { assertFeedAddress, feedHops } from '@/novikku/feedAddress';
import { tlsFetch } from '@/utils/tls';

// NVK -->
// export async function fetchFeedText(url: string): Promise<string> {
/** `first`: the page that named this feed, when the user did not. */
export async function fetchFeedText(url: string, first = url): Promise<string> {
  assertFeedAddress(url, first);
  // NVK <--
  const doFetch = isTauriAppPlatform() ? tauriFetch : window.fetch;
  const target = !isTauriAppPlatform() && needsProxy(url) ? getProxiedURL(url) : url;
  // A same-origin feed is fetched directly; keep it out of the service worker cache.
  // NVK -->
  // const res = await doFetch(target, {
  //   method: 'GET',
  //   cache: target === url ? 'no-store' : 'default',
  // });
  const res = await tlsFetch(
    feedHops(doFetch, first),
    target,
    { method: 'GET', cache: target === url ? 'no-store' : 'default' },
    false,
  );
  // NVK <--
  if (!res.ok) throw new Error(`Failed to fetch feed: ${res.status} ${res.statusText}`);
  return res.text();
}

const looksLikeHtml = (body: string): boolean => {
  const t = body.replace(/^﻿/, '').trimStart().toLowerCase();
  return t.startsWith('<!doctype html') || t.startsWith('<html');
};

export async function fetchAndParseFeed(url: string): Promise<ParsedFeed> {
  const body = await fetchFeedText(url);
  try {
    return parseFeed(body, url);
  } catch (err) {
    if (looksLikeHtml(body)) {
      const [discovered] = discoverFeedUrls(body, url);
      // NVK -->
      // if (discovered) return parseFeed(await fetchFeedText(discovered), discovered);
      if (discovered) return parseFeed(await fetchFeedText(discovered, url), discovered);
      // NVK <--
    }
    throw err;
  }
}
