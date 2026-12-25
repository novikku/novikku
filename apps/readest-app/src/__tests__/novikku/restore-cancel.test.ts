import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RunControl } from '@/novikku/runControl';
import {
  createBackupZip,
  createBackupZipToFile,
  restoreFromBackupZip,
  saveBackupFile,
} from '@/services/backupService';
import { approveAll, bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH } from './restoreHarness';

/** P0-20a: a cancelled backup or restore leaves everything as it was. */

const native = vi.hoisted(() => ({
  on: false,
  invoke: vi.fn(async () => {}),
  save: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: native.save }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => native.on,
}));
vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: native.invoke }));
vi.mock('@/services/statistics/statisticsDb', () => ({
  StatisticsDb: {
    open: async () => ({ getEventsForPush: async () => ({ books: [], events: [] }) }),
  },
}));
vi.mock('@/services/vocabulary/persistence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/vocabulary/persistence')>()),
  readVocabularyFile: async () => [],
}));

beforeEach(() => {
  native.on = false;
  native.invoke.mockClear();
});

const files = {
  'library.json': JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]),
  'settings.json':
    '{"webdav":{"enabled":true,"serverUrl":"https://dav.sender.example","password":"x"}}',
  [`${HASH}/Book.epub`]: 'the first book',
  [`${HASH}/config.json`]: '{"location":"a"}',
  [`${OTHER_HASH}/Book.epub`]: 'the second book',
  [`${OTHER_HASH}/config.json`]: '{"location":"b"}',
};
/** The first book is known, so its config is merged; the second is new. */
const own = { books: [bookRow(HASH)] };

type Stage = 'reading' | 'question' | 'checking a new book' | 'merging a known book';

/** A restore cancelled at `stage`, and what it wrote. */
const cancelAt = async (stage: Stage) => {
  const target = memoryDevice(own);
  const run = new RunControl();
  if (stage === 'reading') run.cancel();
  const restoring = restoreFromBackupZip(
    target.appService,
    await damagedZip(files),
    (_current, _total, name) => {
      if (stage === 'checking a new book' && name === `${OTHER_HASH}/config.json`) run.cancel();
      if (stage === 'merging a known book' && name === `${HASH}/config.json`) run.cancel();
    },
    undefined,
    async (changes) => {
      if (stage === 'question') run.cancel();
      return approveAll(changes);
    },
    run,
  );
  await restoring.catch(() => {});
  return target;
};

describe('cancelling a restore', () => {
  it.each<Stage>([
    'reading',
    'question',
    'checking a new book',
    'merging a known book',
  ])('writes nothing when cancelled while %s', async (stage) => {
    const { writes } = await cancelAt(stage);
    expect(writes).toEqual([]);
  });

  it('writes nothing of a settings backup cancelled while it reads', async () => {
    const target = memoryDevice();
    const run = new RunControl();
    run.cancel();
    await restoreFromBackupZip(
      target.appService,
      await damagedZip({ 'settings.json': '{}' }),
      undefined,
      undefined,
      undefined,
      run,
    ).catch(() => {});
    expect(target.writes).toEqual([]);
  });

  it('stops reading at the config it was checking', async () => {
    const hashes = Array.from({ length: 30 }, (_, i) => i.toString(16).padStart(32, '0'));
    const many: Record<string, string> = {
      'library.json': JSON.stringify(hashes.map((hash) => bookRow(hash))),
    };
    for (const hash of hashes) many[`${hash}/config.json`] = '{"location":"a"}';
    const target = memoryDevice();
    const run = new RunControl();
    let steps = 0;
    await restoreFromBackupZip(
      target.appService,
      await damagedZip(many),
      () => {
        steps++;
        run.cancel();
      },
      undefined,
      undefined,
      run,
    ).catch(() => {});
    // A step is counted before its config is read: no other is.
    expect(steps).toBe(1);
    expect(target.writes).toEqual([]);
  });

  it('is refused once the first write starts, and the restore finishes', async () => {
    const target = memoryDevice(own);
    const run = new RunControl();
    let refused: boolean | undefined;
    target.mocks.createDir = vi.fn(async () => {
      refused = !run.cancel();
    });
    const result = await restoreFromBackupZip(
      target.appService,
      await damagedZip(files),
      undefined,
      undefined,
      undefined,
      run,
    );
    expect(refused).toBe(true);
    expect(result).toMatchObject({ booksAdded: 1, booksUpdated: 1, settingsRestored: true });
  });
});

describe('cancelling a backup', () => {
  const device = (run: RunControl) => {
    const readFile = vi.fn(async () => {
      run.cancel();
      return new ArrayBuffer(1);
    });
    return {
      readFile,
      appService: {
        loadLibraryBooks: async () => [bookRow(HASH), bookRow(OTHER_HASH)],
        loadSettings: async () => ({}),
        resolveFilePath: async () => '/data/Books',
        readDirectory: async () => [
          { path: `${HASH}/Book.epub`, size: 1 },
          { path: `${OTHER_HASH}/Book.epub`, size: 1 },
        ],
        readFile,
      } as unknown as import('@/types/system').AppService,
    };
  };

  it('saves nothing when cancelled as the last book is read into memory', async () => {
    const run = new RunControl();
    const { appService, readFile } = device(run);
    let reads = 0;
    readFile.mockImplementation(async () => {
      if (++reads === 2) run.cancel();
      return new ArrayBuffer(1);
    });
    const saveFile = vi.fn(async () => true);
    Object.assign(appService, { saveFile });
    await expect(saveBackupFile(appService, 'a.zip', {}, undefined, run)).rejects.toThrow(
      'cancelled',
    );
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('opens no save dialog for a run already left', async () => {
    native.on = true;
    const run = new RunControl();
    run.cancel();
    const { appService } = device(run);
    await expect(saveBackupFile(appService, 'a.zip', {}, undefined, run)).rejects.toThrow(
      'cancelled',
    );
    expect(native.save).not.toHaveBeenCalled();
  });

  it('leaves the staged file of a later run in place on iOS', async () => {
    native.on = true;
    const run = new RunControl();
    const { appService } = device(run);
    const deleteFile = vi.fn(async () => {});
    Object.assign(appService, {
      isIOSApp: true,
      createDir: async () => {},
      deleteFile,
      // Cancelled while the books are listed, after the run has its staged name.
      readDirectory: async () => {
        run.cancel();
        return [];
      },
    });
    await expect(saveBackupFile(appService, 'a.zip', {}, undefined, run)).rejects.toThrow(
      'cancelled',
    );
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('stops reading books into the archive built in memory', async () => {
    const run = new RunControl();
    const { appService, readFile } = device(run);
    await expect(createBackupZip(appService, {}, undefined, run)).rejects.toThrow('cancelled');
    expect(readFile).toHaveBeenCalledTimes(1);
  });

  it('never starts the native writer', async () => {
    native.on = true;
    const run = new RunControl();
    const { appService } = device(run);
    run.cancel();
    await expect(
      createBackupZipToFile(appService, '/picked/backup.zip', {}, undefined, run),
    ).rejects.toThrow('cancelled');
    expect(native.invoke).not.toHaveBeenCalled();
  });

  it('can no longer be cancelled once the native writer runs', async () => {
    native.on = true;
    const run = new RunControl();
    const { appService } = device(run);
    let refused: boolean | undefined;
    native.invoke.mockImplementationOnce(async () => {
      refused = !run.cancel();
    });
    await createBackupZipToFile(appService, '/picked/backup.zip', {}, undefined, run);
    expect(refused).toBe(true);
  });
});
