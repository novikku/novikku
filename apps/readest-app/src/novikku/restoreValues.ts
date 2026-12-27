/** Shared by the rules for what a restore accepts (P0-16). */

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
export const capDates = (from: Loose, keys: readonly string[]) => {
  const now = Date.now();
  for (const key of keys) {
    const date = from[key];
    if (date === undefined || date === null) continue;
    if (typeof date !== 'number') delete from[key];
    else if (date > now) from[key] = now;
  }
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
  return restored.flatMap((rule) => {
    if (!isObject(rule)) return [];
    if (!rule['isRegex']) return [rule];
    const mine = device.find((r) => r['isRegex'] && r['pattern'] === rule['pattern']);
    if (!mine) leftOut.add('patternRules');
    return mine ? [mine] : [];
  });
};
