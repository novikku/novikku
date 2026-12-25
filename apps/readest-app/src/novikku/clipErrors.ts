import { translateNvk } from './i18nNamespace';
import { stubNvkTranslation as _nvk } from './i18nStub';

export const PRIVATE_LINK = _nvk('Novikku does not open addresses on a private network');
const UNKNOWN_HOST = _nvk('The address of this page could not be found');
export const INSECURE_LINK = _nvk('Novikku opens links from other apps only over https');

// What the native clipper answers (`novikku/public_address.rs` and the two mobile
// controllers), and what the web novel import says before it asks.
const NATIVE: Record<string, string> = {
  'Cannot import from a private network URL': PRIVATE_LINK,
  'Cannot import from a private or unsupported URL': PRIVATE_LINK,
  'Could not find the address of this page': UNKNOWN_HOST,
  'This page has no secure address': INSECURE_LINK,
};

/** An error of the clipper, translated where Novikku has words for it. */
export const clipError = (err: unknown): unknown => {
  const message = err instanceof Error ? err.message : err;
  const key = typeof message === 'string' ? NATIVE[message] : undefined;
  return key ? new Error(translateNvk(key)) : err;
};
