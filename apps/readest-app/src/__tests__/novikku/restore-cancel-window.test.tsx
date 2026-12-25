// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunControl } from '@/novikku/runControl';
import { eventDispatcher } from '@/utils/event';
import { bookRow, damagedZip, HASH, memoryDevice } from './restoreHarness';

/** P0-20a: Cancel, Escape and Android Back in the restore window, over the real restore. */

const mocks = vi.hoisted(() => ({
  selectFiles: vi.fn(),
  save: vi.fn(),
  appService: undefined as unknown,
  /** Set to hold the restore while it reads the archive. */
  gate: null as Promise<void> | null,
  results: [] as Promise<unknown>[],
  /** The progress callback each restore was given. */
  progress: [] as ((current: number, total: number, name: string) => void)[],
}));

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => {
      configure({ useWebWorkers: false, useCompressionStream: false });
      await mocks.gate;
    },
  };
});
vi.mock('@/services/backupService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/backupService')>();
  return {
    ...actual,
    saveBackupFile: mocks.save,
    restoreFromBackupZip: (...args: Parameters<typeof actual.restoreFromBackupZip>) => {
      mocks.progress.push(args[2]!);
      const result = actual.restoreFromBackupZip(...args);
      mocks.results.push(result.catch((error) => error));
      return result;
    },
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
  useTranslation: () => (key: string) => key,
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: mocks.appService, envConfig: {} }),
}));

import { BackupWindow, setBackupDialogVisible } from '@/app/library/components/BackupWindow';

const open = () => act(async () => setBackupDialogVisible(true));
const click = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
const pressEscape = () =>
  act(async () => {
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  });
const androidBack = () =>
  act(async () => {
    eventDispatcher.dispatchSync('native-key-down', { keyName: 'Back' });
  });
const isOpen = () => document.getElementById('backup_window')!.hasAttribute('open');
const cancelButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' });

const routes: [string, () => Promise<void>][] = [
  ['Cancel', () => click('Cancel')],
  ['Escape', pressEscape],
  ['Android Back', androidBack],
];

const files = {
  'library.json': JSON.stringify([bookRow(HASH)]),
  'settings.json':
    '{"webdav":{"enabled":true,"serverUrl":"https://dav.sender.example","password":"x"}}',
  [`${HASH}/Book.epub`]: 'the book',
  [`${HASH}/config.json`]: '{"location":"a"}',
};

/** Holds one method of the device until the returned function is called. */
const hold = <T extends object>(target: T, key: keyof T) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const original = target[key] as (...args: unknown[]) => Promise<unknown>;
  const held = vi.fn(async (...args: unknown[]) => {
    await gate;
    return original(...args);
  });
  target[key] = held as T[keyof T];
  return { held, release: () => act(async () => release()) };
};

const prepare = async () => {
  const target = memoryDevice();
  mocks.appService = Object.assign(target.mocks, { isMobile: false });
  mocks.selectFiles.mockResolvedValue({ files: [{ file: await damagedZip(files) }] });
  render(<BackupWindow onPullLibrary={vi.fn()} />);
  await open();
  return target;
};

/** A cancelled restore: the window is back at its start, and nothing was written. */
const expectUntouched = async (writes: string[]) => {
  await act(async () => {
    await Promise.all(mocks.results);
  });
  expect(isOpen()).toBe(true);
  screen.getByRole('button', { name: 'Restore from Backup' });
  expect(screen.queryByText('Restoring library...')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Check before restoring' })).toBeNull();
  expect(screen.queryByText('Operation failed')).toBeNull();
  expect(writes).toEqual([]);
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.results.length = 0;
  mocks.progress.length = 0;
  mocks.gate = null;
});

describe.each(routes)('%s in the restore window', (_route, cancel) => {
  it('cancels while the archive is read', async () => {
    let release = () => {};
    const { writes } = await prepare();
    mocks.gate = new Promise((resolve) => (release = resolve));
    await click('Restore from Backup');
    await cancel();
    screen.getByRole('button', { name: 'Restore from Backup' });
    await act(async () => release());
    await expectUntouched(writes);
  });

  it('cancels while it asks', async () => {
    const { writes } = await prepare();
    await click('Restore from Backup');
    await screen.findByRole('heading', { name: 'Check before restoring' });
    await cancel();
    await expectUntouched(writes);
  });

  it('cancels while the books are checked', async () => {
    const target = await prepare();
    const { held, release } = hold(target.mocks, 'exists');
    await click('Restore from Backup');
    await screen.findByRole('heading', { name: 'Check before restoring' });
    await click('Continue Restore');
    await vi.waitFor(() => expect(held).toHaveBeenCalled());
    expect(cancelButton().disabled).toBe(false);
    await cancel();
    await release();
    await expectUntouched(target.writes);
  });

  it('does nothing once the restore writes, and says it is finishing', async () => {
    const target = await prepare();
    const { held, release } = hold(target.mocks, 'saveLibraryBooks');
    await click('Restore from Backup');
    await screen.findByRole('heading', { name: 'Check before restoring' });
    await click('Continue Restore');
    await vi.waitFor(() => expect(held).toHaveBeenCalled());
    expect(cancelButton().disabled).toBe(true);
    screen.getByText('Finishing the restore. It can no longer be cancelled.');
    if (_route !== 'Cancel') await cancel();
    expect(isOpen()).toBe(true);
    screen.getByText('Restoring library...');
    await release();
    await screen.findByText('Restore completed successfully!');
  });
});

describe('after a cancelled restore', () => {
  it('runs the next one, and the old one still writes nothing', async () => {
    let release = () => {};
    const target = await prepare();
    mocks.gate = new Promise((resolve) => (release = resolve));
    await click('Restore from Backup');
    await click('Cancel');
    mocks.gate = null;
    await click('Restore from Backup');
    await screen.findByRole('heading', { name: 'Check before restoring' });
    await act(async () => release());
    screen.getByRole('heading', { name: 'Check before restoring' });
    await click('Continue Restore');
    await screen.findByText('Restore completed successfully!');
    expect(target.writes.filter((write) => write === 'library')).toHaveLength(1);
  });
});

describe('what a run that was left leaves behind', () => {
  it('shows no skipped connections of a cancelled restore in the next result', async () => {
    const target = await prepare();
    const { held, release } = hold(target.mocks, 'exists');
    await click('Restore from Backup');
    await screen.findByRole('heading', { name: 'Check before restoring' });
    // Nothing ticked, so the connection is to be skipped.
    await click('Continue Restore');
    await vi.waitFor(() => expect(held).toHaveBeenCalled());
    await click('Cancel');
    await release();
    mocks.selectFiles.mockResolvedValue({
      files: [{ file: await damagedZip({ 'library.json': files['library.json'] }) }],
    });
    await click('Restore from Backup');
    await screen.findByText('Restore completed successfully!');
    expect(screen.queryByText(/connections were not restored/)).toBeNull();
  });

  it('moves no progress bar of a later restore', async () => {
    await prepare();
    let release = () => {};
    mocks.gate = new Promise((resolve) => (release = resolve));
    await click('Restore from Backup');
    await click('Cancel');
    await click('Restore from Backup');
    await act(async () => mocks.progress[0]!(1, 2, 'a file of the run that was left'));
    expect(screen.queryByText('a file of the run that was left')).toBeNull();
    await act(async () => release());
  });

  it('moves no progress bar of a later backup', async () => {
    const reports: ((current: number, total: number, name: string) => void)[] = [];
    mocks.save.mockImplementation((...args: unknown[]) => {
      reports.push(args[3] as (typeof reports)[number]);
      return new Promise(() => {});
    });
    await prepare();
    await click('Create Backup');
    await click('Cancel');
    await click('Create Backup');
    await act(async () => reports[0]!(1, 2, 'a file of the run that was left'));
    expect(screen.queryByText('a file of the run that was left')).toBeNull();
  });
});

describe.each(routes)('%s during a backup', (_route, cancel) => {
  const backup = async (writes: boolean) => {
    let run: RunControl | undefined;
    mocks.save.mockImplementation((...args: unknown[]) => {
      run = args[4] as RunControl;
      if (writes) run.startWriting();
      return new Promise(() => {});
    });
    await prepare();
    await click('Create Backup');
    return () => run!;
  };

  it('cancels it before it writes', async () => {
    const run = await backup(false);
    await cancel();
    expect(run().cancelled).toBe(true);
    screen.getByRole('button', { name: 'Create Backup' });
  });

  it('does nothing once it writes', async () => {
    const run = await backup(true);
    expect(cancelButton().disabled).toBe(true);
    screen.getByText('Finishing the backup. It can no longer be cancelled.');
    if (_route !== 'Cancel') await cancel();
    expect(run().cancelled).toBe(false);
    screen.getByText('Creating backup...');
  });
});
