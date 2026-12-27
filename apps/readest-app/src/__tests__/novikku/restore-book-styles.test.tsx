// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookRow,
  device,
  HASH,
  type Loose,
  memoryDevice,
  OTHER_HASH,
  zipOf,
} from './restoreHarness';

/**
 * P0-19: a book's own custom styles are restored only when the user ticks the
 * one row about them.
 */

const mocks = vi.hoisted(() => ({
  selectFiles: vi.fn(),
  app: {} as Record<string, unknown>,
}));

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});
vi.mock('@/hooks/useScreenWakeLock', () => ({ useScreenWakeLock: vi.fn() }));
vi.mock('@/services/sync/replicaSettingsSync', () => ({ flushSettingsPublish: vi.fn() }));
vi.mock('@/utils/settingsSync', () => ({ broadcastGlobalSettings: vi.fn() }));
vi.mock('@/hooks/useFileSelector', () => ({
  useFileSelector: () => ({ selectFiles: mocks.selectFiles }),
}));
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: (select: (s: { setLibrary: () => void }) => unknown) =>
    select({ setLibrary: vi.fn() }),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) =>
    key.replace(/{{(\w+)}}/g, (_m, name) => String(options?.[name] ?? '')),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: mocks.app, envConfig: {} }),
}));
vi.mock('@/components/Dialog', () => ({
  __esModule: true,
  default: ({ id, children }: { id?: string; children: React.ReactNode }) => (
    <div id={id} role='dialog'>
      {children}
    </div>
  ),
}));

import { BackupWindow, setBackupDialogVisible } from '@/app/library/components/BackupWindow';
import type { ConnectionChange } from '@/novikku/restoreConnections';
import { RunControl } from '@/novikku/runControl';
import { restoreFromBackupZip } from '@/services/backupService';

const NEW_HASH = OTHER_HASH;
const THIRD = '11111111111111111111111111111111';
const FOURTH = '22222222222222222222222222222222';

const CONTENT = "p { background: url(https://restore.example/a.png) } @import 'https://x.example';";
const UI = '.header { color: red }';

const configOf = (hash: string) => `${hash}/config.json`;
const stored = (viewSettings: Loose, over: Loose = {}) => JSON.stringify({ viewSettings, ...over });
const STYLED = { userStylesheet: CONTENT, userUIStylesheet: UI, userStylesheetsUpdatedAt: 9e15 };

const backupOf = (files: Record<string, string>, hashes = [HASH, NEW_HASH]) =>
  zipOf({ 'library.json': JSON.stringify(hashes.map((hash) => bookRow(hash))), ...files });

/** The device: one book, with styles of its own. */
const own = (viewSettings: Loose = { userStylesheet: 'mine {}', userStylesheetsUpdatedAt: 5 }) =>
  memoryDevice({
    books: [bookRow(HASH)],
    files: { [configOf(HASH)]: stored(viewSettings) },
  });

const run = async (
  target: ReturnType<typeof memoryDevice>,
  zip: Blob,
  tick: boolean,
  control?: RunControl,
) => {
  let asked: ConnectionChange[] = [];
  const result = await restoreFromBackupZip(
    target.appService,
    zip,
    undefined,
    undefined,
    async (changes) => {
      asked = changes;
      return new Set(tick ? changes.map((change) => change.id) : []);
    },
    control,
  );
  const view = (hash: string) =>
    (JSON.parse(target.files[configOf(hash)] ?? '{}').viewSettings ?? {}) as Loose;
  return { asked, result, view };
};

describe('whether the restore asks about styles saved with books', () => {
  it('asks nothing when no book carries styles', async () => {
    const zip = await backupOf({
      [configOf(HASH)]: stored({ zoomLevel: 120, userStylesheet: '' }),
      [configOf(NEW_HASH)]: stored({ userUIStylesheet: '' }),
    });
    expect((await run(own(), zip, false)).asked).toEqual([]);
  });

  it("asks nothing when the styles are the device's", async () => {
    const target = own();
    const settings = device();
    settings.globalViewSettings.userStylesheet = 'global {}';
    target.mocks.loadSettings = async () => structuredClone(settings);
    const zip = await backupOf({
      [configOf(HASH)]: stored({ userStylesheet: 'mine {}' }),
      // A new book follows the device's global style.
      [configOf(NEW_HASH)]: stored({ userStylesheet: 'global {}' }),
    });
    expect((await run(target, zip, false)).asked).toEqual([]);
  });

  it('asks once, with the number of books whose styles differ', async () => {
    const target = memoryDevice({
      books: [bookRow(HASH), bookRow(FOURTH)],
      files: { [configOf(HASH)]: stored({ userStylesheet: 'mine {}' }) },
    });
    const orphan = '33333333333333333333333333333333';
    const bare = '44444444444444444444444444444444';
    const zip = await backupOf(
      {
        [configOf(HASH)]: stored({ userStylesheet: CONTENT }),
        [configOf(NEW_HASH)]: stored({ userUIStylesheet: UI }),
        [configOf(THIRD)]: stored({ zoomLevel: 120 }),
        // Not in the list, and restored: it has a book file.
        [configOf(orphan)]: stored({ userStylesheet: CONTENT }),
        [`${orphan}/book.epub`]: 'x',
        // Not restored: no book file, or a book the device has and the list leaves out.
        [configOf(bare)]: stored({ userStylesheet: CONTENT }),
        [configOf(FOURTH)]: stored({ userStylesheet: CONTENT }),
        [`${FOURTH}/book.epub`]: 'x',
      },
      [HASH, NEW_HASH, THIRD],
    );
    const { asked } = await run(target, zip, false);
    expect(asked).toMatchObject([{ kind: 'savedStyles', count: 3, appStyle: true }]);
  });

  it('asks for a backup of the library alone', async () => {
    const zip = await backupOf({ [configOf(NEW_HASH)]: stored({ userStylesheet: CONTENT }) });
    const { asked } = await run(own(), zip, false);
    expect(asked).toMatchObject([{ kind: 'savedStyles', count: 1, appStyle: false }]);
  });
});

/** Progress picks which side's config the merge starts from. */
const PROGRESS = [
  ['the device reading further', [1, 10]],
  ['the backup reading further', [9, 10]],
] as const;

describe.each(PROGRESS)('the answer, with %s', (_label, progress) => {
  const zipFor = () =>
    backupOf({
      [configOf(HASH)]: stored(STYLED, { progress }),
      [configOf(NEW_HASH)]: stored(STYLED),
    });
  const target = () => {
    const made = own();
    made.files[configOf(HASH)] = stored(
      { userStylesheet: 'mine {}', userStylesheetsUpdatedAt: 5 },
      { progress: [5, 10] },
    );
    return made;
  };

  it('unticked keeps the device styles, and a new book gets none', async () => {
    const { view, result } = await run(target(), await zipFor(), false);
    expect(view(HASH)).toMatchObject({
      userStylesheet: 'mine {}',
      userStylesheetsUpdatedAt: 5,
    });
    expect(view(HASH)).not.toHaveProperty('userUIStylesheet');
    expect(view(NEW_HASH)).toEqual({});
    expect(result.leftOut).toContain('bookStyles');
  });

  it('ticked restores both stylesheets as written, on a clock of this restore', async () => {
    const before = Date.now();
    const { view, result } = await run(target(), await zipFor(), true);
    for (const hash of [HASH, NEW_HASH]) {
      expect(view(hash)).toMatchObject({ userStylesheet: CONTENT, userUIStylesheet: UI });
      // Never the backup's clock, which could outrank every later change.
      expect(view(hash)['userStylesheetsUpdatedAt']).toBeGreaterThanOrEqual(before);
      expect(view(hash)['userStylesheetsUpdatedAt']).toBeLessThanOrEqual(Date.now());
    }
    expect(result.leftOut ?? []).not.toContain('bookStyles');
  });
});

it('ticked leaves a stylesheet the backup does not carry as the device has it', async () => {
  const target = own({ userStylesheet: 'mine {}', userUIStylesheet: 'ui {}' });
  const zip = await backupOf({
    [configOf(HASH)]: stored({ userStylesheet: CONTENT, userUIStylesheet: '' }),
  });
  const { view } = await run(target, zip, true);
  expect(view(HASH)).toMatchObject({ userStylesheet: CONTENT, userUIStylesheet: 'ui {}' });
});

it('keeps the text cap of the settings for a ticked stylesheet', async () => {
  const long = 'a'.repeat(1_000_001);
  const zip = await backupOf({
    [configOf(HASH)]: stored({ userStylesheet: long }),
    [configOf(NEW_HASH)]: stored({ userStylesheet: long, userUIStylesheet: UI }),
  });
  const { asked, view } = await run(own(), zip, true);
  expect(asked).toMatchObject([{ count: 1 }]);
  expect(view(HASH)['userStylesheet']).toBe('mine {}');
  expect(view(NEW_HASH)).not.toHaveProperty('userStylesheet');
  expect(view(NEW_HASH)['userUIStylesheet']).toBe(UI);
});

it.each([false, true])('keeps what only the device sets, ticked: %s', async (tick) => {
  const hostile = {
    ...STYLED,
    allowScript: true,
    translationEnabled: true,
    translationProvider: 'theirs',
    annotationQuickAction: 'translate',
    noteExportConfig: { useCustomTemplate: true, customTemplate: '{{ theirs }}' },
    proofreadRules: [{ id: '1', pattern: '(a+)+$', isRegex: true }],
  };
  const zip = await backupOf({
    [configOf(HASH)]: stored(hostile, { progress: [9, 10] }),
    [configOf(NEW_HASH)]: stored(hostile),
  });
  const { view, result } = await run(own({ allowScript: false }), zip, tick);
  for (const hash of [HASH, NEW_HASH]) {
    const restored = view(hash);
    expect(restored['allowScript']).toBe(hash === HASH ? false : undefined);
    expect(restored).not.toHaveProperty('translationEnabled');
    expect(restored).not.toHaveProperty('translationProvider');
    expect(restored).not.toHaveProperty('annotationQuickAction');
    expect(restored['noteExportConfig']).toEqual({});
    expect(restored['proofreadRules']).toEqual([]);
  }
  expect(result.leftOut).toEqual(
    expect.arrayContaining(['scripts', 'translation', 'sending', 'templates', 'patternRules']),
  );
});

/** What a book of the device keeps whatever its config in the backup lacks. */
const KEPT = {
  userStylesheet: 'mine {}',
  userUIStylesheet: 'ui {}',
  userStylesheetsUpdatedAt: 5,
  allowScript: false,
  zoomLevel: 130,
  proofreadRules: [{ id: '1', pattern: 'a+', isRegex: true }],
};

const UNUSABLE = [
  ['no view settings', '{"progress":[9,10]}'],
  ['view settings of null', '{"progress":[9,10],"viewSettings":null}'],
  ['a list of view settings', '{"progress":[9,10],"viewSettings":[]}'],
  ['nothing but null', 'null'],
  ['a list', '[]'],
  ['text', '"x"'],
] as const;

describe.each(UNUSABLE)('a backup config with %s', (_label, text) => {
  it.each([false, true])("keeps the device's values for a book, ticked: %s", async (tick) => {
    const target = own();
    target.files[configOf(HASH)] = stored(KEPT, { progress: [5, 10] });
    // Another book brings the row, so that there is something to tick.
    const zip = await backupOf({
      [configOf(HASH)]: text,
      [configOf(NEW_HASH)]: stored(STYLED),
    });
    const { view, result } = await run(target, zip, tick);
    expect(view(HASH)).toEqual(KEPT);
    expect(result.leftOut ?? []).not.toContain('scripts');
  });

  it("keeps the device's values for a deleted book whose folder is there", async () => {
    const target = memoryDevice({
      books: [bookRow(HASH, { deletedAt: 3 })],
      files: { [configOf(HASH)]: stored(KEPT, { progress: [5, 10] }) },
    });
    const zip = await backupOf({ [configOf(HASH)]: text, [`${HASH}/book.epub`]: 'x' }, []);
    const { view } = await run(target, zip, false);
    expect(view(HASH)).toEqual(KEPT);
  });
});

it('never removes a stylesheet for an empty one, also with the backup read further', async () => {
  const target = own({ userStylesheet: 'mine {}', userUIStylesheet: 'ui {}' });
  const zip = await backupOf({
    [configOf(HASH)]: stored(
      { userStylesheet: CONTENT, userUIStylesheet: '' },
      { progress: [9, 10] },
    ),
  });
  const { view } = await run(target, zip, true);
  expect(view(HASH)).toMatchObject({ userStylesheet: CONTENT, userUIStylesheet: 'ui {}' });
});

it.each([
  [1, 10],
  [9, 10],
])('keeps the clock of a ticked style that is unchanged, backup at page %i', async (...progress) => {
  const target = own();
  target.files[configOf(HASH)] = stored(
    { userStylesheet: 'mine {}', userStylesheetsUpdatedAt: 5 },
    { progress: [5, 10] },
  );
  const zip = await backupOf({
    [configOf(HASH)]: stored(
      { userStylesheet: 'mine {}', userStylesheetsUpdatedAt: 7 },
      { progress },
    ),
    [configOf(NEW_HASH)]: stored(STYLED),
  });
  const { asked, view } = await run(target, zip, true);
  expect(asked).toMatchObject([{ count: 1 }]);
  expect(view(HASH)['userStylesheetsUpdatedAt']).toBe(5);
});

it('does not count a book whose row in the backup is marked deleted', async () => {
  const rows = [bookRow(NEW_HASH, { deletedAt: 3 }), bookRow(THIRD)];
  const zip = await zipOf({
    'library.json': JSON.stringify(rows),
    [configOf(NEW_HASH)]: stored(STYLED),
    [`${NEW_HASH}/book.epub`]: 'x',
    [configOf(THIRD)]: stored(STYLED),
  });
  expect((await run(memoryDevice(), zip, false)).asked).toMatchObject([{ count: 1 }]);
});

it('counts the folder of a book the device has deleted', async () => {
  const target = memoryDevice({ books: [bookRow(HASH, { deletedAt: 3 })] });
  const zip = await backupOf({ [configOf(HASH)]: stored(STYLED), [`${HASH}/book.epub`]: 'x' }, []);
  expect((await run(target, zip, false)).asked).toMatchObject([{ count: 1 }]);
});

describe("a style equal to the device's global one", () => {
  const withGlobal = (target: ReturnType<typeof memoryDevice>) => {
    const settings = device();
    settings.globalViewSettings.userStylesheet = 'global {}';
    target.mocks.loadSettings = async () => structuredClone(settings);
    return target;
  };

  it.each([
    [1, 10],
    [9, 10],
  ])('is not written by a tick, backup at page %i', async (...progress) => {
    const target = withGlobal(own({}));
    const zip = await backupOf({
      [configOf(HASH)]: stored({ userStylesheet: 'global {}' }, { progress }),
      [configOf(NEW_HASH)]: stored({ userStylesheet: 'global {}', userUIStylesheet: UI }),
    });
    const { view } = await run(target, zip, true);
    expect(view(HASH)).not.toHaveProperty('userStylesheet');
    expect(view(HASH)).not.toHaveProperty('userStylesheetsUpdatedAt');
    expect(view(NEW_HASH)).not.toHaveProperty('userStylesheet');
    expect(view(NEW_HASH)['userUIStylesheet']).toBe(UI);
  });

  it('is not named as left out', async () => {
    const zip = await backupOf({ [configOf(NEW_HASH)]: stored({ userStylesheet: 'global {}' }) });
    const { asked, result, view } = await run(withGlobal(own({})), zip, false);
    expect(asked).toEqual([]);
    expect(result.leftOut ?? []).not.toContain('bookStyles');
    expect(view(NEW_HASH)).toEqual({});
  });
});

it.each([
  stored(STYLED),
  '{"progress":[9,10]}',
])("says the restore can't go on when the device's config can't be read", async (config) => {
  const target = own();
  const { readFile } = target.mocks;
  target.mocks.readFile = async (path: string) => {
    if (path === configOf(HASH)) throw new Error('EACCES: /data/Books');
    return readFile(path);
  };
  const zip = await backupOf({ [configOf(HASH)]: config, [`${HASH}/book.epub`]: 'x' });
  await expect(run(target, zip, true)).rejects.toThrow(
    "A book's settings on this device could not be read, so nothing was restored.",
  );
  expect(target.writes).toEqual([]);
});

describe('the order of a restore that was asked about styles', () => {
  const zipFor = () =>
    backupOf({
      [configOf(HASH)]: stored(STYLED),
      [configOf(NEW_HASH)]: stored(STYLED),
      [`${HASH}/book.epub`]: 'x',
      [`${NEW_HASH}/book.epub`]: 'y',
    });

  it('writes the configs after every book file', async () => {
    const target = own();
    await run(target, await zipFor(), true);
    const writes = target.writes.filter((path) => path.includes('/') && !path.startsWith('mkdir'));
    expect(writes.slice(0, 2).every((path) => path.endsWith('.epub'))).toBe(true);
    expect(writes.slice(2).sort()).toEqual([configOf(HASH), configOf(NEW_HASH)]);
  });

  it('writes nothing when the question is cancelled', async () => {
    const target = own();
    const result = await restoreFromBackupZip(
      target.appService,
      await zipFor(),
      undefined,
      undefined,
      async () => null,
    );
    expect(result.cancelled).toBe(true);
    expect(target.writes).toEqual([]);
  });

  it('can be cancelled while it looks for styles, before it asks', async () => {
    const target = own();
    const control = new RunControl();
    const { readFile } = target.mocks;
    target.mocks.readFile = async (path: string) => {
      control.cancel();
      return readFile(path);
    };
    const ask = vi.fn(async () => new Set<string>());
    await expect(
      restoreFromBackupZip(target.appService, await zipFor(), undefined, undefined, ask, control),
    ).rejects.toThrow('cancelled');
    expect(ask).not.toHaveBeenCalled();
    expect(target.writes).toEqual([]);
  });

  it("leaves the device's config when a book file cannot be written", async () => {
    const target = own();
    const mine = target.files[configOf(HASH)];
    const { writeFile } = target.mocks;
    target.mocks.writeFile = async (path: string, base: string, content: string | ArrayBuffer) => {
      if (path.endsWith('.epub')) throw new Error('disk full');
      return writeFile(path, base, content);
    };
    await expect(run(target, await zipFor(), true)).rejects.toThrow('disk full');
    expect(target.files[configOf(HASH)]).toBe(mine);
    // A new book's config is the checked one; the library does not list it.
    expect(JSON.parse(target.files[configOf(NEW_HASH)]!).viewSettings).toMatchObject({
      userStylesheet: CONTENT,
    });
    expect(target.books().map((book) => book.hash)).toEqual([HASH]);
  });
});

describe('the restore window', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const MANY = Array.from({ length: 30 }, (_, i) => i.toString(16).padStart(32, '0'));

  const start = async (hashes = [HASH, NEW_HASH]) => {
    const target = own();
    mocks.app = Object.assign(target.mocks, { isMobile: false, hasWindow: false, isIOSApp: false });
    const zip = await backupOf(
      Object.fromEntries(hashes.map((hash) => [configOf(hash), stored(STYLED)])),
      hashes,
    );
    mocks.selectFiles.mockResolvedValue({ files: [{ file: zip }] });
    render(<BackupWindow onPullLibrary={vi.fn()} />);
    await act(async () => {
      setBackupDialogVisible(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Restore from Backup' }));
    return target;
  };

  const answer = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue Restore' }));
    });
    await screen.findByText('Restore completed successfully!', undefined, { timeout: 4000 });
  };

  const row = () => screen.findByRole('checkbox', { name: /Custom styles saved with/ });

  it('shows one row for many books, unticked, saying what the styles can do', async () => {
    await start(MANY);
    expect(await row()).toHaveProperty('checked', false);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    const text = screen.getByRole('checkbox').closest('li')!.textContent;
    expect(text).toContain('Custom styles saved with 30 books');
    expect(text).toContain(
      'Can load pictures and fonts from the internet, and could send out what is on screen',
    );
    expect(text).toContain('Changes how the app looks');
  });

  it('names the styles as not restored when the row is left unticked', async () => {
    await start();
    await row();
    await answer();
    expect(screen.getByText(/Not restored from the backup/).textContent).toContain(
      'styles saved with a book',
    );
    expect(screen.queryByText(/connections? (was|were) not restored/)).toBeNull();
  });

  it('names nothing when the row is ticked', async () => {
    const target = await start();
    fireEvent.click(await row());
    await answer();
    expect(screen.queryByText(/not restored|Not restored/)).toBeNull();
    expect(JSON.parse(target.files[configOf(NEW_HASH)]!).viewSettings.userStylesheet).toBe(CONTENT);
  });
});
