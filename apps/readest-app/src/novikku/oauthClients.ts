/**
 * Our OAuth clients for Google Drive, OneDrive and Dropbox sync and for
 * Hardcover. We have none yet, so none of the four is offered (`oauthSync.ts`).
 * Readest's client IDs are never used: they are registered to Readest.
 *
 * An ID comes from its environment variable at build time, or from here. It is
 * not a secret. Before setting one, register its redirect scheme: see "OAuth
 * redirect schemes" in docs/novikku/upstream-services.md, section 3.
 * vitest.setup.ts replaces both constants, so that upstream's tests see
 * upstream's values.
 */
export const OAUTH_CLIENT_IDS = {
  google: '',
  googleWeb: '',
  microsoft: '',
  dropbox: '',
  // Signs in with a code typed on its web site, so it has no redirect scheme.
  hardcover: '',
};

/** Before `-onedrive` and `-dropbox` in the link scheme a sign-in returns to. */
export const OAUTH_SCHEME_PREFIX = 'novikku';
