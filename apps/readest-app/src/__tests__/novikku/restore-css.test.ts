// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildTtsHighlightCssText } from '@/app/reader/components/paragraph/paragraphTts';
import { CSS_PATHS } from '@/novikku/restoreCss';
import { createFontCSS } from '@/styles/fonts';
import type { ViewSettings } from '@/types/book';
import { applyTranslationStyle, getBaseFontFamily, getStyles } from '@/utils/style';
import { device, type Loose, restoreSettings } from './restoreHarness';

/**
 * P0-16: a restored value that ends up in a style sheet is a plain value of its
 * kind, or the device keeps its own.
 */

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});

const OUT = 'red; } body { background-image: url(https://restore.example/p) } x { color: red';

const restoreView = async (globalViewSettings: Loose, own: Loose = {}) => {
  const current = device();
  Object.assign(current.globalViewSettings, own);
  const saved = await restoreSettings(current, { globalViewSettings });
  return { saved: saved.globalViewSettings as unknown as Loose, current };
};

describe('view settings written into style sheets', () => {
  it.each([
    'serifFont',
    'sansSerifFont',
    'monospaceFont',
    'defaultCJKFont',
    'writingMode',
    'backgroundTextureId',
    'backgroundSize',
    'translationFont',
    'dialogueHighlightWeight',
    'codeLanguage',
  ])('keeps the device %s when the restored one has style syntax', async (key) => {
    const { saved, current } = await restoreView({ [key]: OUT });
    expect(saved[key]).toEqual((current.globalViewSettings as unknown as Loose)[key]);
  });

  it.each([
    'url(https://restore.example/p)',
    'a\nb',
    'a\\22 b',
    'x /* y',
    'image-set("a")',
  ])('refuses the name %j', async (value) => {
    const { saved } = await restoreView({ serifFont: value }, { serifFont: 'Mine' });
    expect(saved['serifFont']).toBe('Mine');
  });

  it.each([
    'dialogueHighlightColor',
    'dialogueHighlightTextColor',
    'wordLensGlossColor',
    'translationColor',
    'headerFooterTextColor',
    'readingRulerLineColor',
    'borderColor',
  ])('takes %s only when it parses as a colour', async (key) => {
    const bad = await restoreView({ [key]: OUT }, { [key]: '#111111' });
    expect(bad.saved[key]).toBe('#111111');
    const url = await restoreView({ [key]: 'url(a)' }, { [key]: '#111111' });
    expect(url.saved[key]).toBe('#111111');
    for (const good of ['#abc', 'rgba(1, 2, 3, 0.5)', 'oklch(64% 0.1 200)', 'teal', '']) {
      expect((await restoreView({ [key]: good })).saved[key]).toBe(good);
    }
  });

  it('takes the read-aloud highlight only when its colour and style are plain', async () => {
    const own = { ttsHighlightOptions: { style: 'underline', color: '#111111' } };
    const { saved } = await restoreView({ ttsHighlightOptions: { style: OUT, color: OUT } }, own);
    expect(saved['ttsHighlightOptions']).toEqual(own.ttsHighlightOptions);
  });

  it.each([
    'marginTopPx',
    'lineHeight',
    'fontWeight',
    'minimumFontSize',
    'translationFontSize',
  ])('keeps the device %s unless the number is in range', async (key) => {
    for (const bad of [1e12, -1e12, '1px } body {']) {
      const { saved, current } = await restoreView({ [key]: bad });
      expect(saved[key]).toEqual((current.globalViewSettings as unknown as Loose)[key]);
    }
    expect((await restoreView({ [key]: 3 })).saved[key]).toBe(3);
  });

  it('drops list items with style syntax, keeping the rest', async () => {
    const { saved } = await restoreView({ ignorePublisherFonts: ['Fine', OUT] });
    expect(saved['ignorePublisherFonts']).toEqual(['Fine']);
  });

  it('keeps a value the device already has, whatever it holds', async () => {
    const { saved } = await restoreView(
      { serifFont: 'Odd {name}', ignorePublisherFonts: ['a;b', 'Fine'] },
      { serifFont: 'Odd {name}', ignorePublisherFonts: ['a;b'] },
    );
    expect(saved['serifFont']).toBe('Odd {name}');
    expect(saved['ignorePublisherFonts']).toEqual(['a;b', 'Fine']);
  });

  it('leaves free text that never reaches a style sheet alone', async () => {
    const rules = [{ id: '1', pattern: '"{x}";', replacement: '<y>', scope: 'library' }];
    const { saved } = await restoreView({ proofreadRules: rules });
    expect(saved['proofreadRules']).toEqual(rules);
  });
});

describe('reading settings written into style sheets', () => {
  const read = async (globalReadSettings: Loose, own: Loose = {}) => {
    const current = device();
    Object.assign(current.globalReadSettings, own);
    const saved = await restoreSettings(current, { globalReadSettings });
    return saved.globalReadSettings as unknown as Loose;
  };
  const colors = { bg: '#ffffff', fg: '#000000', primary: '#3366ff' };
  const theme = (name: string, fg = colors.fg) => ({
    name,
    label: name,
    colors: { light: { ...colors, fg }, dark: colors },
  });

  it('drops a theme with a colour that does not parse or a name that is not plain', async () => {
    const saved = await read(
      { customThemes: [theme('good'), theme('bad', OUT), theme('x"] body {'), theme('mine', OUT)] },
      { customThemes: [theme('mine', '#222222')] },
    );
    expect(saved['customThemes']).toEqual([theme('good'), theme('mine', '#222222')]);
  });

  it('takes highlight colours only when they parse', async () => {
    const saved = await read({
      customHighlightColors: { yellow: OUT, red: '#010203' },
      userHighlightColors: [{ hex: OUT }, { hex: '#040506', label: 'a "quoted" {label}' }],
      customTtsHighlightColors: [OUT, '#070809'],
      handwritingColor: OUT,
      sideBarWidth: OUT,
    });
    const defaults = device().globalReadSettings;
    expect(saved['customHighlightColors']).toEqual({
      ...defaults.customHighlightColors,
      red: '#010203',
    });
    expect(saved['userHighlightColors']).toEqual([{ hex: '#040506', label: 'a "quoted" {label}' }]);
    expect(saved['customTtsHighlightColors']).toEqual(['#070809']);
    expect(saved['handwritingColor']).toBe(defaults.handwritingColor);
    expect(saved['sideBarWidth']).toBe(defaults.sideBarWidth);
  });
});

describe('library background and custom fonts', () => {
  it('keeps the device library background values when the restored ones are not plain', async () => {
    const current = device({ libraryBackgroundTextureId: 'paper', libraryBackgroundSize: 'cover' });
    const saved = await restoreSettings(current, {
      libraryBackgroundTextureId: OUT,
      libraryBackgroundSize: OUT,
      libraryBackgroundOpacity: '1; }',
    });
    expect(saved.libraryBackgroundTextureId).toBe('paper');
    expect(saved.libraryBackgroundSize).toBe('cover');
    expect(saved.libraryBackgroundOpacity).toBeUndefined();
  });

  it.each([
    ['family', OUT],
    ['name', OUT],
    ['style', OUT],
    ['weight', '400; } body {'],
  ])('drops a custom font whose %s is not plain', async (key, value) => {
    const font = { id: 'f', name: 'F', path: 'abc/F.ttf', bundleDir: 'abc' };
    const saved = await restoreSettings(device(), {
      customFonts: [
        { ...font, [key]: value },
        { ...font, id: 'g', weight: 700 },
      ],
    });
    expect(saved.customFonts).toEqual([{ ...font, id: 'g', weight: 700 }]);
  });
});

describe('every setting that reaches a style sheet is named in the check', () => {
  /** Records each path read from `target`, as `ttsHighlightOptions.color`. */
  const recording = <T extends object>(target: T, read: Set<string>, prefix = ''): T =>
    new Proxy(target, {
      get(object, key) {
        const value: unknown = Reflect.get(object, key);
        if (typeof key !== 'string' || Array.isArray(object)) return value;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          return recording(value, read, `${prefix}${key}.`);
        }
        read.add(`${prefix}${key}`);
        return value;
      },
    });

  const themeCode = { bg: '#ffffff', fg: '#000000', primary: '#0000ff', isDarkMode: true } as never;

  it('covers what the style builders read', () => {
    const read = new Set<string>();
    for (const on of [true, false]) {
      const defaults = device().globalViewSettings as unknown as Loose;
      const flags = Object.fromEntries(
        Object.entries(defaults).map(([key, value]) => [
          key,
          typeof value === 'boolean' ? on : value,
        ]),
      );
      const settings = recording(
        {
          ...flags,
          dialogueHighlightTextColor: '#111111',
          wordLensGlossColor: '#111111',
          translationColor: '#111111',
          translationFont: 'x',
        },
        read,
      ) as unknown as ViewSettings;
      getStyles(settings, themeCode);
      applyTranslationStyle(settings);
      getBaseFontFamily(settings);
      buildTtsHighlightCssText(settings.ttsHighlightOptions);
    }
    const flags = device().globalViewSettings as unknown as Loose;
    const unnamed = [...read].filter(
      (path) =>
        !CSS_PATHS.has(path) &&
        typeof flags[path] !== 'boolean' &&
        // These two are CSS; the restore asks about them.
        path !== 'userStylesheet' &&
        path !== 'userUIStylesheet',
    );
    expect(unnamed).toEqual([]);
  });

  it('covers what a custom font rule reads', () => {
    const read = new Set<string>();
    createFontCSS(
      recording({ id: 'f', name: 'F', path: 'F.ttf', blobUrl: 'blob:x' }, read) as never,
    );
    const unnamed = [...read].filter(
      (key) => !['path', 'blobUrl', 'variable'].includes(key) && !CSS_PATHS.has(`font.${key}`),
    );
    expect(unnamed).toEqual([]);
  });

  // A new file that builds a style sheet may read a setting the check above
  // never sees: add its setting to the check, then the file here.
  it('knows every file that writes a style sheet', () => {
    const src = join(process.cwd(), 'src');
    const writers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .map((file) => file.replaceAll('\\', '/'))
      .filter(
        (file) =>
          /\.(ts|tsx)$/.test(file) &&
          !file.startsWith('__tests__/') &&
          statSync(join(src, file)).isFile() &&
          /createElement\(['"]style['"]\)|<style[ >{]/.test(readFileSync(join(src, file), 'utf8')),
      )
      .sort();
    expect(writers).toEqual([
      'app/opds/components/PublicationView.tsx',
      'app/reader/components/TableViewer.tsx',
      'app/reader/components/notebook/Notebook.tsx',
      'app/reader/components/paragraph/ParagraphOverlay.tsx',
      'app/reader/components/sidebar/SideBar.tsx',
      'app/reader/hooks/useTextSelector.ts',
      'app/reader/utils/globalAnnotations.ts',
      'app/reader/utils/xrayNames.ts',
      'components/assistant/Thread.tsx',
      'hooks/useUICSS.ts',
      'services/dictionaries/providers/mdictProvider.ts',
      'services/reedy/retrieval/CfiChunker.ts',
      'services/rss/makeFeedBook.ts',
      'services/transformers/nbsp.ts',
      'services/transformers/sanitizer.ts',
      'services/transformers/style.ts',
      'styles/fonts.ts',
      'styles/textures.ts',
      'styles/themes.ts',
      'utils/highlightjs.ts',
      'utils/htmlBook.ts',
      'utils/style.ts',
    ]);
  }, 30_000); // It reads all of `src`, which takes long on a loaded machine.
});
