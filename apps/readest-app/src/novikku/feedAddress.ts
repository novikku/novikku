import type { ClientOptions } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';
import { isPrivateAddress } from './privateAddress';
import { assertNotReadestLink } from './readestHosts';

type Fetch = (url: string, init: RequestInit & ClientOptions) => Promise<Response>;

/**
 * Stops before a request for a feed or an article that `first` led to. A feed on the
 * user's own network works, and may lead to others there; a public one may not.
 */
export const assertFeedAddress = (url: string, first: string): void => {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'http:' && protocol !== 'https:') throw new Error(`Blocked scheme: ${protocol}`);
  if (isPrivateAddress(url) && !isPrivateAddress(first)) {
    throw new Error(`Blocked host: ${hostname}`);
  }
  assertNotReadestLink(url);
};

/**
 * For `tlsFetch`, which asks again for each redirect. On the web the address is the
 * proxy's, which has a guard of its own.
 */
export const feedHops =
  (fetch: Fetch, first: string): Fetch =>
  async (url, init) => {
    if (isTauriAppPlatform()) assertFeedAddress(url, first);
    return fetch(url, init);
  };
