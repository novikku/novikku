// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Google Drive, OneDrive and Dropbox sign in with an OAuth client. Novikku has
 * none yet, so it offers none of them, whatever a restored setting says, and
 * never falls back to Readest's. vitest.setup.ts gives upstream's tests a client.
 */
vi.unmock('@/novikku/readestServices');
vi.unmock('@/novikku/oauthClients');

// The app's own strings are loaded over fetch, and asked for again for seconds when
// that fails, as it does here. A slow run would find them in a test's fake fetch.
vi.mock('i18next-http-backend', () => ({
  default: {
    type: 'backend',
    read: (_lng: string, _ns: string, done: (error: null, strings: object) => void) =>
      done(null, {}),
  },
}));

const platform = vi.hoisted(() => ({ tauri: true }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isWebAppPlatform: () => !platform.tauri,
  isTauriAppPlatform: () => platform.tauri,
}));
vi.mock('@/utils/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/access')>()),
  isCloudSyncAllowed: () => true,
}));
vi.mock('@/utils/bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/bridge')>()),
  isSyncKeychainAvailable: async () => ({ available: true }),
  getSecureItem: async () => ({ value: null }),
  setSecureItem: async () => ({ success: true }),
  clearSecureItem: async () => ({ success: true }),
}));
vi.mock('@/context/EnvContext', () => {
  const env = {
    envConfig: { getAppService: async () => ({ saveSettings: vi.fn() }) },
    appService: { hasWindow: false, isDesktopApp: true, isMacOSApp: true },
  };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useAppRouter', () => ({ useAppRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: 'free', quotas: [], customizationPurchased: false }),
}));
const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => {
  const router = { replace };
  return { useRouter: () => router };
});
vi.mock('@/app/reader/hooks/useBooksManager', () => ({ default: () => ({}) }));
vi.mock('@/app/opds/components/CatalogManager', () => ({ CatalogManager: () => null }));
vi.mock('@/components/settings/integrations/GoogleDriveForm', () => ({
  default: () => <div>sync page</div>,
}));
vi.mock('@/components/settings/integrations/OneDriveForm', () => ({
  default: () => <div>sync page</div>,
}));
vi.mock('@/components/settings/integrations/HardcoverForm', () => ({
  default: () => <div>hardcover page</div>,
}));
vi.mock('@/components/settings/integrations/DropboxForm', () => ({
  default: () => <div>sync page</div>,
}));

import DropboxCallback from '@/app/dropbox-callback/layout';
import GDriveCallback from '@/app/gdrive-callback/layout';
import HardcoverConnect from '@/app/hardcover/connect/layout';
import OneDriveCallback from '@/app/onedrive-callback/layout';
import BookMenu from '@/app/reader/components/sidebar/BookMenu';
import IntegrationsPanel from '@/components/settings/IntegrationsPanel';
import { isOAuthSyncOffered } from '@/novikku/oauthSync';
import { isHardcoverConnected } from '@/services/hardcover';
import {
  getActiveFileSyncBackends,
  getCloudSyncProviders,
  getEnabledFileSyncBackends,
} from '@/services/sync/cloudSyncProvider';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { getFlowConnectors } from '@/services/sync/dataFlow/connectors';
import {
  createFileSyncProvider,
  resetFileSyncProviderCache,
} from '@/services/sync/file/providerRegistry';
import { runDropboxConnect } from '@/services/sync/providers/dropbox/dropboxConnect';
import { buildDropboxOAuthConfig } from '@/services/sync/providers/dropbox/dropboxOAuthConfig';
import { runGoogleDriveConnect } from '@/services/sync/providers/gdrive/googleDriveConnect';
import { buildMicrosoftOAuthConfig } from '@/services/sync/providers/onedrive/microsoftOAuthConfig';
import { runOneDriveConnect } from '@/services/sync/providers/onedrive/onedriveConnect';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useSidebarStore } from '@/store/sidebarStore';
import type { SystemSettings } from '@/types/settings';

type Kind = 'gdrive' | 'onedrive' | 'dropbox';
const PROVIDERS = [
  {
    kind: 'gdrive',
    name: 'Google Drive',
    native: 'NEXT_PUBLIC_GOOGLE_CLIENT_ID',
    web: 'NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID',
    connect: runGoogleDriveConnect,
    Callback: GDriveCallback,
  },
  {
    kind: 'onedrive',
    name: 'OneDrive',
    native: 'NEXT_PUBLIC_MICROSOFT_CLIENT_ID',
    web: 'NEXT_PUBLIC_MICROSOFT_CLIENT_ID',
    connect: runOneDriveConnect,
    Callback: OneDriveCallback,
  },
  {
    kind: 'dropbox',
    name: 'Dropbox',
    native: 'NEXT_PUBLIC_DROPBOX_APP_KEY',
    web: 'NEXT_PUBLIC_DROPBOX_APP_KEY',
    connect: runDropboxConnect,
    Callback: DropboxCallback,
  },
] satisfies {
  kind: Kind;
  name: string;
  native: string;
  web: string;
  connect: () => Promise<unknown>;
  Callback: React.FC<{ children: React.ReactNode }>;
}[];
const VARIABLES = [
  ...new Set(PROVIDERS.flatMap(({ native, web }) => [native, web])),
  'NEXT_PUBLIC_HARDCOVER_CLIENT_ID',
];

// Every provider switched on and connected, as a backup or another window may say.
const on = { enabled: true, accountLabel: 'reader@example.com', syncBooks: true };
const settings = {
  version: 1,
  webdav: { ...on, serverUrl: 'https://dav.example.com', username: 'reader' },
  s3: on,
  icloud: on,
  googleDrive: on,
  onedrive: on,
  dropbox: on,
  hardcover: {
    enabled: true,
    autoSync: true,
    accessToken: '',
    oauth: { accessToken: 'a', refreshToken: 'r', expiresAt: 0 },
  },
} as unknown as SystemSettings;

beforeEach(() => {
  platform.tauri = true;
  // An empty value is what a workflow passes for a secret that isn't set.
  for (const name of VARIABLES) vi.stubEnv(name, '');
  resetFileSyncProviderCache();
  useSettingsStore.setState({ settings, requestedSubPage: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const openSubPage = (kind: string) => {
  useSettingsStore.setState({ requestedSubPage: kind as never });
  render(<IntegrationsPanel />);
};
const connectorIds = () =>
  getFlowConnectors({
    settings,
    signedIn: false,
    plan: 'free',
    absServers: [],
    opdsCatalogs: [],
    envConfig: {},
  } as unknown as Parameters<typeof getFlowConnectors>[0]).map(({ id }) => id);

describe.each([true, false])('without a client of our own (native: %s)', (tauri) => {
  beforeEach(() => {
    platform.tauri = tauri;
  });

  it('leaves the other providers a setting has switched on', () => {
    expect(getEnabledFileSyncBackends(settings)).toEqual(['webdav', 's3', 'icloud']);
    expect(getActiveFileSyncBackends(settings, 'free')).toEqual(['webdav', 's3', 'icloud']);
    expect(getCloudSyncProviders(settings)).toEqual(['webdav', 's3', 'icloud']);
    expect(connectorIds()).toEqual(expect.arrayContaining(['webdav', 's3']));
  });

  it('shows WebDAV and S3, and iCloud on a Mac', () => {
    render(<IntegrationsPanel />);
    for (const name of ['WebDAV', 'S3 Storage', 'iCloud'])
      expect(screen.getByText(name)).toBeTruthy();
  });

  describe.each(PROVIDERS)('$name', ({ kind, name, connect, Callback }) => {
    it('is not offered', () => {
      expect(isOAuthSyncOffered(kind)).toBe(false);
      render(<IntegrationsPanel />);
      expect(screen.queryByText(name)).toBeNull();
    });

    it('has no page', () => {
      openSubPage(kind);
      expect(screen.queryByText('sync page')).toBeNull();
      expect(screen.getByText('WebDAV')).toBeTruthy();
    });

    it('is no connector in Data Flow', () => {
      expect(connectorIds()).not.toContain(kind);
    });

    it('is not built and does not sign in', async () => {
      expect(await createFileSyncProvider(kind, settings)).toBeNull();
      await expect(connect()).rejects.toThrow(/not configured/);
    });

    it('has a callback page that only goes to the library', async () => {
      render(
        <Callback>
          <div>callback</div>
        </Callback>,
      );
      expect(screen.queryByText('callback')).toBeNull();
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/library'));
    });
  });

  it('does not open Google Drive for the old name of the sync page', () => {
    openSubPage('cloudsync');
    expect(screen.queryByText('sync page')).toBeNull();
    expect(screen.getByText('WebDAV')).toBeTruthy();
  });
});

describe.each(PROVIDERS)('with a client of our own, $name', (provider) => {
  const { kind, name, native, web, Callback } = provider;

  it.each([true, false])('is offered (native: %s)', async (tauri) => {
    platform.tauri = tauri;
    vi.stubEnv(tauri ? native : web, 'ours.apps.googleusercontent.com');
    expect(isOAuthSyncOffered(kind)).toBe(true);
    expect(getEnabledFileSyncBackends(settings)).toContain(kind);
    expect(connectorIds()).toContain(kind);
    expect(await createFileSyncProvider(kind, settings)).not.toBeNull();
    openSubPage(kind);
    expect(screen.getByText('sync page')).toBeTruthy();
    cleanup();
    render(<IntegrationsPanel />);
    expect(screen.getByText(name)).toBeTruthy();
    cleanup();
    render(
      <Callback>
        <div>callback</div>
      </Callback>,
    );
    expect(screen.getByText('callback')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});

// Hardcover isn't storage, but it signs in with an OAuth client too.
describe('Hardcover', () => {
  // The client ID is read when the module loads.
  const loadOAuth = async () => {
    vi.resetModules();
    return import('@/services/hardcover/hardcoverOAuth');
  };
  const tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: 0 };
  let request: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;
  beforeEach(() => {
    platform.tauri = false;
    request = vi.fn(async () => Response.json({ access_token: 'new', device_code: 'd' }));
    vi.stubGlobal('fetch', request);
  });
  afterEach(() => vi.unstubAllGlobals());
  const toHardcover = () =>
    request.mock.calls.filter(([url]) => String(url).startsWith('https://api.hardcover.app/'));

  it('has no row, page or connector without a client of our own', async () => {
    render(<IntegrationsPanel />);
    expect(screen.getByText('Readwise')).toBeTruthy();
    expect(screen.queryByText('Hardcover')).toBeNull();
    cleanup();
    openSubPage('hardcover');
    expect(screen.queryByText('hardcover page')).toBeNull();
    expect(connectorIds()).not.toContain('hardcover');
    cleanup();
    render(
      <HardcoverConnect>
        <div>connect</div>
      </HardcoverConnect>,
    );
    expect(screen.queryByText('connect')).toBeNull();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/library'));
  });

  it('takes a stored connection for none without a client of our own', () => {
    // Every sync, the link dialog and the sync status ask this before a request.
    expect(isHardcoverConnected(settings.hardcover)).toBe(false);
    // A token pasted into an older version is no exception.
    expect(isHardcoverConnected({ ...settings.hardcover, accessToken: 'pasted' })).toBe(false);
  });

  it.each(['', 'ours'])('is in the menu of a book only with a client of our own (%j)', (client) => {
    vi.stubEnv('NEXT_PUBLIC_HARDCOVER_CLIENT_ID', client);
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        readwise: { enabled: true },
        hardcover: settings.hardcover,
      } as unknown as SystemSettings,
    });
    useSidebarStore.setState({ sideBarBookKey: 'book1' });
    useReaderStore.setState({
      bookKeys: ['book1'],
      viewStates: { book1: { viewSettings: {} } },
    } as unknown as Partial<ReturnType<typeof useReaderStore.getState>>);
    render(<BookMenu />);
    expect(screen.getByText('Readwise Sync')).toBeTruthy();
    expect(!!screen.queryByText('Hardcover Sync')).toBe(!!client);
  });

  it('sends no sign-in, renewal or sign-out without a client of our own', async () => {
    const oauth = await loadOAuth();
    await expect(oauth.startDeviceAuth()).rejects.toThrow('not_configured');
    await expect(oauth.refreshHardcoverTokens(tokens)).rejects.toThrow('not_configured');
    await oauth.revokeHardcoverTokens(tokens);
    expect(toHardcover()).toEqual([]);
  });

  it('is offered with a client of our own, and signs in with it', async () => {
    vi.stubEnv('NEXT_PUBLIC_HARDCOVER_CLIENT_ID', 'ours');
    expect(isHardcoverConnected(settings.hardcover)).toBe(true);
    expect(connectorIds()).toContain('hardcover');
    render(<IntegrationsPanel />);
    expect(screen.getByText('Hardcover')).toBeTruthy();
    cleanup();
    openSubPage('hardcover');
    expect(screen.getByText('hardcover page')).toBeTruthy();

    const oauth = await loadOAuth();
    expect(toHardcover()).toEqual([]);
    await oauth.startDeviceAuth();
    await oauth.refreshHardcoverTokens(tokens);
    await oauth.revokeHardcoverTokens(tokens);
    const clients = toHardcover().map(([, { body }]) =>
      new URLSearchParams(String(body)).get('client_id'),
    );
    expect(clients).toEqual(['ours', 'ours', 'ours']);
  });
});

it('returns to a link scheme of our own', () => {
  expect(buildMicrosoftOAuthConfig('ours')).toMatchObject({
    redirectUri: 'novikku-onedrive://auth',
    redirectScheme: 'novikku-onedrive',
  });
  expect(buildDropboxOAuthConfig('ours')).toMatchObject({
    redirectUri: 'novikku-dropbox://auth',
    redirectScheme: 'novikku-dropbox',
  });
});
