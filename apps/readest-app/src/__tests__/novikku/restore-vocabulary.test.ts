import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreFromBackupZip } from '@/services/backupService';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import { type Loose, memoryDevice, zipOf } from './restoreHarness';

/** P0-25: what a backup may say about the words the user looked up. */

const NOW = Date.UTC(2026, 11, 27);

beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

describe('the vocabulary of a backup', () => {
  const word = (key: string, over: Loose = {}) =>
    ({
      id: `en:${key}`,
      lang: 'en',
      key,
      word: key,
      state: 'none',
      occurrences: [{ sentence: 'Mine.', at: 5 }],
      createdAt: 5,
      modifiedAt: 5,
      deletedAt: null,
      ...over,
    }) as unknown as VocabularyEntry;

  const restore = async (backup: unknown[], own: VocabularyEntry[] = []) => {
    const { appService, files } = memoryDevice({
      files: { 'vocabulary.json': JSON.stringify({ version: 1, entries: own }) },
    });
    await restoreFromBackupZip(
      appService,
      await zipOf({
        'library.json': '[]',
        'vocabulary.json': JSON.stringify({ version: 1, entries: backup }),
      }),
    );
    return JSON.parse(files['vocabulary.json']!).entries as VocabularyEntry[];
  };

  it.each([
    ['later than the restore are those of the restore', NOW + 1, NOW],
    ['of an honest backup stay as they are', NOW - 1, NOW - 1],
  ])('has dates that are %s', async (_label, date, expected) => {
    const dated = {
      createdAt: date,
      modifiedAt: date,
      occurrences: [{ sentence: 'X.', at: date }],
    };
    const [known, added] = await restore([word('a', dated), word('b', dated)], [word('a')]);
    expect(known).toMatchObject({ createdAt: 5, modifiedAt: expected });
    expect(known!.occurrences.map(({ at }) => at)).toEqual([expected, 5]);
    expect(added).toMatchObject({ createdAt: expected, modifiedAt: expected });
    expect(added!.occurrences[0]!.at).toBe(expected);
  });

  it('deletes no word, and dates no deletion of the device later', async () => {
    const own = [word('a'), word('b', { deletedAt: 7, modifiedAt: 7, occurrences: [] })];
    const gone = { deletedAt: NOW - 1, modifiedAt: NOW - 1, occurrences: [] };
    expect(await restore([word('a', gone), word('b', gone), word('c', gone)], own)).toEqual(own);
  });
});
