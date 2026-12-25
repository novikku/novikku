import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZipReader } from '@zip.js/zip.js';
import { RESTORE_LIMITS } from '@/novikku/restoreLimits';
import { restoreFromBackupZip } from '@/services/backupService';
import { bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH, zipOf } from './restoreHarness';

/** P0-20a: what the restore accepts of an archive as a whole. */

const native = vi.hoisted(() => ({ on: false, invoke: vi.fn(async () => {}) }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => native.on,
}));
vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: native.invoke }));

const shipped = { ...RESTORE_LIMITS };
afterEach(() => {
  Object.assign(RESTORE_LIMITS, shipped);
  native.on = false;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const book = `${HASH}/Book.epub`;
const other = `${OTHER_HASH}/Book.epub`;
const library = JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]);
const files = { 'library.json': library, [book]: 'the first book', [other]: 'the second book' };

/** The backup with `name` in it twice: `content` is the second one. */
const twice = async (name: string, content: string, base: Record<string, string> = files) => {
  const last = name.at(-1) === '_' ? '-' : '_';
  const stand = name.slice(0, -1) + last;
  const zip = await damagedZip({ ...base, [stand]: content });
  const raw = new TextDecoder('latin1').decode(await zip.arrayBuffer());
  const patched = raw.replaceAll(stand, name);
  return new Blob([Uint8Array.from(patched, (c) => c.charCodeAt(0))]);
};

const restore = async (zip: Blob, source?: string) => {
  const target = memoryDevice();
  const result = await restoreFromBackupZip(target.appService, zip, undefined, source);
  return { ...target, result };
};

const passedToNative = () =>
  (native.invoke.mock.calls[0] as unknown as [string, { entries: string[] }])[1].entries;

describe('a name that is in the archive twice', () => {
  it('is refused with both its entries, and named as a problem', async () => {
    const { files: written, books, result } = await restore(await twice(book, 'another'));
    expect(written[book]).toBeUndefined();
    expect(books().map((row) => row.hash)).toEqual([OTHER_HASH]);
    expect(written[other]).toBe('the second book');
    expect(result.problems?.damagedBooks).toBe(1);
  });

  it.each([
    ['both entries are small', 'another', {}],
    ['the second is over the limit', 'x'.repeat(2000), { entryBytes: 1000 }],
  ])('is never passed to the native extractor when %s', async (_label, content, limits) => {
    Object.assign(RESTORE_LIMITS, limits);
    native.on = true;
    await restore(await twice(book, content), '/picked/backup.zip');
    expect(passedToNative()).toEqual([other]);
  });

  it('refuses the settings it names twice', async () => {
    const base = { ...files, 'settings.json': '{}' };
    const { writes, result } = await restore(await twice('settings.json', '{}', base));
    expect(writes).not.toContain('settings');
    expect(result.problems?.damagedFiles).toEqual(['settings.json']);
  });

  it('writes nothing when it is the only library list', async () => {
    const target = memoryDevice();
    await expect(
      restoreFromBackupZip(target.appService, await twice('library.json', '[]')),
    ).rejects.toThrow('damaged');
    expect(target.writes).toEqual([]);
  });
});

describe('two entries with the same bytes for a name', () => {
  /**
   * The second is not marked as UTF-8, so the page reads another name from it.
   * The native extractor looks entries up by their bytes.
   */
  const sameBytes = async () => {
    const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
    const blobWriter = new BlobWriter('application/zip');
    const writer = new ZipWriter(blobWriter);
    const add = (name: string, text: string, useUnicodeFileNames = true) =>
      writer.add(name, new TextReader(text), { level: 0, useUnicodeFileNames });
    await add('library.json', JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]));
    await add(`${HASH}/Bóok.epub`, 'the first book');
    await add(`${HASH}/Cóok.epub`, 'another', false);
    await add(other, 'the second book');
    await writer.close();
    const bytes = new Uint8Array(await (await blobWriter.getData()).arrayBuffer());
    const raw = new TextDecoder('latin1').decode(bytes);
    const patched = raw.replaceAll(`${HASH}/C`, `${HASH}/B`);
    return new Blob([Uint8Array.from(patched, (c) => c.charCodeAt(0))]);
  };

  it('are both refused, and given to neither reader', async () => {
    native.on = true;
    const { result } = await restore(await sameBytes(), '/picked/backup.zip');
    expect(passedToNative()).toEqual([other]);
    expect(result.problems?.damagedBooks).toBe(1);
  });
});

describe('the sizes an archive declares in all', () => {
  const tight = { totalFactor: 1, totalSlackBytes: 0 };

  it('allow a backup whose files are stored as they are', async () => {
    Object.assign(RESTORE_LIMITS, tight);
    const { result } = await restore(await damagedZip(files));
    expect(result.booksAdded).toBe(2);
  });

  it('are refused when far over the size of the archive, and nothing is written', async () => {
    Object.assign(RESTORE_LIMITS, tight);
    const target = memoryDevice();
    const zip = await zipOf({ ...files, [book]: 'x'.repeat(100_000) });
    await expect(restoreFromBackupZip(target.appService, zip)).rejects.toThrow('too large');
    expect(target.writes).toEqual([]);
  });

  it('leave room for the text parts of an honest backup', () => {
    expect(shipped.totalFactor).toBeGreaterThanOrEqual(10);
    expect(shipped.totalSlackBytes).toBeGreaterThanOrEqual(1024 ** 3);
  });
});

/** Runs `seen` for each entry as the archive is listed. */
const watchListing = (seen: (entry: { filename: string; getData?: unknown }) => void) => {
  const list = ZipReader.prototype.getEntriesGenerator;
  vi.spyOn(ZipReader.prototype, 'getEntriesGenerator').mockImplementation(async function* (
    this: ZipReader<unknown>,
    ...args
  ) {
    const entries = list.apply(this, args);
    for (;;) {
      const next = await entries.next();
      if (next.done) return next.value;
      seen(next.value);
      yield next.value;
    }
  });
};

describe('listing an archive', () => {
  it('stops at the first entry over the limit', async () => {
    Object.assign(RESTORE_LIMITS, { entries: 2 });
    let listed = 0;
    watchListing(() => listed++);
    const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}`, `file ${i}`]));
    const target = memoryDevice();
    await expect(
      restoreFromBackupZip(target.appService, await damagedZip({ ...files, ...many })),
    ).rejects.toThrow('too many files');
    expect(listed).toBe(3);
  });
});

describe('the configs of many books', () => {
  it('are each read again as they are written, so no more than one is held', async () => {
    const config = (hash: string) => `${hash}/config.json`;
    const log: string[] = [];
    watchListing((entry) => {
      const read = entry.getData as (...args: unknown[]) => Promise<unknown>;
      entry.getData = (...args: unknown[]) => {
        log.push(`read ${entry.filename}`);
        return read.apply(entry, args);
      };
    });
    const third = 'a'.repeat(32);
    const hashes = [HASH, OTHER_HASH, third];
    // The first book is known, so its config is merged; the others are new.
    const target = memoryDevice({ books: [bookRow(HASH)] });
    const write = target.mocks.writeFile;
    target.mocks.writeFile = async (path: string, base: string, content: string | ArrayBuffer) => {
      log.push(`write ${path}`);
      await write(path, base, content);
    };
    await restoreFromBackupZip(
      target.appService,
      await damagedZip({
        'library.json': JSON.stringify(hashes.map((hash) => bookRow(hash))),
        ...Object.fromEntries(
          hashes.map((hash) => [config(hash), '{"location":"a","progress":[1,2]}']),
        ),
      }),
    );
    for (const hash of hashes) {
      const at = log.indexOf(`write ${config(hash)}`);
      expect(log[at - 1]).toBe(`read ${config(hash)}`);
      expect(JSON.parse(target.files[config(hash)]!).location).toBe('a');
    }
  });
});
