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
