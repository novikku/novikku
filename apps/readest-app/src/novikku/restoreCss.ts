/**
 * Restored values that are written into a style sheet or a style attribute
 * (P0-16). Each must be a plain value of its kind: a colour that parses as one,
 * a number in range, a name without CSS syntax. Otherwise the device keeps its
 * own. The two custom stylesheets are CSS by nature; the restore asks about them.
 */
import { TRANSLATED_LANGS } from '@/services/constants';
import { themes } from '@/styles/themes';
import type { SystemSettings } from '@/types/settings';
import { defaultSettings, defaultViewSettings } from './restoreDefaults';
import { isObject, type Loose } from './restoreValues';

type Kind = 'colour' | 'number' | 'name' | 'uiLanguage';

const COLOUR =
  /^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|[a-z]+|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([\d\s.,%+\-/a-z]*\))?$/i;

/**
 * What can end a declaration, a rule or a string, start a comment or an escape,
 * or load something.
 */
const CSS_SYNTAX =
  /[{};"\\<>\u0000-\u001f\u007f\u2028\u2029]|\/\*|\b(?:url|image|image-set|cross-fade|src)\(/i;

const MAX_NUMBER = 100_000;
/** Names and labels are short; a restore takes none longer. */
const MAX_NAME = 100;
const MAX_THEMES = 50;
const MAX_COLOUR = 100;

const CHECKS: Record<Kind, (value: unknown) => boolean> = {
  colour: (value) =>
    typeof value === 'string' && value.length <= MAX_COLOUR && COLOUR.test(value.trim()),
  number: (value) => typeof value === 'number' && Math.abs(value) <= MAX_NUMBER,
  name: (value) => typeof value === 'string' && value.length <= MAX_NAME && !CSS_SYNTAX.test(value),
  // Given to `Intl`, which throws on what it can't read.
  uiLanguage: (value) =>
    value === '' || (typeof value === 'string' && Object.hasOwn(TRANSLATED_LANGS, value)),
};

const kinds = (kind: Kind, paths: string[]) =>
  Object.fromEntries(paths.map((path) => [path, kind]));

/** The view settings that reach a style sheet or a style attribute. */
const VIEW_KINDS: Record<string, Kind> = {
  uiLanguage: 'uiLanguage',
  ...kinds('name', [
    'serifFont',
    'sansSerifFont',
    'monospaceFont',
    'defaultCJKFont',
    'defaultFont',
    'ignorePublisherFonts',
    'writingMode',
    'backgroundTextureId',
    'backgroundSize',
    'theme',
    'codeLanguage',
    'dialogueHighlightWeight',
    'translationFont',
    'translationFontStyle',
    'ttsHighlightOptions.style',
    'zoomMode',
    'scrolledZoomMode',
    'spreadMode',
  ]),
  ...kinds('colour', [
    'dialogueHighlightColor',
    'dialogueHighlightTextColor',
    'wordLensGlossColor',
    'translationColor',
    'ttsHighlightOptions.color',
    'headerFooterTextColor',
    'headerFooterBackground',
    'readingRulerColor',
    'readingRulerLineColor',
    'borderColor',
  ]),
  ...kinds('number', [
    'defaultFontSize',
    'minimumFontSize',
    'fontWeight',
    'zoomLevel',
    'marginTopPx',
    'marginBottomPx',
    'marginLeftPx',
    'marginRightPx',
    'compactMarginTopPx',
    'compactMarginBottomPx',
    'compactMarginLeftPx',
    'compactMarginRightPx',
    'gapPercent',
    'columnGapPx',
    'maxColumnCount',
    'maxInlineSize',
    'maxBlockSize',
    'paragraphMargin',
    'lineHeight',
    'wordSpacing',
    'letterSpacing',
    'textIndent',
    'backgroundOpacity',
    'highlightOpacity',
    'translationFontSize',
    'translationOpacity',
    'wordLensGlossFontSize',
    'headerFooterFontSize',
    'headerFooterBgOpacity',
    'readingRulerOpacity',
    'readingRulerLineThickness',
    'contrast',
  ]),
};

/** Text of the user's own that never reaches a style sheet, plus the two that are one. */
const FREE_VIEW = new Set([
  'userStylesheet',
  'userUIStylesheet',
  'userStylesheetsUpdatedAt',
  'noteExportConfig',
  'proofreadRules',
  // A read-aloud position and voice name may hold `;`.
  'ttsLocation',
  'ttsVoice',
]);

/** The reading settings that reach one. `[]` is each item of a list, `*` any key. */
const READ_KINDS: Record<string, Kind> = {
  ...kinds('colour', [
    'customHighlightColors.*',
    'userHighlightColors[]',
    'userHighlightColors[].hex',
    'customTtsHighlightColors[]',
    'handwritingColor',
    'handwritingMarkerColor',
  ]),
  ...kinds('name', ['sideBarWidth', 'notebookWidth', 'highlightStyle', 'highlightStyles.*']),
};

const FREE_READ = new Set([
  'customThemes',
  'defaultHighlightLabels',
  'userHighlightColors[].label',
]);

const FONT_KINDS: Record<string, Kind> = {
  name: 'name',
  family: 'name',
  style: 'name',
  weight: 'number',
};

const LIBRARY_KINDS: Record<string, Kind> = {
  libraryBackgroundTextureId: 'name',
  libraryBackgroundSize: 'name',
  libraryBackgroundOpacity: 'number',
};

/** Every view setting and font field the check names, for the test that keeps it whole. */
export const CSS_PATHS: ReadonlySet<string> = new Set([
  ...Object.keys(VIEW_KINDS),
  ...Object.keys(FONT_KINDS).map((key) => `font.${key}`),
]);

/**
 * `value` with whatever fails its check replaced by `fallback`'s, or left out.
 * A string that is not named is checked as a name, so nothing gets by unchecked.
 */
const check = (
  value: unknown,
  fallback: unknown,
  path: string,
  table: Record<string, Kind>,
  free: ReadonlySet<string>,
): unknown => {
  // What the device has already is its own business.
  if (free.has(path) || JSON.stringify(value) === JSON.stringify(fallback)) return value;
  if (Array.isArray(value)) {
    const known = new Set((Array.isArray(fallback) ? fallback : []).map((i) => JSON.stringify(i)));
    return value.flatMap((item) => {
      if (known.has(JSON.stringify(item))) return [item];
      const checked = check(item, undefined, `${path}[]`, table, free);
      // An item with a field that failed goes whole.
      return JSON.stringify(checked) === JSON.stringify(item) ? [item] : [];
    });
  }
  const parent = path.slice(0, path.lastIndexOf('.'));
  // A list of names is named once, for all its items.
  const kind = table[path] ?? table[`${parent}.*`] ?? table[path.replace(/\[\]$/, '')];
  if (isObject(value)) {
    const own = isObject(fallback) ? fallback : {};
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, item]) => {
        const at = path ? `${path}.${key}` : key;
        const checked = check(item, own[key], at, table, free);
        return checked === undefined ? [] : [[key, checked]];
      }),
    );
  }
  const passes = (candidate: unknown) =>
    CHECKS[kind ?? (typeof candidate === 'string' ? 'name' : 'number')](candidate);
  if (!kind && typeof value !== 'string') return value;
  if (passes(value)) return value;
  return passes(fallback) ? fallback : undefined;
};

const checkTree = (
  restored: unknown,
  own: unknown,
  defaults: unknown,
  table: Record<string, Kind>,
  free: ReadonlySet<string>,
) => {
  const fallback = { ...(isObject(defaults) ? defaults : {}), ...(isObject(own) ? own : {}) };
  return check(restored, fallback, '', table, free);
};

/** View settings, global or a book's own. */
export const checkViewSettings = (restored: unknown, own: unknown) =>
  checkTree(restored, own, defaultViewSettings(), VIEW_KINDS, FREE_VIEW);

export const isPlainColour = (value: unknown) => CHECKS.colour(value) && !!value;
export const isPlainName = (value: unknown) => CHECKS.name(value);

const COLOUR_KEYS = ['bg', 'fg', 'primary'];

const BUILTIN_THEMES: ReadonlySet<unknown> = new Set(themes.map((theme) => theme.name));

const isPlainTheme = (theme: unknown) =>
  isObject(theme) &&
  isPlainName(theme['name']) &&
  typeof theme['label'] === 'string' &&
  theme['label'].length <= MAX_NAME &&
  ['light', 'dark'].every((scheme) => {
    const colors = isObject(theme['colors']) ? theme['colors'][scheme] : undefined;
    return isObject(colors) && COLOUR_KEYS.every((key) => isPlainColour(colors[key]));
  });

/** A plain theme with only the fields the theme editor writes. */
const rebuildTheme = (theme: unknown) => {
  const { name, label, colors } = theme as { name: unknown; label: unknown; colors: Loose };
  const scheme = (key: string) => {
    const from = colors[key] as Loose;
    return Object.fromEntries(COLOUR_KEYS.map((colour) => [colour, from[colour]]));
  };
  return { name, label, colors: { light: scheme('light'), dark: scheme('dark') } };
};

/** A theme that isn't plain is dropped; the device's theme of that name stays. */
const checkThemes = (restored: unknown, own: unknown) => {
  if (!Array.isArray(restored)) return restored;
  const device = Array.isArray(own) ? own.filter(isObject) : [];
  const unchanged = new Set(device.map((theme) => JSON.stringify(theme)));
  let count = 0;
  return restored.flatMap((theme) => {
    if (unchanged.has(JSON.stringify(theme))) return [theme];
    // The built-in names are the built-in themes'.
    if (isObject(theme) && BUILTIN_THEMES.has(theme['name'])) return [];
    if (isPlainTheme(theme)) return ++count <= MAX_THEMES ? [rebuildTheme(theme)] : [];
    return device.filter((mine) => isObject(theme) && mine['name'] === theme['name']);
  });
};

/** A custom font's description goes into `@font-face`. */
export const isPlainFont = (font: Loose) =>
  Object.entries(FONT_KINDS).every(
    ([key, kind]) => font[key] === undefined || CHECKS[kind](font[key]),
  );

/** Changes `restored`, the settings about to be written. */
export function keepPlainCss(current: SystemSettings, restored: SystemSettings): void {
  const out = restored as unknown as Loose;
  const own = current as unknown as Loose;
  const defaults = defaultSettings();

  if (isObject(out['globalViewSettings'])) {
    out['globalViewSettings'] = checkViewSettings(
      out['globalViewSettings'],
      own['globalViewSettings'],
    );
  }
  const read = out['globalReadSettings'];
  if (isObject(read)) {
    const ownRead = own['globalReadSettings'];
    const checked = checkTree(
      read,
      ownRead,
      defaults['globalReadSettings'],
      READ_KINDS,
      FREE_READ,
    ) as Loose;
    if (checked['customThemes'] !== undefined) {
      checked['customThemes'] = checkThemes(
        checked['customThemes'],
        isObject(ownRead) ? ownRead['customThemes'] : undefined,
      );
    }
    out['globalReadSettings'] = checked;
  }
  for (const [key, kind] of Object.entries(LIBRARY_KINDS)) {
    if (out[key] === undefined || CHECKS[kind](out[key])) continue;
    if (own[key] === undefined) delete out[key];
    else out[key] = own[key];
  }
}
