// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { device, type Loose, restoreSettings } from './restoreHarness';

/**
 * P0-16: a restored backup is data from a stranger. Each block is one rule for
 * what a restore accepts.
 */

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});

const view = (over: Loose) => ({ globalViewSettings: { ...device().globalViewSettings, ...over } });

describe('a restored value is never used as a template', () => {
  const mine = { useCustomTemplate: false, customTemplate: 'mine' };
  const theirs = { useCustomTemplate: true, customTemplate: '{{ theirs }}' };

  it('keeps the device note export template and its switch', async () => {
    const own = device(view({ noteExportConfig: { includeTitle: true, ...mine } }));
    const saved = await restoreSettings(own, {
      globalViewSettings: { noteExportConfig: { includeTitle: false, ...theirs } },
    });
    expect(saved.globalViewSettings.noteExportConfig).toMatchObject({
      ...mine,
      includeTitle: false,
    });
  });

  it('keeps the device Notion template, whether or not the connection is ticked', async () => {
    const own = device({ notion: { ...device().notion, ...mine } });
    const saved = await restoreSettings(own, {
      notion: { enabled: true, accessToken: 'made-up', databaseId: 'd', ...theirs },
    });
    expect(saved.notion).toMatchObject({ enabled: true, accessToken: 'made-up', ...mine });
  });

  it('adds no template to a device that has none', async () => {
    const saved = await restoreSettings(device(), { notion: theirs });
    expect(saved.notion.useCustomTemplate ?? false).toBe(false);
    expect(saved.notion.customTemplate ?? '').toBe('');
  });
});

describe('a restore does not switch on what sends text out or locks the app', () => {
  const lock = {
    discordRichPresenceEnabled: true,
    pinCodeEnabled: true,
    pinCodeHash: 'aa',
    pinCodeSalt: 'bb',
    biometricUnlockEnabled: true,
  };

  it('leaves them off on a device that has them off', async () => {
    const saved = await restoreSettings(device(), {
      ...lock,
      ...view({ translationEnabled: true }),
    });
    expect(saved.globalViewSettings.translationEnabled).toBe(false);
    for (const key of Object.keys(lock)) {
      expect((saved as unknown as Loose)[key]).toBe((device() as unknown as Loose)[key]);
    }
  });

  it('keeps them as they are on a device that has them on', async () => {
    const mine = { ...lock, pinCodeHash: 'cc', pinCodeSalt: 'dd' };
    const own = device(mine);
    own.globalViewSettings.translationEnabled = true;
    const saved = await restoreSettings(own, {
      pinCodeEnabled: false,
      discordRichPresenceEnabled: false,
      pinCodeHash: 'ee',
      ...view({ translationEnabled: false }),
    });
    expect(saved).toMatchObject(mine);
    expect(saved.globalViewSettings.translationEnabled).toBe(true);
  });
});

it('keeps the device AI provider when the restored one is unknown', async () => {
  const saved = await restoreSettings(device(), {
    aiSettings: { enabled: true, provider: 'elsewhere' },
  });
  expect(saved.aiSettings.provider).toBe(device().aiSettings.provider);
});

describe('a restored file entry stays inside its own folder', () => {
  const font = { id: 'f', name: 'F', path: 'abc/F.ttf', bundleDir: 'abc' };
  const dictionary = { id: 'd', kind: 'mdict', name: 'D', bundleDir: 'dir', addedAt: 1 };

  it.each([
    '.',
    '..',
    'a/b',
    'abc/',
    'x.',
  ])('drops entries with the folder %j', async (bundleDir) => {
    const saved = await restoreSettings(device(), {
      customFonts: [{ ...font, bundleDir, path: `${bundleDir}/F.ttf` }],
      customTextures: [{ ...font, bundleDir, path: `${bundleDir}/t.png` }],
      customDictionaries: [{ ...dictionary, bundleDir, files: {} }],
    });
    expect([saved.customFonts, saved.customTextures, saved.customDictionaries]).toEqual([
      [],
      [],
      [],
    ]);
  });

  it.each([
    { mdx: '../other/x.mdx' },
    { mdd: ['ok.mdd', 'a/b.mdd'] },
    { css: ['..'] },
    { mdx: 7 },
  ])('drops a dictionary naming %j', async (files) => {
    const saved = await restoreSettings(device(), {
      customDictionaries: [{ ...dictionary, files }],
    });
    expect(saved.customDictionaries).toEqual([]);
  });

  it('drops a font that is not in the folder it names', async () => {
    const saved = await restoreSettings(device(), {
      customFonts: [{ ...font, path: 'other/F.ttf' }],
    });
    expect(saved.customFonts).toEqual([]);
  });

  it("drops an entry that names another entry's folder", async () => {
    const own = device({ customFonts: [font] });
    const saved = await restoreSettings(own, {
      customFonts: [font, { ...font, id: 'g', path: 'abc/G.ttf' }],
    });
    expect(saved.customFonts).toEqual([font]);
  });

  it('keeps ordinary entries', async () => {
    const entries = {
      customFonts: [font, { id: 'g', name: 'G', path: 'G.ttf' }],
      customDictionaries: [{ ...dictionary, files: { mdx: 'x.mdx', mdd: ['x 1.mdd'] } }],
    };
    expect(await restoreSettings(device(), entries)).toMatchObject(entries);
  });
});
