import { describe, expect, it } from 'vitest';
import { RESTORE_LIMITS } from '@/novikku/restoreLimits';
import { bookRow, device, HASH, restoreLibrary, restoreSettings } from './restoreHarness';

/** P0-20a: no restored text is longer than the app could live with at every start. */

const long = (length: number) => 'a'.repeat(length);

const restoredRow = async (over: Record<string, unknown>) => {
  const { saved } = await restoreLibrary([bookRow(HASH, over)], {});
  return saved[0]!;
};

describe('the text of a restored library row', () => {
  it('is cut at its limit in every field', async () => {
    const huge = long(20_000);
    const row = await restoredRow({
      title: huge,
      author: huge,
      groupName: huge,
      tags: [huge, 'short'],
      metadata: {
        series: huge,
        title: { en: huge },
        author: [{ name: huge }],
        subject: [huge],
        unknownField: huge,
        opds: { publisher: huge },
      },
    });
    const metadata = row.metadata as unknown as {
      series: string;
      title: { en: string };
      author: { name: string }[];
      subject: string[];
      unknownField: string;
      opds: { publisher: string };
    };
    for (const text of [
      row.title,
      row.author,
      row.groupName!,
      row.tags![0]!,
      metadata.series,
      metadata.title.en,
      metadata.author[0]!.name,
      metadata.subject[0]!,
      metadata.unknownField,
      metadata.opds.publisher,
    ]) {
      expect(text).toHaveLength(10_000);
    }
    expect(row.tags![1]).toBe('short');
  });

  it('is cut between characters, never through one', async () => {
    const row = await restoredRow({ title: `${long(9_999)}\u{1F600} and more` });
    expect(row.title).toBe(long(9_999));
    expect(() => encodeURIComponent(row.title)).not.toThrow();
  });

  it('keeps a long description and cover picture of an honest book', async () => {
    const metadata = {
      description: long(50_000),
      coverImageUrl: `data:image/png;base64,${long(2_000_000)}`,
    };
    const row = await restoredRow({ metadata });
    expect(row.metadata).toMatchObject(metadata);
  });

  it('cuts a description and drops a cover picture beyond that', async () => {
    const row = await restoredRow({
      metadata: {
        description: long(200_000),
        coverImageUrl: `data:image/png;base64,${long(11_000_000)}`,
      },
    });
    expect(row.metadata!.description).toHaveLength(100_000);
    expect(row.metadata!.coverImageUrl).toBeUndefined();
  });
});

describe('the text of restored settings', () => {
  it('is left out where it is beyond any setting, and the device keeps its own', async () => {
    const huge = long(1_100_000);
    const restored = await restoreSettings(device({ libraryGroupBy: 'series' }), {
      libraryGroupBy: huge,
      opdsCatalogs: [{ id: 'one', name: huge, url: 'https://books.example' }],
      globalViewSettings: { uiLanguage: huge },
    });
    expect(restored.libraryGroupBy).toBe('series');
    expect(restored.globalViewSettings.uiLanguage).toBe(device().globalViewSettings.uiLanguage);
    expect(JSON.stringify(restored).length).toBeLessThan(500_000);
  });

  it('is kept when long but within the limit', async () => {
    const restored = await restoreSettings(device(), { libraryGroupBy: long(100_000) });
    expect(restored.libraryGroupBy).toHaveLength(100_000);
  });
});

describe('the text of a book’s own view settings', () => {
  it('is left out where it is beyond any setting', async () => {
    const rule = { id: 'one', pattern: 'teh', isRegex: false };
    const viewSettings = { proofreadRules: [{ ...rule, replacement: long(1_100_000) }] };
    const { config } = await restoreLibrary([bookRow(HASH)], {
      [`${HASH}/config.json`]: JSON.stringify({ viewSettings }),
    });
    expect(config().viewSettings.proofreadRules).toEqual([rule]);
  });
});

describe('the limits of the JSON parts', () => {
  it('are small for what is read before the app starts, and fit an honest library', () => {
    const MiB = 1024 ** 2;
    for (const bytes of [RESTORE_LIMITS.libraryBytes, RESTORE_LIMITS.configBytes]) {
      expect(bytes).toBeGreaterThanOrEqual(32 * MiB);
      expect(bytes).toBeLessThanOrEqual(64 * MiB);
    }
    expect(RESTORE_LIMITS.settingsBytes).toBeGreaterThanOrEqual(8 * MiB);
    expect(RESTORE_LIMITS.settingsBytes).toBeLessThanOrEqual(16 * MiB);
    expect(RESTORE_LIMITS.jsonBytes).toBe(256 * MiB);
  });
});
