// @vitest-environment happy-dom
/**
 * The updater as it ships: Readest's flows off, the window and About on the signed
 * release index. Only the request and the native side are stood in for.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@/novikku/readestServices');

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  invoke: vi.fn(),
  check: vi.fn(),
  label: 'main',
  updater: 'on',
  hasUpdater: true,
  openWindow: vi.fn(),
  autoCheckUpdates: true,
}));
vi.mock('@/novikku/flags', () => ({
  get UPDATER() {
    return mocks.updater;
  },
}));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: mocks.fetch }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke,
  Channel: class {
    onmessage?: (message: unknown) => void;
  },
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: mocks.label }) }));
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: class {
    constructor(...args: unknown[]) {
      mocks.openWindow(...args);
    }
    once() {}
  },
}));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: () => 'windows', arch: () => 'x86_64' }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn(), exit: vi.fn() }));
vi.mock('@tauri-apps/plugin-shell', () => ({ Command: { create: vi.fn() } }));
vi.mock('@tauri-apps/api/path', () => ({ desktopDir: vi.fn(), join: vi.fn() }));
vi.mock('@/utils/transfer', () => ({ tauriDownload: vi.fn() }));
vi.mock('@/utils/bridge', () => ({}));
vi.mock('@/hooks/useTranslator', () => ({ useTranslator: () => ({ translate: vi.fn() }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, params?: Record<string, unknown>) =>
    params ? s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(params[k] ?? '')) : s,
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { hasUpdater: mocks.hasUpdater } }),
}));
vi.mock('@/store/settingsStore', () => {
  const state = () => ({
    settings: { updateChannel: 'nightly', autoCheckUpdates: mocks.autoCheckUpdates },
  });
  return { useSettingsStore: Object.assign(state, { getState: state }) };
});
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => true }));
vi.mock('@/utils/version', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAppVersion: () => '0.1.0',
}));
vi.mock('@/utils/ua', () => ({ parseWebViewInfo: () => 'Chrome 148' }));
vi.mock('@/utils/misc', () => ({
  getLocale: () => 'en',
  stubTranslation: (text: string) => text,
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({ useSearchParams: () => ({ get: () => null }) }));
vi.mock('@/components/SupportLinks', () => ({ default: () => null }));
vi.mock('@/components/LegalLinks', () => ({ default: () => null }));
vi.mock('@/components/Link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ id, isOpen, title, children }: Record<string, ReactNode>) => (
    <div id={id as string} data-open={isOpen as boolean} title={title as string}>
      {children}
    </div>
  ),
}));

const APP = join(import.meta.dirname, '../../..');
const release = (version: string, status = 'normal') => ({
  version,
  date: '2026-12-24',
  status,
  notes: [`Notes of ${version}`],
  platforms: {
    'windows-x86_64-nsis': {
      manifest: `https://github.com/novikku/novikku/releases/download/v${version}/latest.json`,
      sha256: 'a'.repeat(64),
    },
  },
});
const serve = (...releases: ReturnType<typeof release>[]) => {
  const index = { kind: 'novikku-release-index', format: 1, serial: 1_766_563_200, releases };
  mocks.fetch.mockImplementation(async () => new Response(`c2ln\n${JSON.stringify(index)}`));
};
const install = vi.fn();
const native = (over: { platform?: string | null; canInstall?: boolean } = {}) =>
  mocks.invoke.mockImplementation(async (name: string, args: { index: number[] }) => {
    if (name === 'verify_release_index') {
      return new TextDecoder().decode(new Uint8Array(args.index));
    }
    if (name === 'accept_release_index') {
      return { platform: 'windows-x86_64-nsis', canInstall: true, ...over };
    }
    if (name === 'install_release') return install(args);
    return null;
  });

/** The app's modules anew: the module keeps the last check. */
const load = async () => {
  vi.resetModules();
  const [updater, about, window] = await Promise.all([
    import('@/helpers/updater'),
    import('@/components/AboutWindow'),
    import('@/components/UpdaterWindow'),
  ]);
  return { ...updater, ...about, ...window };
};
/** About and the update window, as the library page has them. */
const renderApp = async () => {
  const app = await load();
  render(
    <>
      <app.AboutWindow />
      <app.UpdaterWindow />
    </>,
  );
  return app;
};
const openAbout = async () => {
  const app = await renderApp();
  app.setAboutDialogVisible(true);
  return { ...app, button: await screen.findByRole('button', { name: 'Check Update' }) };
};
const t = (text: string) => text;
const LIST_DATE = 'Dec 24, 2025';
const RELEASES = 'https://github.com/novikku/novikku/releases';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  localStorage.clear();
  for (const mock of [mocks.fetch, mocks.invoke, mocks.check, mocks.openWindow, install]) {
    mock.mockReset();
  }
  Object.assign(mocks, {
    label: 'main',
    updater: 'on',
    hasUpdater: true,
    autoCheckUpdates: true,
  });
  native();
  serve(release('0.1.0'), release('0.1.1'), release('0.1.2'));
});
afterEach(cleanup);

describe('the update window', () => {
  it('offers the next release, with its notes and no others', async () => {
    const { checkForAppUpdates } = await renderApp();
    expect(await checkForAppUpdates(t, true, 'nightly')).toBe(true);
    expect(
      await screen.findByText('Novikku 0.1.1 is available (installed version 0.1.0).'),
    ).toBeTruthy();
    expect(screen.getByText('Notes of 0.1.1')).toBeTruthy();
    expect(screen.queryByText('Notes of 0.1.2')).toBeNull();
    expect(screen.queryByText('Notes of 0.1.0')).toBeNull();
    expect(screen.getByText(`From the release list of ${LIST_DATE}`)).toBeTruthy();
    // One request, to the index. Nothing of Readest's flows.
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it('leaves the changelog out of an offer without notes', async () => {
    serve(release('0.1.0'), { ...release('0.1.1'), notes: [] });
    const { checkForAppUpdates } = await renderApp();
    await checkForAppUpdates(t, false);
    await screen.findByText('Novikku 0.1.1 is available (installed version 0.1.0).');
    expect(screen.queryByText('Changelog')).toBeNull();
  });

  it('installs by version, and shows the progress', async () => {
    let finish!: () => void;
    install.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const { checkForAppUpdates } = await renderApp();
    await checkForAppUpdates(t, false);
    fireEvent.click(await screen.findByRole('button', { name: 'DOWNLOAD & INSTALL' }));
    const [args] = install.mock.calls[0]!;
    expect(Object.keys(args)).toEqual(['version', 'onProgress']);
    expect(args.version).toBe('0.1.1');
    args.onProgress.onmessage({ downloaded: 10 * 1024 * 1024, total: 40 * 1024 * 1024 });
    expect(await screen.findByText('Downloading 10 MB of 40 MB')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('25');
    finish();
    expect(await screen.findByText('Download finished')).toBeTruthy();
  });

  it('says that an install failed, and lets the reader try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    install.mockRejectedValue('the download has no valid signature');
    const { checkForAppUpdates } = await renderApp();
    await checkForAppUpdates(t, false);
    fireEvent.click(await screen.findByRole('button', { name: 'DOWNLOAD & INSTALL' }));
    expect(await screen.findByText('Failed to download and install update')).toBeTruthy();
    expect(screen.getByText('Open the download page').getAttribute('href')).toBe(RELEASES);
    fireEvent.click(screen.getByRole('button', { name: 'DOWNLOAD & INSTALL' }));
    await waitFor(() => expect(install).toHaveBeenCalledTimes(2));
  });

  // The window can be closed and opened again while the native side goes on.
  it('shows the install that runs when it is opened again, and starts no other', async () => {
    let fail!: (reason: string) => void;
    install.mockImplementation(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { checkForAppUpdates } = await renderApp();
    await checkForAppUpdates(t, false);
    fireEvent.click(await screen.findByRole('button', { name: 'DOWNLOAD & INSTALL' }));
    cleanup();
    const { UpdateContent } = await import('@/novikku/updater');
    render(<UpdateContent />);
    const button = await screen.findByRole('button', { name: 'DOWNLOAD & INSTALL' });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.click(button);
    expect(install).toHaveBeenCalledOnce();
    install.mock.calls[0]![0].onProgress.onmessage({ downloaded: 5 << 20, total: 10 << 20 });
    expect(await screen.findByText('Downloading 5 MB of 10 MB')).toBeTruthy();
    fail('offline');
    expect(await screen.findByText('Failed to download and install update')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'DOWNLOAD & INSTALL' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('remembers the notes that were seen with the offer', async () => {
    const { checkForAppUpdates } = await renderApp();
    await checkForAppUpdates(t, false);
    await screen.findByText('Notes of 0.1.1');
    expect(localStorage.getItem('nvkNotesShownFor')).toBe('0.1.1');
  });

  it('names the download page where the app cannot install', async () => {
    native({ canInstall: false });
    const { checkForAppUpdates } = await renderApp();
    await checkForAppUpdates(t, false);
    const link = await screen.findByText('Open the download page');
    expect(link.getAttribute('href')).toBe(
      'https://github.com/novikku/novikku/releases/tag/v0.1.1',
    );
    expect(screen.queryByRole('button', { name: 'DOWNLOAD & INSTALL' })).toBeNull();
  });

  it('says that the installed version was withdrawn', async () => {
    serve(release('0.1.0', 'withdrawn'), release('0.1.1', 'urgent'));
    const { checkForAppUpdates } = await renderApp();
    await checkForAppUpdates(t, true);
    expect(
      await screen.findByText('The version you are using was withdrawn. Please install this one.'),
    ).toBeTruthy();
    expect(screen.getByText('This is an urgent update.')).toBeTruthy();
    cleanup();
    serve(release('0.1.0', 'withdrawn'));
    const app = await renderApp();
    await app.checkForAppUpdates(t, false);
    expect(
      await screen.findByText(
        'The version you are using was withdrawn, and there is no other yet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('A new version of Novikku is available!')).toBeNull();
  });

  it('shows the notes of the installed release after an update', async () => {
    localStorage.setItem('nvkNotesShownFor', '0.0.9');
    serve(release('0.0.9'), release('0.1.0'));
    const { checkForAppUpdates } = await renderApp();
    expect(await checkForAppUpdates(t, true)).toBe(true);
    expect(await screen.findByText('Notes of 0.1.0')).toBeTruthy();
    expect(screen.getByTitle("What's New in Novikku")).toBeTruthy();
    expect(screen.queryByText('Notes of 0.0.9')).toBeNull();
  });

  it('checks by itself in a window of its own, and says so when that fails', async () => {
    vi.resetModules();
    const { UpdateContent } = await import('@/novikku/updater');
    localStorage.setItem('nvkUpdateCheckDone', String(Date.UTC(2026, 11, 1, 3)));
    mocks.fetch.mockImplementation(async () => new Response('404', { status: 404 }));
    render(<UpdateContent />);
    expect(await screen.findByText('Failed to check for updates')).toBeTruthy();
    expect(screen.getByText('Last successful check: Dec 1, 2026')).toBeTruthy();
    expect(screen.getByText('Open the download page').getAttribute('href')).toBe(RELEASES);
    expect(screen.queryByText(/nothing newer/)).toBeNull();
  });

  it('holds no link to a store', () => {
    const source = readFileSync(join(APP, 'src/components/UpdaterWindow.tsx'), 'utf8');
    const live = source.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    expect(live).not.toMatch(/apps\.apple\.com|play\.google\.com/);
  });
});

describe('Check Update in About', () => {
  it('names the date of the list when that has nothing newer', async () => {
    serve(release('0.1.0'));
    fireEvent.click((await openAbout()).button);
    expect(
      await screen.findByText(
        `The release list of ${LIST_DATE} has nothing newer for this device.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Already the latest version')).toBeNull();
  });

  it.each<[string, () => void]>([
    ['a 404', () => mocks.fetch.mockResolvedValue(new Response('', { status: 404 }))],
    ['a web page', () => mocks.fetch.mockResolvedValue(new Response('<html>\n</html>'))],
    [
      // Signed by us, for a newer app: no later check can succeed.
      'a list in a format of the future',
      () =>
        mocks.fetch.mockResolvedValue(
          new Response('c2ln\n{"kind":"novikku-release-index","format":2}'),
        ),
    ],
    [
      'a bad signature or an older list',
      () => mocks.invoke.mockRejectedValue('the release index has no valid signature'),
    ],
  ])('says that the check failed after %s', async (_, arrange) => {
    arrange();
    fireEvent.click((await openAbout()).button);
    expect(await screen.findByText('Failed to check for updates')).toBeTruthy();
    expect(screen.queryByText(/nothing newer/)).toBeNull();
    // A way out for a failure that trying again won't end.
    expect(screen.getByText('Open the download page').getAttribute('href')).toBe(RELEASES);
    expect(screen.getByRole('button', { name: 'Check Update' })).toBeTruthy();
  });

  it('opens the window for an offer', async () => {
    fireEvent.click((await openAbout()).button);
    expect(await screen.findByText('A new version of Novikku is available!')).toBeTruthy();
  });

  it('opens the update window from the window of a book', async () => {
    mocks.label = 'reader-1';
    fireEvent.click((await openAbout()).button);
    await waitFor(() => expect(mocks.openWindow).toHaveBeenCalledOnce());
    expect(mocks.openWindow.mock.calls[0]![0]).toBe('updater');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('works where a package manager updates the app, and only when asked', async () => {
    mocks.hasUpdater = false;
    native({ canInstall: false });
    const app = await openAbout();
    expect(await app.checkAppReleaseNotes(true)).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
    fireEvent.click(app.button);
    expect(await screen.findByText('Open the download page')).toBeTruthy();
  });

  it('is not there in a build without the updater', async () => {
    mocks.updater = 'off';
    const app = await renderApp();
    app.setAboutDialogVisible(true);
    await screen.findByText(/Version 0\.1\.0/);
    expect(screen.queryByRole('button', { name: 'Check Update' })).toBeNull();
  });
});

describe('a build that only tells of updates', () => {
  beforeEach(() => {
    mocks.updater = 'notice';
    mocks.hasUpdater = false;
    native({ platform: 'windows-x86_64-nsis', canInstall: false });
  });

  it('checks by itself, unless that is switched off', async () => {
    mocks.autoCheckUpdates = false;
    const app = await renderApp();
    expect(await app.checkAppReleaseNotes(true)).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.autoCheckUpdates = true;
    expect(await app.checkAppReleaseNotes(true)).toBe(true);
    expect(await screen.findByText('Open the download page')).toBeTruthy();
  });
});

describe('what the page may ask of the native side', () => {
  const read = (file: string) => readFileSync(join(APP, 'src-tauri', file), 'utf8');
  const folder = join(APP, 'src-tauri/capabilities');
  const granted = readdirSync(folder).flatMap((file) =>
    (JSON.parse(readFileSync(join(folder, file), 'utf8')).permissions as unknown[]).map((entry) =>
      typeof entry === 'string' ? entry : (entry as { identifier: string }).identifier,
    ),
  );

  it('is no command that takes an address, a key, a file or a program', () => {
    const inherited = [
      /^updater:/,
      /^shell:allow-(spawn|execute)/,
      /verify-update-signature/,
      /install-nightly-update/,
      /native-bridge:allow-install-package/,
    ];
    expect(granted.filter((name) => inherited.some((rule) => rule.test(name)))).toEqual([]);
    // Its default set grants the installer.
    expect(granted).toContain('native-bridge:deny-install-package');
    const live = `${read('build.rs')}\n${read('src/lib.rs')}`.replace(/^\s*\/\/.*$/gm, '');
    expect(live).not.toMatch(/verify_update_signature|install_nightly_update/);
  });

  // Moved away and back, the folder above a closed one brings back what was put in it.
  it('is neither to move nor to remove the folders that hold the closed ones', () => {
    const { permissions } = JSON.parse(readFileSync(join(folder, 'default.json'), 'utf8')) as {
      permissions: (string | { identifier: string; deny?: { path: string }[] })[];
    };
    for (const verb of ['fs:allow-rename', 'fs:allow-remove']) {
      expect(permissions).not.toContain(verb);
      const scoped = permissions.filter(
        (entry) => typeof entry !== 'string' && entry.identifier === verb,
      );
      expect(scoped).toEqual([
        {
          identifier: verb,
          deny: [{ path: '$APPCONFIG' }, { path: '$APPDATA' }, { path: '$APPCACHE' }],
        },
      ]);
    }
  });

  it('is ours in the main and the update window only', () => {
    expect(granted.filter((name) => /release-index|install-release/.test(name))).toEqual([]);
    const ours = JSON.parse(read('src/novikku/updater-capability.json'));
    expect(ours.windows).toEqual(['main', 'updater']);
    expect(ours.permissions).toEqual([
      'allow-verify-release-index',
      'allow-accept-release-index',
      'allow-install-release',
    ]);
    for (const name of ours.permissions as string[]) {
      const command = name.replace('allow-', '').replaceAll('-', '_');
      expect(read('build.rs')).toContain(`"${command}",`);
      expect(read('src/lib.rs')).toContain(`::${command},`);
    }
    expect(existsSync(join(APP, 'src/novikku/updater.stub.ts'))).toBe(true);
  });
});
