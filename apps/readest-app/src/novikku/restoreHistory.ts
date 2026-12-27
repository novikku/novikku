/**
 * What a restore takes of the reading statistics (P0-25):
 * nothing dated later than itself, which later syncs would go by, and no
 * deletion.
 */
import type { PageStatEvent, StatBook } from '@/types/statistics';

const isPast = (date: unknown, now: number) => typeof date === 'number' && date <= now;

/** Pages are dated in seconds, the speed samples in them in milliseconds. */
export function cleanStatistics(books: StatBook[], events: PageStatEvent[]) {
  const now = Date.now();
  return {
    books: books.map(({ deletedAt: _deletedAt, ...book }) => book),
    events: events
      .filter((event) => isPast(event.startTime, now / 1000))
      .map((event) =>
        Array.isArray(event.speed)
          ? { ...event, speed: event.speed.filter((sample) => isPast(sample?.startTimeMs, now)) }
          : event,
      ),
  };
}
