/** Shared by the rules for what a restore accepts (P0-16). */
import type { ProofreadRule } from '@/types/book';
import { ensureRuleId } from '@/utils/proofread';

export type Loose = Record<string, unknown>;

/** A kind of thing a restore leaves out, named to the user afterwards. */
export type LeftOut =
  | 'appLock'
  | 'translation'
  | 'discord'
  | 'scripts'
  | 'templates'
  | 'bookStyles'
  | 'patternRules'
  | 'connections'
  | 'sending'
  | 'networkPaths'
  | 'privateFeeds';

export const isObject = (value: unknown): value is Loose =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Puts the device's value back in `to`, or removes what is there. */
export const putBack = (to: Loose, from: Loose | undefined, key: string) => {
  if (from?.[key] === undefined) delete to[key];
  else to[key] = structuredClone(from[key]);
};

/**
 * A sync keeps whatever is dated later, so no date of a backup is later than the
 * restore. One that is not a number is dropped.
 */
export const capDates = (from: Loose, keys: readonly string[], now = Date.now()) => {
  for (const key of keys) {
    const date = from[key];
    if (date === undefined || date === null) continue;
    if (typeof date !== 'number') delete from[key];
    else if (date > now) from[key] = now;
  }
};

/** What a sync tells a proofreading rule by; an old one has no id. */
export const ruleKey = (rule: Loose): unknown => ensureRuleId(rule as unknown as ProofreadRule).id;

/**
 * A restore never deletes. An entry of a backup's list that is marked deleted
 * gives way to the device's own entry of that id or content, deleted or not, or
 * is left out when the device has none.
 */
export const withoutDeletions = (
  restored: unknown,
  own: unknown,
  keyOf: (entry: Loose) => unknown = (entry) => entry['id'],
): unknown => {
  const isDeleted = (entry: unknown): entry is Loose => isObject(entry) && !!entry['deletedAt'];
  if (!Array.isArray(restored) || !restored.some(isDeleted)) return restored;
  const device = new Map<string, Loose>();
  for (const entry of Array.isArray(own) ? own.filter(isObject) : []) {
    const { contentId } = entry;
    device.set(`id:${keyOf(entry)}`, entry);
    if (contentId) device.set(`content:${contentId}`, entry);
  }
  const used = new Set(restored.filter((entry) => isObject(entry) && !isDeleted(entry)).map(keyOf));
  return restored.flatMap((entry) => {
    if (!isDeleted(entry)) return [entry];
    const mine =
      device.get(`id:${keyOf(entry)}`) ??
      (entry['contentId'] ? device.get(`content:${entry['contentId']}`) : undefined);
    if (!mine || used.has(keyOf(mine))) return [];
    used.add(keyOf(mine));
    return [structuredClone(mine)];
  });
};

/** `putBack`, noting `kind` when something the backup had switched on is lost. */
export const keepOwn = (
  to: Loose,
  from: Loose | undefined,
  key: string,
  kind: LeftOut,
  leftOut: Set<LeftOut>,
) => {
  const restored = to[key];
  putBack(to, from, key);
  if (restored && JSON.stringify(restored) !== JSON.stringify(to[key])) leftOut.add(kind);
};

/** Plain-text rules restore as they are; pattern rules stay the device's own. */
export const keepPlainRules = (restored: unknown, own: unknown, leftOut: Set<LeftOut>) => {
  if (!Array.isArray(restored)) return restored;
  const device = Array.isArray(own) ? own.filter(isObject) : [];
  const used = new Set<Loose>();
  return restored.flatMap((rule) => {
    if (!isObject(rule)) return [];
    if (!rule['isRegex']) return [rule];
    // The rule itself, else one in use rather than one deleted before it.
    const known = device.filter((r) => r['isRegex'] && r['pattern'] === rule['pattern']);
    const mine =
      known.find((r) => JSON.stringify(r) === JSON.stringify(rule)) ??
      known.find((r) => !r['deletedAt']) ??
      known[0];
    if (!mine) leftOut.add('patternRules');
    if (!mine || used.has(mine)) return [];
    used.add(mine);
    return [mine];
  });
};
