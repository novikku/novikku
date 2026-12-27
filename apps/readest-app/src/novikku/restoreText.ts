/**
 * How long a restored text may be (P0-20a). Far beyond any honest one: the
 * library list and the settings are read and drawn at every start.
 */
import { isObject, type Loose } from './restoreValues';

/** A title, a name, a tag, an address: any text of a library row. */
const ROW_TEXT = 10_000;
const DESCRIPTION = 100_000;
/** A cover picture kept in the row itself. Cut, it would be no picture. */
const PICTURE = 10 * 1024 ** 2;
/** Any text of the settings; custom style sheets are the longest. */
export const SETTING_TEXT = 1_000_000;

const cut = (value: unknown, key: string): unknown => {
  if (typeof value === 'string') {
    if (/^data:image\//i.test(value)) return value.length > PICTURE ? undefined : value;
    const limit = key === 'description' ? DESCRIPTION : ROW_TEXT;
    // A cut through a pair of surrogates leaves half, which can't be encoded.
    return value.length > limit ? value.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '') : value;
  }
  if (Array.isArray(value)) return value.map((item) => cut(item, key));
  if (!isObject(value)) return value;
  // A description may be one text per language, under the same limit.
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [
      name,
      cut(item, key === 'description' ? key : name),
    ]),
  );
};

/** The row with each of its texts within its limit. */
export const cutRowTexts = (row: Loose) => cut(row, '') as Loose;

const tooLong = (value: unknown) => typeof value === 'string' && value.length > SETTING_TEXT;

/** Takes out of `value`, at every depth, the texts longer than a setting can be. */
export const dropLongTexts = (value: unknown): void => {
  if (Array.isArray(value)) {
    for (let i = value.length - 1; i >= 0; i--) {
      if (tooLong(value[i])) value.splice(i, 1);
      else dropLongTexts(value[i]);
    }
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (tooLong(item)) delete value[key];
      else dropLongTexts(item);
    }
  }
};
