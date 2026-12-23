/**
 * Features that need a server run by Readest, which no Novikku build may
 * contact. They are switched off here where commenting out one call would leave
 * the rest of upstream's code unused; `docs/novikku/upstream-services.md` lists
 * every such service.
 */

/** Read aloud with Readest Voice. Off: its voice catalogue is never fetched. */
export const READEST_VOICE_OFFERED: boolean = false;

/** Demo books on a web visitor's first visit, from Readest's CDN. */
export const DEMO_BOOKS_OFFERED: boolean = false;
