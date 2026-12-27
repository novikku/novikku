import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import { bookRow, HASH, type Loose, OTHER_HASH, restoreLibrary } from './restoreHarness';

/** P0-25: a sync compares dates, so a restore takes none that is later than itself. */

const NOW = Date.UTC(2026, 11, 27);
const PAST = NOW - 1000;
const FUTURE = NOW + 10 * 365 * 24 * 3600 * 1000;

beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const CONFIG_DATES = [
  'updatedAt',
  'lastSyncedAtConfig',
  'lastSyncedAtNotes',
  'lastPushedAtConfig',
  'lastPushedAtNotes',
];
const ITEM_DATES = ['createdAt', 'updatedAt', 'deletedAt'];
const ROW_DATES = [
  ...ITEM_DATES,
  'fileSyncDeletionRequestedAt',
  'uploadedAt',
  'downloadedAt',
  'coverDownloadedAt',
  'coverUpdatedAt',
  'syncedAt',
  'lastUpdated',
  'groupUpdatedAt',
  'readingStatusUpdatedAt',
  'metadataUpdatedAt',
  'absDownloadedAt',
];
const dated = (keys: string[], date: unknown): Loose =>
  Object.fromEntries(keys.map((key) => [key, date]));
const pick = (from: unknown, keys: string[]): Loose =>
  Object.fromEntries(keys.map((key) => [key, (from as Loose)[key]]));

const file = (date: unknown) => ({
  [`${HASH}/config.json`]: JSON.stringify({
    ...dated(CONFIG_DATES, date),
    progress: [5, 10],
    booknotes: [{ id: 'n', type: 'annotation', cfi: 'c', note: 'x', ...dated(ITEM_DATES, date) }],
    viewSettings: {
      proofreadRules: [
        { id: 'r', scope: 'book', pattern: 'a', replacement: 'b', ...dated(ITEM_DATES, date) },
      ],
    },
  }),
});

describe.each([
  ['a new book', {}],
  ['a book the device has', { books: [bookRow(HASH)] }],
  ['a book deleted on the device', { books: [bookRow(HASH, { deletedAt: PAST })] }],
])('the dates of %s', (_label, own: { books?: Book[] }) => {
  it.each([
    ['later than the restore are those of the restore', FUTURE, NOW],
    ['of an honest backup stay as they are', PAST, PAST],
  ])('in its config, notes and rules that are %s', async (_name, date, expected) => {
    const { config } = await restoreLibrary([bookRow(HASH)], file(date), own);
    const restored = config();
    expect(pick(restored, CONFIG_DATES)).toEqual(dated(CONFIG_DATES, expected));
    expect(pick(restored.booknotes[0], ITEM_DATES)).toEqual(dated(ITEM_DATES, expected));
    const [rule] = restored.viewSettings.proofreadRules;
    expect(pick(rule, ITEM_DATES)).toEqual(dated(ITEM_DATES, expected));
  });
});

describe('the dates of a library row', () => {
  it.each([
    ['later than the restore are those of the restore', FUTURE, NOW],
    ['of an honest backup stay as they are', PAST, PAST],
  ])('that are %s', async (_name, date, expected) => {
    const { saved } = await restoreLibrary([bookRow(HASH, dated(ROW_DATES, date))], {});
    expect(pick(saved[0], ROW_DATES)).toEqual(dated(ROW_DATES, expected));
  });

  it('do not put a book of the device in the future', async () => {
    const { saved } = await restoreLibrary(
      [bookRow(HASH, { updatedAt: FUTURE }), bookRow(OTHER_HASH, { updatedAt: FUTURE })],
      {},
      { books: [bookRow(HASH), bookRow(OTHER_HASH, { deletedAt: PAST })] },
    );
    // One that comes back is put a millisecond above its deletion.
    expect(saved.map((row) => row.updatedAt - NOW)).toEqual([0, 1]);
  });
});

it('drops a date that is not a number from a config and its notes', async () => {
  const { config } = await restoreLibrary([bookRow(HASH)], file('9999-01-01'));
  expect(config().updatedAt).toBeUndefined();
  expect(config().booknotes[0]).toEqual({ id: 'n', type: 'annotation', cfi: 'c', note: 'x' });
});
