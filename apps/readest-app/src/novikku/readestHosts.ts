/**
 * Whether a link leads to a web site of Readest's. No Novikku build may contact
 * one, so such a link is never fetched, clipped or opened in the app, however it
 * got here: shared, pasted, typed or sent by another app.
 */
export const isReadestLink = (url: string): boolean => {
  try {
    const { hostname, protocol } = new URL(url);
    return /^https?:$/.test(protocol) && /(^|\.)readest\.com\.*$/.test(hostname);
  } catch {
    return false;
  }
};

/** Stops before a request to a link of Readest's. */
export const assertNotReadestLink = (url: string): void => {
  if (isReadestLink(url)) throw new Error("Novikku does not open Readest's web site");
};
