// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookRow, damagedZip, HASH, memoryDevice, OTHER_HASH } from './restoreHarness';

/** P0-20a: what the restore window shows, over the real restore. */

const mocks = vi.hoisted(() => ({
  selectFiles: vi.fn(),
  appService: undefined as unknown,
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
  useTranslation: () => (key: string, values?: Record<string, unknown>) =>
    key.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(values?.[name])),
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

/** Opens the window on an empty device and restores `zip`. */
const restore = async (zip: Blob) => {
  const target = memoryDevice();
  mocks.appService = Object.assign(target.mocks, { isMobile: false });
  mocks.selectFiles.mockResolvedValue({ files: [{ file: zip }] });
  render(<BackupWindow onPullLibrary={vi.fn()} />);
  await open();
  await click('Restore from Backup');
  return target;
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const files = {
  'library.json': JSON.stringify([bookRow(HASH), bookRow(OTHER_HASH)]),
  [`${HASH}/Book.epub`]: 'the first book',
  [`${OTHER_HASH}/Book.epub`]: 'the second book',
};

describe('the result of a restore', () => {
  it('says how many books could not be restored, and why', async () => {
    await restore(await damagedZip(files, [`${HASH}/Book.epub`]));
    expect(await screen.findByText('Restore finished with problems')).toBeTruthy();
    const notice = screen.getByText(/^1 books could not be fully restored: .* were not written\.$/);
    const box = notice.closest('.rounded-lg')!;
    expect(box.classList).toContain('bg-warning/10');
    expect(box.classList).toContain('eink-bordered');
    expect(box.classList).not.toContain('bg-success/10');
    expect(screen.queryByText('Restore completed successfully!')).toBeNull();
  });

  it('says a backup with a damaged library list is damaged', async () => {
    await restore(await damagedZip(files, ['library.json']));
    expect(await screen.findByText(/This backup is damaged and can't be restored\./)).toBeTruthy();
  });

  it('is a success for a good backup', async () => {
    await restore(await damagedZip(files));
    expect(await screen.findByText('Restore completed successfully!')).toBeTruthy();
    expect(screen.queryByText(/could not be fully restored/)).toBeNull();
  });
});
