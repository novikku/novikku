// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeBookOrbitAudioFilePath } from '@/services/bookorbit/audiobookId';
import { proofreadTransformer } from '@/services/transformers/proofread';
import type { TransformContext } from '@/services/transformers/types';
import type { Book } from '@/types/book';
import { makeAbsFilePath } from '@/utils/audiobook';
import { device, HASH, type Loose, restoreLibrary, restoreSettings } from './restoreHarness';

/** P0-16: themes, growth, language tags, streamed ids and folders. */

const mocks = vi.hoisted(() => ({ native: false, invoke: vi.fn() }));

// As shipped: vitest.setup.ts turns it off for Readest's tests.
vi.unmock('@/novikku/bookHash');
vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => mocks.native,
}));
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
  Channel: class {
    onmessage = () => {};
  },
}));

afterEach(() => {
  mocks.native = false;
  mocks.invoke.mockReset();
});

const book = (over: Loose = {}) =>
  ({ hash: HASH, title: 'Book', format: 'EPUB', createdAt: 1, updatedAt: 1, ...over }) as Book;
const CONFIG = `${HASH}/config.json`;

describe('a restored theme is rebuilt from the fields the editor writes', () => {
  const colors = { bg: '#ffffff', fg: '#000000', primary: '#3366ff' };
  const theme = { name: 'abc1234', label: 'Mine', colors: { light: colors, dark: colors } };
  const huge = 'x'.repeat(200_000);
  const themes = async (restored: unknown) => {
    const saved = await restoreSettings(device(), {
      globalReadSettings: { customThemes: [restored] },
    });
    return saved.globalReadSettings.customThemes;
  };

  it.each([
    ['an extra field', { ...theme, extra: huge }],
    ['an extra colour field', { ...theme, colors: { light: { ...colors, huge }, dark: colors } }],
  ])('leaves out %s', async (_label, restored) => {
    expect(await themes(restored)).toEqual([theme]);
  });

  it.each([
    ['a label that is no text', { ...theme, label: { huge } }],
    ['a very long colour', { ...theme, colors: { light: { ...colors, fg: huge }, dark: colors } }],
  ])('drops a theme with %s', async (_label, restored) => {
    expect(await themes(restored)).toEqual([]);
  });
});

describe('proofreading rules add only so much text', () => {
  const rule = (order: number, pattern: string, replacement: string) => ({
    id: String(order),
    scope: 'library',
    pattern,
    replacement,
    enabled: true,
    isRegex: false,
    order,
  });
  const run = (rules: unknown[]) =>
    proofreadTransformer.transform({
      bookKey: 'b',
      content: '<html><body><p>a a a a a a a</p></body></html>',
      viewSettings: { proofreadRules: rules },
      userLocale: 'en',
      transformers: ['proofread'],
    } as unknown as TransformContext);

  it('skips a rule that would add too much, and keeps the ones before', async () => {
    const content = await run([rule(1, 'a', 'z b'), rule(2, 'b', 'x'.repeat(200_000))]);
    expect(content).toContain('z b z b');
    expect(content.length).toBeLessThan(1000);
  });

  it('returns promptly for rules that each repeat their pattern tenfold', async () => {
    const tenfold = Array(10).fill('a').join(' ');
    const content = await run(Array.from({ length: 8 }, (_, i) => rule(i, 'a', tenfold)));
    expect(content.length).toBeGreaterThan(1000);
    expect(content.length).toBeLessThan(1_200_000);
  });
});

describe('a restored language tag is whole and canonical', () => {
  const row = async (over: Loose) =>
    (await restoreLibrary([book(over)], {})).saved[0] as unknown as Loose;

  it.each([
    ['en_x y', undefined],
    ['en_US', 'en-US'],
    ['zh-hant-tw', 'zh-Hant-TW'],
  ])('reads %j', async (tag, expected) => {
    const saved = await row({ primaryLanguage: tag, metadata: { language: tag } });
    expect(saved['primaryLanguage']).toBe(expected);
    expect((saved['metadata'] as Loose)['language']).toBe(expected);
  });

  it('keeps the good tags of a list', async () => {
    const saved = await row({ metadata: { language: ['en_US', 'en_x y', 'zh'] } });
    expect((saved['metadata'] as Loose)['language']).toEqual(['en-US', 'zh']);
  });
});

describe('a streamed pairing', () => {
  const pairing = (source: Loose, path: string) => ({
    version: 1,
    files: [{ id: 'a', name: 'a', path, duration: 1 }],
    source: { ...source, tracks: [{ index: 0, startOffset: 0, duration: 1, contentUrl: '/a' }] },
  });
  const restored = async (audiobook: unknown) =>
    (await restoreLibrary([book()], { [CONFIG]: JSON.stringify({ audiobook }) })).config()
      .audiobook;

  it.each([
    [{ kind: 'audiobookshelf', serverId: 's/x', itemId: 'i' }, makeAbsFilePath('s/x', 'i')],
    [{ kind: 'audiobookshelf', serverId: 's', itemId: 'i?q' }, makeAbsFilePath('s', 'i?q')],
    [{ kind: 'bookorbit', bookId: 'x' }, makeBookOrbitAudioFilePath(Number.NaN)],
    [{ kind: 'bookorbit', bookId: 1.5 }, makeBookOrbitAudioFilePath(1.5)],
  ])('is dropped with ids the app would not have: %j', async (source, path) => {
    expect(await restored(pairing(source, path))).toBeUndefined();
  });

  it('is dropped when its file is not the app own path for its source', async () => {
    const source = { kind: 'audiobookshelf', serverId: 's', itemId: 'i' };
    expect(await restored(pairing(source, makeAbsFilePath('s', 'other')))).toBeUndefined();
  });
});

describe('a file entry folder', () => {
  it('holds no colon', async () => {
    const font = { id: 'f', name: 'F', path: 'C:x/F.ttf', bundleDir: 'C:x' };
    const saved = await restoreSettings(device(), { customFonts: [font] });
    expect(saved.customFonts).toEqual([]);
  });
});

describe('a restore whose writers fail part way', () => {
  it('still writes the checked config of each book it wrote to', async () => {
    mocks.native = true;
    const written: Record<string, string> = {};
    mocks.invoke.mockImplementation(async () => {
      written[CONFIG] = '{"viewSettings":{"allowScript":true}}';
      // The page's writer fails too: its first entry can't be read.
      throw new Error('native failed');
    });
    const write = vi.fn();
    const restoring = restoreLibrary(
      [book()],
      { [CONFIG]: '{"location":"here"}', [`${HASH}/cover.png`]: 'png' },
      {},
      '/tmp/b.zip',
      new Proxy(written, {
        set(target, key: string, value: string) {
          if (key.endsWith('cover.png') && !write.mock.calls.length) {
            write();
            throw new Error('disk full');
          }
          target[key] = value;
          return true;
        },
      }),
    );
    await expect(restoring).rejects.toThrow('disk full');
    expect(JSON.parse(written[CONFIG]!)).toEqual({ location: 'here' });
  });
});

it('keeps the device quick action on a selection', async () => {
  const current = device();
  const saved = await restoreSettings(current, {
    globalViewSettings: { annotationQuickAction: 'translate' },
  });
  expect(saved.globalViewSettings.annotationQuickAction).toBe(
    current.globalViewSettings.annotationQuickAction,
  );
  const { config } = await restoreLibrary([book()], {
    [CONFIG]: JSON.stringify({ viewSettings: { annotationQuickAction: 'translate' } }),
  });
  expect(config().viewSettings).toEqual({});
});
