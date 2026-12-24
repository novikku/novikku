// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** P0-13: the restore window asks before a backup connects to a server. */

const mocks = vi.hoisted(() => ({ selectFiles: vi.fn(), flushSettingsPublish: vi.fn() }));

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});
vi.mock('@/hooks/useScreenWakeLock', () => ({ useScreenWakeLock: vi.fn() }));
vi.mock('@/services/sync/replicaSettingsSync', () => ({
  flushSettingsPublish: mocks.flushSettingsPublish,
}));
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
    options ? key.replace(/{{(\w+)}}/g, (_m, name) => String(options[name] ?? '')) : key,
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
vi.mock('@/components/Dialog', () => ({
  __esModule: true,
  default: ({ id, children }: { id?: string; children: React.ReactNode }) => (
    <div id={id} role='dialog'>
      {children}
    </div>
  ),
}));

import { BackupWindow, setBackupDialogVisible } from '@/app/library/components/BackupWindow';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import type { SystemSettings } from '@/types/settings';

const SECRETS = ['made-up-password', 'made-up-access-id', 'made-up-secret-key', 'made-up-userinfo'];

const hostile = {
  libraryColumns: 6,
  webdav: {
    enabled: true,
    serverUrl: 'https://trusted.example:made-up-userinfo@dav.sender.example/remote',
    rootPath: '/',
    username: 'sender',
    password: 'made-up-password',
  },
  s3: {
    enabled: true,
    endpoint: 'http://s3.sender.example:9000',
    bucket: 'books',
    accessKeyId: 'made-up-access-id',
    secretAccessKey: 'made-up-secret-key',
  },
};

const onPullLibrary = vi.fn();

const startRestore = async (backup: Record<string, unknown>) => {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const blobWriter = new BlobWriter('application/zip');
  const writer = new ZipWriter(blobWriter);
  await writer.add('settings.json', new TextReader(JSON.stringify(backup)));
  await writer.close();
  let stored = structuredClone({ ...DEFAULT_SYSTEM_SETTINGS, libraryColumns: 3 }) as SystemSettings;
  appService.loadSettings.mockImplementation(async () => structuredClone(stored));
  appService.saveSettings.mockImplementation(async (next: SystemSettings) => {
    stored = next;
  });
  mocks.selectFiles.mockResolvedValue({ files: [{ file: await blobWriter.getData() }] });
  mocks.flushSettingsPublish.mockResolvedValue(undefined);
  render(<BackupWindow onPullLibrary={onPullLibrary} />);
  await act(async () => {
    setBackupDialogVisible(true);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Restore from Backup' }));
};

const press = async (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const done = () => screen.findByText('Settings have been restored.');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('BackupWindow restoring server connections', () => {
  it('lists each server by kind and host, with no secret, before applying', async () => {
    await startRestore(hostile);
    expect(await screen.findByText('dav.sender.example')).toBeTruthy();
    expect(screen.getByText('http://s3.sender.example:9000')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /WebDAV/ })).toHaveProperty('checked', false);
    expect(screen.getByRole('checkbox', { name: /S3/ })).toHaveProperty('checked', false);
    for (const secret of SECRETS) expect(document.body.innerHTML).not.toContain(secret);
    expect(appService.saveSettings).not.toHaveBeenCalled();
    expect(onPullLibrary).not.toHaveBeenCalled();
  });

  it('restores only the ticked server', async () => {
    await startRestore(hostile);
    fireEvent.click(await screen.findByRole('checkbox', { name: /S3/ }));
    await press('Continue Restore');
    expect(await done()).toBeTruthy();
    const saved = appService.saveSettings.mock.lastCall![0] as SystemSettings;
    expect(saved.s3).toMatchObject(hostile.s3);
    expect(saved.webdav).toEqual(DEFAULT_SYSTEM_SETTINGS.webdav);
    expect(saved.libraryColumns).toBe(6);
  });

  it('keeps every device connection when nothing is ticked', async () => {
    await startRestore(hostile);
    await screen.findByText('dav.sender.example');
    await press('Continue Restore');
    expect(await done()).toBeTruthy();
    const saved = appService.saveSettings.mock.lastCall![0] as SystemSettings;
    expect(saved.s3).toEqual(DEFAULT_SYSTEM_SETTINGS.s3);
    expect(saved.webdav).toEqual(DEFAULT_SYSTEM_SETTINGS.webdav);
    expect(saved.libraryColumns).toBe(6);
  });

  it('applies and syncs nothing when cancelled', async () => {
    await startRestore(hostile);
    await screen.findByText('dav.sender.example');
    await press('Cancel');
    expect(screen.getByRole('button', { name: 'Restore from Backup' })).toBeTruthy();
    expect(appService.saveSettings).not.toHaveBeenCalled();
    expect(onPullLibrary).not.toHaveBeenCalled();
  });

  it('offers no tick box for an address it cannot read', async () => {
    await startRestore({ webdav: { ...hostile.webdav, serverUrl: 'https://' } });
    expect(
      await screen.findByText("The address can't be read, so it won't be restored."),
    ).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /WebDAV/ })).toBeNull();
  });

  it('asks nothing for a backup with no connections', async () => {
    await startRestore({ libraryColumns: 6 });
    expect(await done()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue Restore' })).toBeNull();
  });
});
