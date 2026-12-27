import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RestoreProblemsNotice } from '@/novikku/RestoreProblemsNotice';
import { restoreFromBackupZip } from '@/services/backupService';
import { bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH, zipOf } from './restoreHarness';

/** P0-25: a backup is called damaged only when its bytes are wrong. */

const book = `${HASH}/Book.epub`;
const other = `${OTHER_HASH}/Book.epub`;
const files: Record<string, string> = {
  'library.json': JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]),
  'statistics.json': '{"books":[],"events":[]}',
  [book]: 'the first book',
  [other]: 'the second book',
};

/** The backup, on a drive where reading the content of these files fails with `error`. */
const unreadable = async (names: string[], error: Error, of = files) => {
  const zip = await damagedZip(of);
  const raw = new TextDecoder('latin1').decode(await zip.arrayBuffer());
  const starts = names.map((name) => raw.indexOf(of[name]!));
  const slice = zip.slice.bind(zip);
  zip.slice = (from = 0, to = zip.size) => {
    const part = slice(from, to);
    // Only the content itself: the end of the archive is read to list it.
    if (starts.includes(from)) part.arrayBuffer = () => Promise.reject(error);
    return part;
  };
  return zip;
};

const gone = new DOMException('The file could not be read', 'NotReadableError');
const noMemory = new RangeError('Array buffer allocation failed');

describe.each([
  ['a drive that is gone', gone],
  ['a file too large for the memory', noMemory],
])('a restore from %s', (_label, error) => {
  it('says that the file could not be read, and restores the others', async () => {
    const target = memoryDevice();
    const { problems, booksAdded } = await restoreFromBackupZip(
      target.appService,
      await unreadable([book, 'statistics.json'], error),
    );
    expect(problems).toMatchObject({
      damagedBooks: 0,
      damagedFiles: [],
      unreadBooks: 1,
      unreadFiles: ['statistics.json'],
    });
    expect(booksAdded).toBe(1);
    expect(target.files[book]).toBeUndefined();
    expect(target.files[other]).toBe('the second book');
    expect(target.books().map((row) => row.hash)).toEqual([OTHER_HASH]);
  });

  it.each([
    ['library list', 'library.json', files],
    ['settings alone', 'settings.json', { 'settings.json': '{"keepLogin":true}' }],
  ])('stops before it writes when it is the %s, and does not say damaged', async (_n, name, of) => {
    const target = memoryDevice();
    const zip = await unreadable([name], error, of as Record<string, string>);
    await expect(restoreFromBackupZip(target.appService, zip)).rejects.toThrow(
      'This backup could not be read. Make sure its file is still there, then try again.',
    );
    expect(target.writes).toEqual([]);
  });
});

describe('a restore from bytes that are wrong', () => {
  const change = async (zip: Blob, by: (view: DataView, raw: string) => void) => {
    const buffer = await zip.arrayBuffer();
    by(new DataView(buffer), new TextDecoder('latin1').decode(buffer));
    return new Blob([buffer]);
  };
  const long = Array.from({ length: 5000 }, (_, i) => Math.sin(i).toString(36)).join('');

  it.each([
    [
      'in the compressed data',
      (view: DataView, raw: string) => {
        const at = raw.indexOf(book) + book.length;
        // The first block of the stream gets a type that does not exist.
        for (let i = 0; i < 200; i++) view.setUint8(at + i, 0xff);
      },
    ],
    [
      'in the address of the entry',
      (view: DataView, raw: string) =>
        view.setUint32(raw.lastIndexOf(book) - 4, raw.length + 10, true),
    ],
    [
      'in the header of the entry',
      (view: DataView, raw: string) => view.setUint8(raw.indexOf(book) - 30, 0),
    ],
  ])('%s still says damaged', async (_label, by) => {
    const target = memoryDevice();
    const zip = await change(await zipOf({ ...files, [book]: long }), by);
    const { problems } = await restoreFromBackupZip(target.appService, zip);
    expect(problems).toMatchObject({ damagedBooks: 1, unreadBooks: 0 });
    expect(target.files[book]).toBeUndefined();
  });
});

it('names what could not be read in the result', () => {
  render(
    <RestoreProblemsNotice
      problems={{
        damagedBooks: 0,
        damagedFiles: [],
        unreadBooks: 2,
        unreadFiles: ['statistics.json'],
        oversizeBooks: 0,
        oversizeFiles: [],
      }}
    />,
  );
  expect(
    screen.getByText(/2 books could not be fully restored because some of their files/),
  ).toBeTruthy();
  expect(
    screen.getByText(
      'Not restored because they could not be read from the backup: statistics.json',
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/damaged/)).toBeNull();
});
