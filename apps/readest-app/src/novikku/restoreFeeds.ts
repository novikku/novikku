import { parseFeedBookUrl } from '@/services/rss/feedBookUrl';
import { isPrivateAddress } from './privateAddress';
import { isObject, type LeftOut, type Loose } from './restoreValues';

const feedAddresses = (row: Loose): unknown[] => {
  const found: unknown[] = isObject(row['metadata']) ? [row['metadata']['feedUrl']] : [];
  const url = row['url'];
  if (typeof url === 'string' && url.startsWith('feed://')) {
    try {
      found.push(parseFeedBookUrl(url).feedUrl);
    } catch {
      // Names no feed, so it can't be opened either.
    }
  }
  return found.filter((address) => address !== undefined && address !== null && address !== '');
};

/**
 * Whether a restored row is a feed this device does not have, on a private network or
 * with an address that is no text: opening it would ask an address there that someone else may have chosen.
 */
export const isStrangePrivateFeed = (
  row: Loose,
  own: Loose | undefined,
  leftOut: Set<LeftOut>,
): boolean => {
  if (own) return false;
  // A list or a number would be read as text by the request.
  const left = feedAddresses(row).some(
    (address) => typeof address !== 'string' || isPrivateAddress(address),
  );
  if (left) leftOut.add('privateFeeds');
  return left;
};
