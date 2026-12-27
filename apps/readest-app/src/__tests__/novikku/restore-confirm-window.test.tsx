// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** P0-13: the restore window asks before a backup connects to a server. */

const mocks = vi.hoisted(() => ({
  selectFiles: vi.fn(),
  flushSettingsPublish: vi.fn(),
  /** Translations in use; a key without one reads as its English. */
  strings: {} as Record<string, string>,
}));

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
  useTranslation: () => (key: string, options?: Record<string, string | number>) => {
    if (!options) return mocks.strings[key] ?? key;
    const plural = key.startsWith('{{count}} connections')
      ? options['count'] === 1
        ? key.replace('connections were', 'connection was')
        : key
      : key;
    return plural.replace(/{{(\w+)}}/g, (_m, name) => String(options[name] ?? ''));
  },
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

const startRestore = async (backup: Record<string, unknown>, own: Record<string, unknown> = {}) => {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const blobWriter = new BlobWriter('application/zip');
  const writer = new ZipWriter(blobWriter);
  await writer.add('settings.json', new TextReader(JSON.stringify(backup)));
  await writer.close();
  let stored = structuredClone({
    ...DEFAULT_SYSTEM_SETTINGS,
    libraryColumns: 3,
    ...own,
  }) as SystemSettings;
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
  mocks.strings = {};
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

  const BLOCKED = "The address can't be used, so it won't be restored. It may be missing https://.";
  const blockedRow = () => screen.getByText('WebDAV').closest('li')!;

  it.each([
    'https://',
    'ftp://dav.sender.example',
  ])('shows only the kind and the reason for the address %s', async (serverUrl) => {
    await startRestore({ webdav: { ...hostile.webdav, serverUrl } });
    await screen.findByRole('heading', { name: 'Check before restoring' });
    // It won't be switched on, so it says nothing about that.
    expect(blockedRow().textContent).toBe(`WebDAV${BLOCKED}`);
    expect(screen.queryByRole('checkbox', { name: /WebDAV/ })).toBeNull();
  });

  // In a right-to-left sentence `https://.` would otherwise be reordered.
  it.each(['ar', 'fa', 'he'])('reads the schemes left to right in %s', async (lang) => {
    mocks.strings = JSON.parse(
      readFileSync(join(process.cwd(), 'public/locales', lang, 'novikku.json'), 'utf8'),
    );
    await startRestore({
      webdav: { ...hostile.webdav, serverUrl: 'https://' },
      s3: hostile.s3,
    });
    await screen.findByText('S3');
    const isolated = [...document.querySelectorAll('li bdi[dir="ltr"]')];
    expect(isolated.map((element) => element.textContent)).toEqual(['http', 'https://']);
    expect(blockedRow().textContent).toBe(`WebDAV${mocks.strings[BLOCKED]}`);
  });

  it('says what the restore does to a host the device already uses', async () => {
    await startRestore(hostile);
    await screen.findByText('dav.sender.example');
    expect(screen.queryByText('Signs in with a different account or key')).toBeNull();
    cleanup();
    await startRestore(
      {
        s3: { ...hostile.s3, endpoint: 'https://s3.example', accessKeyId: 'other', bucket: 'x' },
        kosync: {
          serverUrl: 'https://ko.example',
          username: 'me',
          userkey: 'k',
          allowSelfSignedCert: true,
          customHeaders: { 'X-Secret-Header': 'made-up-header-value' },
        },
      },
      {
        s3: { ...hostile.s3, endpoint: 'https://s3.example' },
        kosync: {
          ...DEFAULT_SYSTEM_SETTINGS.kosync,
          serverUrl: 'https://ko.example',
          username: 'me',
          userkey: 'k',
          allowSelfSignedCert: false,
        },
      },
    );
    await screen.findByText('s3.example');
    for (const line of [
      'Signs in with a different account or key',
      'Stores your data in a different place',
      "Accepts certificates that can't be verified",
      'Sends extra headers with each request',
    ]) {
      expect(screen.getByText(line)).toBeTruthy();
    }
    expect(document.body.innerHTML).not.toContain('X-Secret-Header');
    expect(document.body.innerHTML).not.toContain('made-up-header-value');
  });

  it('says when the path changes on a host the device uses', async () => {
    const webdav = { ...hostile.webdav, serverUrl: 'https://dav.shared.example/u/me' };
    await startRestore(
      {
        webdav: { ...webdav, serverUrl: 'https://dav.shared.example/u/evil' },
        opdsCatalogs: [{ id: '1', url: 'https://opds.shared.example/u/evil' }],
      },
      { webdav, opdsCatalogs: [{ id: '1', url: 'https://opds.shared.example/u/me' }] },
    );
    const dav = await screen.findByRole('checkbox', { name: /WebDAV/ });
    expect(dav.closest('li')?.textContent).toContain('Stores your data in a different place');
    const opds = screen.getByRole('checkbox', { name: /OPDS catalog/ }).closest('li');
    expect(opds?.textContent).toContain('Uses a different address on this server');
    expect(opds?.textContent).not.toContain('Stores your data');
  });

  it('asks about each custom stylesheet, unticked', async () => {
    await startRestore({
      globalViewSettings: { userUIStylesheet: 'a {}', userStylesheet: 'b {}' },
    });
    const app = await screen.findByRole('checkbox', { name: /Custom style for the app/ });
    const books = screen.getByRole('checkbox', { name: /Custom style for books/ });
    expect(app).toHaveProperty('checked', false);
    expect(books).toHaveProperty('checked', false);
    expect(
      screen.getAllByText(
        'Can load pictures and fonts from the internet, and could send out what is on screen',
      ),
    ).toHaveLength(2);
    expect(screen.getAllByText('Changes how the app looks')).toHaveLength(1);
    await press('Continue Restore');
    expect(await done()).toBeTruthy();
    expect(screen.getByText('Custom styles you did not tick were not restored.')).toBeTruthy();
    expect(screen.queryByText(/connections? (was|were) not restored/)).toBeNull();
  });

  it('says how many connections were not restored', async () => {
    await startRestore(hostile);
    fireEvent.click(await screen.findByRole('checkbox', { name: /S3/ }));
    await press('Continue Restore');
    expect(await done()).toBeTruthy();
    expect(
      screen.getByText('1 connection was not restored. This device kept its own settings.'),
    ).toBeTruthy();
  });

  it('says nothing was skipped when everything is ticked', async () => {
    await startRestore(hostile);
    fireEvent.click(await screen.findByRole('checkbox', { name: /S3/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /WebDAV/ }));
    await press('Continue Restore');
    expect(await done()).toBeTruthy();
    expect(screen.queryByText(/not restored/)).toBeNull();
  });

  it('moves focus to the question', async () => {
    await startRestore(hostile);
    const heading = await screen.findByRole('heading', { name: 'Check before restoring' });
    expect(document.activeElement).toBe(heading);
  });

  it('asks nothing for a backup with no connections', async () => {
    await startRestore({ libraryColumns: 6 });
    expect(await done()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue Restore' })).toBeNull();
  });
});
