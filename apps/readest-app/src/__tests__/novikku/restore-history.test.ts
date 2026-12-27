import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreFromBackupZip } from '@/services/backupService';
import { migrate } from '@/services/database/migrate';
import { getMigrations } from '@/services/database/migrations';
import { NodeDatabaseService } from '@/services/database/nodeDatabaseService';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import { type Loose, memoryDevice, zipOf } from './restoreHarness';

/** P0-25: what a backup may say about reading statistics. */

/** Not a whole second, so that the two units have different boundaries. */
const NOW = Date.UTC(2026, 11, 27) + 400;
const NOW_SECONDS = Math.floor(NOW / 1000);

beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the reading statistics of a backup', () => {
  const book = { bookMd5: 'a', title: 'A', authors: '' };
  const event = (page: number, startTime: unknown, over: Loose = {}) => ({
    bookMd5: 'a',
    page,
    startTime,
    duration: 30,
    totalPages: 9,
    ...over,
  });

  const restore = async (books: unknown[], events: unknown[]) => {
    const db = await NodeDatabaseService.open(':memory:');
    await migrate(db, getMigrations('statistics'));
    const stats = StatisticsDb.from(db);
    await stats.applyRemoteEvents(
      [book],
      [{ bookMd5: 'a', page: 1, startTime: 1000, duration: 30, totalPages: 9 }],
    );
    vi.spyOn(StatisticsDb, 'open').mockResolvedValue(stats);
    await restoreFromBackupZip(
      memoryDevice().appService,
      await zipOf({ 'library.json': '[]', 'statistics.json': JSON.stringify({ books, events }) }),
    );
    return (await stats.getEventsForPush(0)).events;
  };

  it('have no page read later than the restore, in seconds', async () => {
    const events = await restore(
      [book],
      [event(2, NOW_SECONDS), event(3, NOW_SECONDS + 1), event(4, NOW), event(5, `${NOW}`)],
    );
    expect(events.map(({ page, startTime }) => [page, startTime])).toEqual([
      [1, 1000],
      [2, NOW_SECONDS],
    ]);
  });

  it('have no speed measured later than the restore, in milliseconds', async () => {
    const speed = (startTimeMs: number) => ({
      lang: 'en',
      unit: 'words',
      count: 9,
      durationMs: 9000,
      startTimeMs,
    });
    const events = await restore([book], [event(2, 2000, { speed: [speed(NOW), speed(NOW + 1)] })]);
    expect(events[1]!.speed!.map((sample) => sample.startTimeMs)).toEqual([NOW]);
  });

  it('do not delete what the device has', async () => {
    const events = await restore([{ ...book, deletedAt: NOW_SECONDS }], [event(2, 2000)]);
    expect(events.map(({ page }) => page)).toEqual([1, 2]);
  });
});
