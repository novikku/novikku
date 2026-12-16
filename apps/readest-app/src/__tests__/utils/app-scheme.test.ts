import { describe, expect, test } from 'vitest';
import {
  buildAnnotationAppUrl,
  buildBookAppLink,
  parseAnnotationDeepLink,
  parseBookDeepLink,
  parseDeviceLinkDeepLink,
  parseWidgetEditShelfDeepLink,
  parseWidgetGroupDeepLink,
} from '@/utils/deeplink';
import { parseShareDeepLink } from '@/utils/share';

const TOKEN = 'A'.repeat(22);

// Novikku creates novikku:// links. It still opens readest:// ones, which
// Readest's web pages (share, reader sign-in, annotations) hand to the app.
describe('app link schemes', () => {
  test.each(['novikku', 'readest'])('opens %s:// links', (scheme) => {
    expect(parseBookDeepLink(`${scheme}://book/abc`)).toEqual({ bookHash: 'abc' });
    expect(parseAnnotationDeepLink(`${scheme}://book/abc/annotation/n1`)).toEqual({
      bookHash: 'abc',
      noteId: 'n1',
    });
    expect(parseShareDeepLink(`${scheme}://share/${TOKEN}`)).toEqual({ token: TOKEN });
    expect(parseDeviceLinkDeepLink(`${scheme}://link?code=X1`)).toEqual({ code: 'X1' });
    expect(parseWidgetGroupDeepLink(`${scheme}://widget-group/series/s1`)).toEqual({
      groupBy: 'series',
      groupId: 's1',
    });
    expect(parseWidgetEditShelfDeepLink(`${scheme}://widget-edit-shelf/s1`)).toEqual({
      shelfId: 's1',
    });
  });

  test('rejects other schemes', () => {
    expect(parseBookDeepLink('other://book/abc')).toBeNull();
    expect(parseShareDeepLink(`other://share/${TOKEN}`)).toBeNull();
    expect(parseDeviceLinkDeepLink('other://link?code=X1')).toBeNull();
  });

  test('creates novikku:// links', () => {
    expect(buildBookAppLink('abc')).toBe('novikku://book/abc');
    expect(buildAnnotationAppUrl({ bookHash: 'abc', noteId: 'n1' })).toBe(
      'novikku://book/abc/annotation/n1',
    );
  });
});
