import { describe, expect, it } from 'vitest';
import { restoreFromBackupZip } from '@/services/backupService';
import { bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH } from './restoreHarness';

/** P0-20a: the progress bar moves while books are checked, and ends at its end. */

const files = {
  'library.json': JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]),
  [`${HASH}/Book.epub`]: 'the first book',
  [`${HASH}/config.json`]: '{"location":"a"}',
  [`${OTHER_HASH}/Book.epub`]: 'the second book',
  [`${OTHER_HASH}/config.json`]: '{"location":"b"}',
};

const run = async (damage: string[] = []) => {
  // The first book is known, so its config is merged; the second is new.
  const target = memoryDevice({ books: [bookRow(HASH)] });
  const steps: { current: number; total: number; name: string; written: number }[] = [];
  await restoreFromBackupZip(
    target.appService,
    await damagedZip(files, damage),
    (current, total, name) => steps.push({ current, total, name, written: target.writes.length }),
  );
  return steps;
};

describe('restore progress', () => {
  it('counts every config as it is checked, before anything is written', async () => {
    const steps = await run();
    const unwritten = steps.filter((step) => step.written === 0).map((step) => step.name);
    expect(unwritten).toEqual([`${OTHER_HASH}/config.json`, `${HASH}/config.json`]);
  });

  it.each([
    ['a good backup', []],
    ['a damaged config', [`${OTHER_HASH}/config.json`]],
  ])('goes one step at a time to its end with %s', async (_label, damage) => {
    const steps = await run(damage);
    expect(steps.map((step) => step.current)).toEqual([1, 2, 3, 4]);
    expect(new Set(steps.map((step) => step.total))).toEqual(new Set([4]));
  });
});
