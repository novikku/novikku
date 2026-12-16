import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import Wordmark from '@/components/Wordmark';

// Chromium reads the unprefixed `mask` only from 120 on. An older WebView that
// misses the prefixed one paints the wordmark as a solid bar.
it('masks the wordmark for older WebViews too', () => {
  const html = renderToStaticMarkup(<Wordmark />);
  expect(html).toContain('-webkit-mask:url(/wordmark.svg)');
  expect(html).toContain(';mask:url(/wordmark.svg)');
});
