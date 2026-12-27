// Web addresses that Readest, and earlier Novikku builds, wrote into vault notes.
const OLD_LINK_PREFIXES = [
  'https://web.readest.com/o/book/',
  'https://web.novikku.invalid/o/book/',
];

/**
 * Whether `callout`, found in a vault, is `rendered` but for an old address of
 * the same annotation in its link, character for character: anything else the
 * user changed there keeps the block theirs. The sync never wrote the flat
 * `/o/annotation/…` form into a vault, so that one is not adopted.
 *
 * Without this a device with no record of a block (a second one, or one that
 * lost its data) would take it for edited and never update it again.
 */
export const differsOnlyByOldLink = (callout: string, rendered: string): boolean =>
  OLD_LINK_PREFIXES.some(
    (prefix) => callout === rendered.replace('](novikku://book/', () => `](${prefix}`),
  );
