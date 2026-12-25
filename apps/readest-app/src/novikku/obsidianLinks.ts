import { parseAnnotationDeepLink } from '@/utils/deeplink';

// Web addresses that Readest, and earlier Novikku builds, wrote into vault notes.
const OLD_LINK_PREFIXES = [
  'https://web.readest.com/o/book/',
  'https://web.novikku.invalid/o/book/',
];

// The link of a callout's header line, which only a date may follow.
const HEADER_LINK = /\]\(([^()\s]*)\)(?= · \d{4}-\d{2}-\d{2}$|$)/m;

const target = (url: string) => {
  const link = parseAnnotationDeepLink(url);
  return link && JSON.stringify([link.bookHash, link.noteId, link.cfi]);
};

/**
 * Whether `callout`, found in a vault, is `rendered` but for an old address of
 * the same annotation in its header. Such a block is as good as the rendered
 * one: without this a device with no record of it (a second one, or one that
 * lost its data) would take it for edited and never update it again.
 */
export const differsOnlyByOldLink = (callout: string, rendered: string): boolean => {
  const old = HEADER_LINK.exec(callout.split('\n')[0]!)?.[1];
  const current = HEADER_LINK.exec(rendered.split('\n')[0]!)?.[1];
  if (!old || !current || !OLD_LINK_PREFIXES.some((prefix) => old.startsWith(prefix))) return false;
  return target(old) === target(current) && callout.replace(old, () => current) === rendered;
};
