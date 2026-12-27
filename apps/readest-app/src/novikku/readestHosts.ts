import { translateNvk } from './i18nNamespace';
import { stubNvkTranslation as _nvk } from './i18nStub';

/**
 * Whether a link leads to a web site of Readest's. No Novikku build may contact
 * one, so such a link is never fetched, clipped or opened in the app, however it
 * got here: shared, pasted, typed, sent by another app or named by a catalogue.
 */
export const isReadestLink = (url: string): boolean => {
  try {
    const { hostname, protocol } = new URL(url);
    return /^https?:$/.test(protocol) && /(^|\.)readest\.com\.*$/.test(hostname);
  } catch {
    return false;
  }
};

const REFUSED = _nvk("Novikku does not open Readest's web site");

/** Stops before a request to a link of Readest's. Dialogs show the message as it is. */
export const assertNotReadestLink = (url: string): void => {
  if (isReadestLink(url)) throw new Error(translateNvk(REFUSED));
};
