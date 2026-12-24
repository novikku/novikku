/**
 * A value of the wrong type can stop the settings loading, or the app after it
 * (P0-16). A restore ignores such a value at every depth, and the loader puts a
 * default where a damaged file has one in place of an object or a list.
 */
import { defaultSettings, defaultViewSettings } from './restoreDefaults';
import type { SystemSettings } from '@/types/settings';

type Loose = Record<string, unknown>;

const isObject = (value: unknown): value is Loose =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `typeof`, telling apart null, lists, and numbers JSON can't write back. */
const kindOf = (value: unknown) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && !Number.isFinite(value)) return 'unwritable';
  return typeof value;
};

/** Without the empty items, which nothing expects in a list. */
const items = (list: unknown[]) => list.filter((item) => item !== null && item !== undefined);

/** A bookshelf row is read without checking that it is there. */
const dropBrokenRows = (settings: Loose) => {
  const shelves = settings['bookshelves'];
  if (shelves === undefined) return;
  if (!isObject(shelves) || (shelves['rows'] !== undefined && !isObject(shelves['rows']))) {
    delete settings['bookshelves'];
    return;
  }
  const rows = (shelves['rows'] ?? {}) as Loose;
  for (const [id, row] of Object.entries(rows)) if (!isObject(row)) delete rows[id];
};

const clean = (value: Loose, defaults: unknown, own: unknown) => {
  for (const key of Object.keys(value)) {
    const item = value[key];
    const standard = isObject(defaults) ? defaults[key] : undefined;
    const current = isObject(own) ? own[key] : undefined;
    // A default of null allows any type; without a default the device's says.
    const reference = isObject(defaults) && Object.hasOwn(defaults, key) ? standard : current;
    const wrong =
      key === '__proto__' ||
      kindOf(item) === 'unwritable' ||
      (reference !== null && reference !== undefined && kindOf(item) !== kindOf(reference));
    if (wrong) delete value[key];
    else if (Array.isArray(item)) value[key] = items(item);
    else if (isObject(item)) clean(item, standard, current);
  }
};

/** The backup's settings without the values a restore must ignore. */
export function dropWrongTypes<T>(backup: T, current: SystemSettings): T {
  if (!isObject(backup)) return {} as T;
  dropBrokenRows(backup);
  // Bookshelf rows are checked against their own schema when they are merged.
  const { bookshelves, ...rest } = backup;
  clean(rest, defaultSettings(), current);
  return (bookshelves === undefined ? rest : { ...rest, bookshelves }) as T;
}

/** A book's own view settings without the values of the wrong type. */
export function dropWrongViewTypes(view: Loose, current: Loose): Loose {
  clean(view, defaultViewSettings(), current);
  return view;
}

const repair = (value: Loose, defaults: Loose) => {
  for (const [key, standard] of Object.entries(defaults)) {
    if (value[key] === undefined) continue;
    if (isObject(standard)) {
      if (isObject(value[key])) repair(value[key] as Loose, standard);
      else value[key] = structuredClone(standard);
    } else if (Array.isArray(standard)) {
      const list = value[key];
      value[key] = Array.isArray(list) ? items(list) : structuredClone(standard);
    }
  }
};

/**
 * A settings file as read, fit to load: an object or a list wherever the
 * defaults have one. Other values are left for the loader as they are.
 */
export function repairSettings<T>(settings: T, defaults: T): T {
  if (!isObject(settings)) return structuredClone(defaults);
  dropBrokenRows(settings);
  repair(settings, { ...defaultSettings(), ...(defaults as Loose) });
  return settings;
}
