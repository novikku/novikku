// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunControl } from '@/novikku/runControl';
import { eventDispatcher } from '@/utils/event';

/**
 * P0-13: closing the restore window with the question open cancels the restore. Since
 * P0-20a, Escape and Back do what the question's Cancel does, and the window stays.
 * These render the real `Dialog`, whose key listener is bound once per open.
 */

const mocks = vi.hoisted(() => ({
  selectFiles: vi.fn(),
  save: vi.fn(),
  results: [] as Promise<unknown>[],
  /** Set to hold the restore before it asks. */
  gate: null as Promise<void> | null,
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
      const result = actual.restoreFromBackupZip(...args);
      mocks.results.push(result);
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

const appService = {
  isMobile: false,
  hasWindow: false,
  isIOSApp: false,
  loadLibraryBooks: vi.fn(async () => []),
  loadSettings: vi.fn(),
  saveSettings: vi.fn(),
};
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService, envConfig: {} }) }));

import { BackupWindow, setBackupDialogVisible } from '@/app/library/components/BackupWindow';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';

const QUESTION = 'Check before restoring';
const onPullLibrary = vi.fn();

const prepare = async () => {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const blobWriter = new BlobWriter('application/zip');
  const writer = new ZipWriter(blobWriter);
  const backup = {
    webdav: { enabled: true, serverUrl: 'https://dav.sender.example', password: 'made-up' },
  };
  await writer.add('settings.json', new TextReader(JSON.stringify(backup)));
  await writer.close();
  appService.loadSettings.mockImplementation(async () => structuredClone(DEFAULT_SYSTEM_SETTINGS));
  mocks.selectFiles.mockResolvedValue({ files: [{ file: await blobWriter.getData() }] });
  return render(<BackupWindow onPullLibrary={onPullLibrary} />);
};

const open = () => act(async () => setBackupDialogVisible(true));
const restore = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Restore from Backup' }));
  });
const asked = () => screen.findByRole('heading', { name: QUESTION });
const isOpen = () => document.getElementById('backup_window')!.hasAttribute('open');

const pressEscape = () =>
  act(async () => {
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  });
const androidBack = () =>
  act(async () => {
    eventDispatcher.dispatchSync('native-key-down', { keyName: 'Back' });
  });

const expectCancelled = async () => {
  await expect(mocks.results[0]).resolves.toMatchObject({ cancelled: true });
  expect(appService.saveSettings).not.toHaveBeenCalled();
  expect(onPullLibrary).not.toHaveBeenCalled();
};

/** A settled promise, or `pending` when it is still waiting. */
const stateOf = (promise: Promise<unknown> | undefined) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve('pending'), 500))]);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.results.length = 0;
  mocks.gate = null;
});

describe('closing the restore window with the question open', () => {
  it.each([
    ['Escape', pressEscape],
    ['Android Back', androidBack],
  ])('cancels the restore on %s and leaves a clean window', async (_route, close) => {
    await prepare();
    await open();
    await restore();
    await asked();
    await close();
    expect(isOpen()).toBe(true);
    expect(await stateOf(mocks.results[0])).toMatchObject({ cancelled: true });
    await close();
    expect(isOpen()).toBe(false);
    expect(await stateOf(mocks.results[0])).toMatchObject({ cancelled: true });
    await expectCancelled();

    await open();
    expect(screen.queryByRole('heading', { name: QUESTION })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue Restore' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);

    // A second restore works from the start.
    await restore();
    await asked();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue Restore' }));
    });
    expect(await screen.findByText('Settings have been restored.')).toBeTruthy();
    expect(appService.saveSettings).toHaveBeenCalledTimes(1);
  });

  it('cancels the restore when the window is unmounted', async () => {
    const view = await prepare();
    await open();
    await restore();
    await asked();
    await act(async () => view.unmount());
    expect(await stateOf(mocks.results[0])).toMatchObject({ cancelled: true });
    await expectCancelled();
  });

  it.each([
    ['stays closed', false],
    ['is open again', true],
  ])('cancels a question that arrives after the window %s', async (_label, reopen) => {
    let release = () => {};
    await prepare();
    mocks.gate = new Promise((resolve) => (release = resolve));
    await open();
    await restore();
    // Closed by the app: Escape and Back cancel a run that has written nothing.
    await act(async () => setBackupDialogVisible(false));
    if (reopen) await open();
    await act(async () => release());
    expect(await stateOf(mocks.results[0])).toMatchObject({ cancelled: true });
    await expectCancelled();
    expect(screen.queryByRole('heading', { name: QUESTION })).toBeNull();
    if (reopen) screen.getByRole('button', { name: 'Restore from Backup' });
  });
});

describe('closing the restore window while a restore or backup runs', () => {
  /** Holds the restore while it writes the settings. */
  const startWriting = async () => {
    let finish = () => {};
    await prepare();
    appService.saveSettings.mockImplementation(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    await open();
    await restore();
    await asked();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue Restore' }));
    });
    await vi.waitFor(() => expect(appService.saveSettings).toHaveBeenCalled());
    return () => act(async () => finish());
  };
  const running = () => screen.getByText('Restoring library...');

  it.each([
    ['Escape', pressEscape],
    ['Android Back', androidBack],
    ['being opened again', open],
  ])('keeps the progress on screen through %s', async (_route, close) => {
    const finish = await startWriting();
    await close();
    expect(isOpen()).toBe(true);
    running();
    expect(screen.queryByRole('button', { name: 'Restore from Backup' })).toBeNull();
    await finish();
    await screen.findByText('Restore completed successfully!');
    await pressEscape();
    expect(isOpen()).toBe(false);
  });

  it('keeps a backup on screen', async () => {
    // Writing: before that Escape cancels it.
    mocks.save.mockImplementation((...args: unknown[]) => {
      (args[4] as RunControl).startWriting();
      return new Promise(() => {});
    });
    await prepare();
    await open();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Backup' }));
    });
    await pressEscape();
    expect(isOpen()).toBe(true);
    screen.getByText('Creating backup...');
  });

  it('starts no backup while a restore picks its file and runs', async () => {
    await prepare();
    const picked = await mocks.selectFiles();
    let pick = () => {};
    mocks.selectFiles.mockReturnValue(new Promise((resolve) => (pick = () => resolve(picked))));
    mocks.save.mockReturnValue(new Promise(() => {}));
    await open();
    await restore();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Backup' }));
    });
    await act(async () => pick());
    expect(mocks.results).toHaveLength(0);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('starts no second backup while one runs', async () => {
    mocks.save.mockReturnValue(new Promise(() => {}));
    await prepare();
    await open();
    const button = screen.getByRole('button', { name: 'Create Backup' });
    // Twice before the view changes to the progress.
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('starts no second restore from a second file picker', async () => {
    await prepare();
    const picked = await mocks.selectFiles();
    const choose: (() => void)[] = [];
    mocks.selectFiles.mockImplementation(
      () => new Promise((resolve) => choose.push(() => resolve(picked))),
    );
    await open();
    await restore();
    await restore();
    await act(async () => {
      for (const pick of choose) pick();
    });
    await asked();
    expect(mocks.results).toHaveLength(1);
  });

  it('starts nothing when the window was closed while the file picker was open', async () => {
    await prepare();
    const picked = await mocks.selectFiles();
    let pick = () => {};
    mocks.selectFiles.mockReturnValue(new Promise((resolve) => (pick = () => resolve(picked))));
    await open();
    await restore();
    await pressEscape();
    await open();
    await act(async () => pick());
    expect(mocks.results).toHaveLength(0);
    screen.getByRole('button', { name: 'Restore from Backup' });
    expect(screen.queryByText('Restoring library...')).toBeNull();
  });
});
