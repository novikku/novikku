/**
 * A restored book's hash names its folder, so it must be what the app makes: an
 * MD5 in lower case. Readest's tests use short stand-ins, so vitest.setup.ts
 * turns this off for them; the restore tests in src/__tests__/novikku/ turn it
 * back on.
 */
export const STRICT_BOOK_HASHES: boolean = true;
