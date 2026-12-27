/**
 * What a restore takes of the reading statistics and the vocabulary (P0-25):
 * nothing dated later than itself, which later syncs would go by, and no
 * deletion.
 */
import type { VocabularyEntry } from '@/services/vocabulary/types';
import type { PageStatEvent, StatBook } from '@/types/statistics';
import { capDates, isObject, type Loose } from './restoreValues';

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

/** The words that are not marked deleted: the device keeps its own, deleted or not. */
export function cleanVocabulary(entries: VocabularyEntry[]): VocabularyEntry[] {
  return entries.flatMap((entry) => {
    if (!isObject(entry) || entry['deletedAt']) return [];
    const word: Loose = { ...entry };
    capDates(word, ['createdAt', 'modifiedAt']);
    word['createdAt'] ??= 0;
    word['modifiedAt'] ??= 0;
    const occurrences = Array.isArray(word['occurrences']) ? word['occurrences'] : [];
    word['occurrences'] = occurrences.filter(isObject).map((occurrence) => {
      const lookup = { ...occurrence };
      capDates(lookup, ['at']);
      lookup['at'] ??= 0;
      return lookup;
    });
    return [word as unknown as VocabularyEntry];
  });
}
