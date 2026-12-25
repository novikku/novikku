import { describe, expect, it } from 'vitest';
import { cleanBackupBooks } from '@/novikku/restoreLibrary';
import type { LeftOut } from '@/novikku/restoreValues';
import { buildFeedBookUrl } from '@/services/rss/feedBookUrl';
import type { Book } from '@/types/book';

// A backup can't add a feed on a private network. One the device has stays.

const feed = (address: string, named: string | undefined = address) =>
  ({
    hash: '0123456789abcdef0123456789abcdef',
    format: 'EPUB',
    title: 'A feed',
    author: '',
    url: buildFeedBookUrl(address),
    metadata: { title: 'A feed', author: '', language: '', ...(named && { feedUrl: named }) },
    createdAt: 1,
    updatedAt: 1,
  }) as unknown as Book;

const restore = (book: Book, own: Book[] = []) => {
  const leftOut = new Set<LeftOut>();
  return { books: cleanBackupBooks([structuredClone(book)], own, leftOut), leftOut: [...leftOut] };
};
const PRIVATE = 'http://192.168.1.5/feed';
const PUBLIC = 'https://example.com/feed';

it.each([
  ['the address it opens', feed(PRIVATE, '')],
  ['the address in its details', feed(PUBLIC, PRIVATE)],
  ['an odd way to write one', feed('http://[64:ff9b::c0a8:101]/feed')],
])('a new feed with a private address as %s is left out and named', (_name, book) => {
  expect(restore(book)).toEqual({ books: [], leftOut: ['privateFeeds'] });
});

// Asking for one turns it into text, whatever it is.
describe.each([
  [[PRIVATE]],
  [[PUBLIC]],
  [{ a: PRIVATE }],
  [2130706433],
])('the address %j', (odd) => {
  it('is not restored from what a feed opens', () => {
    expect(restore(feed(odd as never, ''))).toEqual({ books: [], leftOut: ['privateFeeds'] });
  });
  it('is not restored from the details of a feed', () => {
    expect(restore(feed(PUBLIC, odd as never))).toEqual({ books: [], leftOut: ['privateFeeds'] });
  });
});

it('a new public feed is restored', () => {
  expect(restore(feed(PUBLIC))).toEqual({ books: [feed(PUBLIC)], leftOut: [] });
});

it('a private feed the device has is untouched', () => {
  expect(restore(feed(PRIVATE), [feed(PRIVATE)])).toEqual({ books: [feed(PRIVATE)], leftOut: [] });
});
