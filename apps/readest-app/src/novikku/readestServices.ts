/**
 * Features that need a server run by Readest, which no Novikku build may
 * contact. Upstream's code stays as it is behind a guard on one of these, so a
 * merge still applies and its tests still run: vitest.setup.ts turns every
 * switch on for them, and src/__tests__/novikku/ checks what ships, all off.
 * `docs/novikku/upstream-services.md` lists every such service.
 */

/** Library sync and storage on Readest Cloud. */
export const READEST_CLOUD_OFFERED: boolean = false;

/** Signing in to a Readest account, and every way to the sign-in page. */
export const SIGN_IN_OFFERED: boolean = false;

/** Read aloud with Readest Voice, whose voice catalogue is fetched even signed out. */
export const READEST_VOICE_OFFERED: boolean = false;

/**
 * Readest's update flows, with their nightly builds. Ours go through the signed
 * release index (src/novikku/updater/), and the native side has no other.
 */
export const READEST_UPDATER_OFFERED: boolean = false;

/** Demo books on a web visitor's first visit, from Readest's CDN. */
export const DEMO_BOOKS_OFFERED: boolean = false;

/**
 * Not a Readest server, but the same kind of switch (D15): Nearby BookDrop,
 * which listens on the local network and announces the device, running before
 * the user has turned it on.
 */
export const NEARBY_BOOKDROP_ON_BY_DEFAULT: boolean = false;

/**
 * Not Readest's server either (D15): an online voice reading before the user
 * has chosen it, which sends the book's text to the voice's service. Upstream
 * starts on Edge.
 */
export const ONLINE_VOICE_BY_DEFAULT: boolean = false;
