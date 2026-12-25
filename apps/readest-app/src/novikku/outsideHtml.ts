import DOMPurify from 'dompurify';
import { translateNvk } from './i18nNamespace';
import { stubNvkTranslation as _nvk } from './i18nStub';

const OPEN_IMAGE = _nvk('Open image');

const isPicture = (src: string) => /^data:image\//i.test(src);

/** A link where the picture was, naming its site. It opens outside the app. */
const linkTo = (img: Element): Node => {
  const alt = img.getAttribute('alt')?.trim();
  let url: URL;
  try {
    url = new URL((img.getAttribute('src') ?? '').replace(/^\/\//, 'https://'));
  } catch {
    return document.createTextNode(alt ?? '');
  }
  if (!/^https?:$/.test(url.protocol)) return document.createTextNode(alt ?? '');
  const text = `${translateNvk(OPEN_IMAGE)} (${alt || url.host})`;
  // The picture was a link already. That one stays.
  if (img.closest('a')) return document.createTextNode(text);
  const link = document.createElement('a');
  link.href = url.href;
  link.title = url.href;
  link.textContent = text;
  return link;
};

const LOADS = ['srcset', 'poster', 'background'];
// What Markdown and its formulas write. The app's own classes could place text anywhere.
const OWN_CLASS = /^(?:katex|language-)/;

const restrict = (node: Element) => {
  const tag = node.localName;
  node.removeAttribute('style');
  for (const name of LOADS) node.removeAttribute(name);
  const classes = [...node.classList].filter((name) => OWN_CLASS.test(name));
  // A formula that can't be read is red. KaTeX says so in the `style` removed above.
  if (classes.includes('katex-error')) classes.push('text-error');
  if (classes.length) node.setAttribute('class', classes.join(' '));
  else node.removeAttribute('class');

  // Elements that leave their place in the page without a style.
  node.removeAttribute('popover');
  if (tag === 'dialog') node.removeAttribute('open');
  if (tag === 'mpadded') for (const name of ['voffset', 'lspace']) node.removeAttribute(name);
  if (tag === 'mspace' && parseFloat(node.getAttribute('width') ?? '') < -1) {
    node.removeAttribute('width');
  }

  // Opens in the browser, not in place of the app. DOMPurify comes by the links made
  // here as well.
  if (tag === 'a' && /^https?:/i.test(node.getAttribute('href') ?? '')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }

  const src = node.getAttribute('src') ?? '';
  if (tag === 'img') {
    if (!isPicture(src)) node.replaceWith(linkTo(node));
  } else {
    node.removeAttribute('src');
  }
};

/**
 * Runs one of Readest's sanitisers so that what it returns makes no request and stays
 * in its place: for notes and book descriptions, which come from other people through
 * sync, imports, backups and catalogues. Pictures inside the text (`data:`) are shown;
 * one from a web site becomes a link to it. It works while DOMPurify runs, because
 * changing its result afterwards could undo what it did.
 */
export const keepToItself = (sanitize: () => string): string => {
  DOMPurify.addHook('afterSanitizeAttributes', restrict);
  try {
    return sanitize();
  } finally {
    DOMPurify.removeHook('afterSanitizeAttributes', restrict);
  }
};
