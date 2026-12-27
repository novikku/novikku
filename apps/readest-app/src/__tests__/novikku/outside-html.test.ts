import { describe, expect, it } from 'vitest';
import { getOPDSDescriptionHtml } from '@/app/opds/utils/opdsContent';
import { parseNoteMarkdown, sanitizeNoteHtml } from '@/app/reader/utils/noteMarkdown';
import { keepToItself } from '@/novikku/outsideHtml';
import { sanitizeHtml } from '@/utils/sanitize';

// Notes and book descriptions come from other people. Showing one makes no request,
// and it stays in its place.

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const FETCHING = '[src], [srcset], [poster], [background], [style], link, iframe, object, embed';
const show = (html: string) => {
  const box = document.createElement('div');
  box.innerHTML = html;
  return box;
};

describe.each([
  ['a note', sanitizeNoteHtml],
  ['a description', (html: string) => keepToItself(() => sanitizeHtml(html))],
])('%s', (_name, sanitize) => {
  it.each([
    '<img src="https://example.com/a.png">',
    '<img src="//example.com/a.png">',
    '<img src="/a.png" srcset="https://example.com/a.png 2x">',
    '<img src="data:text/html,x">',
    '<picture><source srcset="https://example.com/a.png"><img src="https://example.com/b.png"></picture>',
    '<table background="https://example.com/a.png"><tr><td background="https://example.com/a.png">x</td></tr></table>',
    '<video src="https://example.com/a.mp4" poster="https://example.com/a.png" autoplay></video>',
    '<audio src="https://example.com/a.mp3" autoplay></audio>',
    '<p style="background:url(https://example.com/a.png);position:fixed;inset:0">x</p>',
    '<math><mglyph src="https://example.com/a.png"></mglyph></math>',
  ])('makes no request: %s', (html) => {
    expect(show(sanitize(html)).querySelector(FETCHING)).toBeNull();
  });

  it('does not use the classes of the app', () => {
    const box = show(sanitize('<p class="fixed inset-0 z-50 bg-base-100">x</p>'));
    expect(box.querySelector('p')!.className).toBe('');
  });

  it('links to a picture of a web site, by its text or its site', () => {
    const box = show(
      sanitize(
        '<img src="https://example.com/a.png?b=1&c=2"><img alt="A <b>cat" src="https://example.com/c.png">',
      ),
    );
    const links = [...box.querySelectorAll('a')];
    expect(links.map((link) => [link.textContent, link.href, link.target, link.rel])).toEqual([
      [
        'Open image (example.com)',
        'https://example.com/a.png?b=1&c=2',
        '_blank',
        'noopener noreferrer',
      ],
      ['Open image (A <b>cat)', 'https://example.com/c.png', '_blank', 'noopener noreferrer'],
    ]);
  });

  it('keeps the link around a picture', () => {
    const box = show(
      sanitize(
        '<a href="https://example.com/page"><img alt="Cat" src="https://example.com/a.png"></a>',
      ),
    );
    expect(box.querySelectorAll('a')).toHaveLength(1);
    expect(box.querySelector('a')!.href).toBe('https://example.com/page');
    expect(box.textContent).toBe('Open image (Cat)');
  });

  it.each([
    ['https://example.com/a?b=1&c=2', 'https://example.com/a?b=1&c=2'],
    ['ht\ntps://example.com/', 'https://example.com/'],
    ['h\tttps://example.com/', 'https://example.com/'],
    [' HTTPS:\\\\example.com\\a', 'https://example.com/a'],
  ])('opens the link %j outside the app', (href, address) => {
    const box = show(sanitize('<a>x</a>'));
    const source = document.createElement('a');
    source.setAttribute('href', href);
    source.textContent = 'x';
    box.innerHTML = sanitize(source.outerHTML);
    const link = box.querySelector('a')!;
    expect(link.getAttribute('href')).toBe(address);
    expect(link.target).toBe('_blank');
  });

  it.each([
    '//example.com/',
    '/\\example.com/',
    '\\\\example.com/',
    '/library?url=https://example.com/a.epub',
    'library?url=http://192.168.1.1/a.epub',
    '?url=https://example.com/a.epub',
    'novikku://clip?url=https://example.com/',
    'file:///etc/hosts',
    'blob:https://example.com/1',
    'java\tscript:alert(1)',
    '',
  ])('takes the address %j out of a link', (href) => {
    const source = document.createElement('a');
    source.setAttribute('href', href);
    source.textContent = 'x';
    const link = show(sanitize(source.outerHTML)).querySelector('a')!;
    expect(link.hasAttribute('href')).toBe(false);
    expect(link.textContent).toBe('x');
  });

  it.each(['mailto:me@example.com', 'tel:+1234', '#note-1'])('keeps the link %s', (href) => {
    const link = show(sanitize(`<a href="${href}">x</a>`)).querySelector('a')!;
    expect(link.getAttribute('href')).toBe(href);
  });

  it('has no links but those', () => {
    const box = show(
      sanitize(
        `<img src="${PIXEL}" usemap="#m"><map name="m"><area shape="rect" coords="0,0,9,9" href="https://example.com/"></map>` +
          '<math href="https://example.com/"><mi href="https://example.com/" xlink:href="https://example.com/">x</mi><mtext href="/library?url=x">y</mtext></math>',
      ),
    );
    expect(
      [...box.querySelectorAll('*')].filter((node) => /href/.test(node.getAttributeNames().join())),
    ).toEqual([]);
  });

  it('opens a link outside the app', () => {
    const link = show(sanitize('<a href="https://example.com/">x</a>')).querySelector('a')!;
    expect([link.target, link.rel]).toEqual(['_blank', 'noopener noreferrer']);
  });

  it('shows a picture that is in the text', () => {
    expect(show(sanitize(`<img src="${PIXEL}">`)).querySelector('img')!.src).toBe(PIXEL);
  });
});

it('keeps a note in its place', () => {
  const box = show(
    sanitizeNoteHtml(
      '<dialog open>x</dialog><p popover>x</p><math><mpadded voffset="50em" lspace="-50em"><mi>x</mi></mpadded><mspace width="-50em"></mspace></math>',
    ),
  );
  expect(box.querySelector('[open], [popover], [voffset], [lspace], [width]')).toBeNull();
});

it('keeps what Markdown writes', () => {
  const box = show(
    parseNoteMarkdown('```js\n1\n```\n\n$x^2$\n\n$\\frac{$\n\n![Cat](https://example.com/a.png)'),
  );
  expect(box.querySelector('code.language-js')).not.toBeNull();
  expect(box.querySelector('.katex math msup')).not.toBeNull();
  expect(box.querySelector('.katex-error')!.className).toContain('text-error');
  expect(box.querySelector('a')!.textContent).toBe('Open image (Cat)');
});

it('leaves Readest’s sanitiser as it was for everything else', () => {
  keepToItself(() => sanitizeHtml('<p>x</p>'));
  expect(() =>
    keepToItself(() => {
      throw new Error('stop');
    }),
  ).toThrow('stop');
  const html = '<img class="a" src="https://example.com/a.png">';
  expect(sanitizeHtml(html)).toBe(html);
  // What is saved with a book from a catalogue keeps its picture; showing it does not.
  expect(getOPDSDescriptionHtml(html)).toBe(html);
});
