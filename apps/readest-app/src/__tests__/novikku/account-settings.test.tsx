// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Settings screens offer nothing that needs a Readest account, with the
 * switches as Novikku ships them (vitest.setup.ts turns them on for upstream's
 * tests).
 */
vi.unmock('@/novikku/readestServices');

const platform = vi.hoisted(() => ({ tauri: false }));
const ask = vi.hoisted(() => vi.fn(async () => false));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isWebAppPlatform: () => !platform.tauri,
  isTauriAppPlatform: () => platform.tauri,
}));
vi.mock('@/utils/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/access')>()),
  isCloudSyncAllowed: () => true,
}));
vi.mock('@/context/EnvContext', () => {
  const env = {
    envConfig: { getAppService: async () => ({ saveSettings: vi.fn(), ask }) },
    appService: { hasWindow: false, isDesktopApp: true, ask },
  };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useAppRouter', () => ({ useAppRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: 'free', quotas: [], customizationPurchased: false }),
}));
vi.mock('@/app/opds/components/CatalogManager', () => ({ CatalogManager: () => null }));
// The sync forms themselves aren't under test here.
vi.mock('@/components/settings/integrations/WebDAVForm', () => ({ default: () => null }));
vi.mock('@/components/settings/integrations/S3Form', () => ({ default: () => null }));
vi.mock('@/components/settings/integrations/GoogleDriveForm', () => ({ default: () => null }));
vi.mock('@/components/settings/integrations/OneDriveForm', () => ({ default: () => null }));
vi.mock('@/components/settings/integrations/DropboxForm', () => ({ default: () => null }));
vi.mock('@/components/settings/integrations/ICloudForm', () => ({ default: () => null }));
vi.mock('@/components/settings/integrations/NotionForm', () => ({
  default: () => <div>notion form</div>,
}));
vi.mock('@/components/settings/integrations/SendToReadestForm', () => ({
  default: () => <div>send form</div>,
}));

import IntegrationsPanel from '@/components/settings/IntegrationsPanel';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';

const enabled = { enabled: true };
beforeEach(() => {
  platform.tauri = false;
  useSettingsStore.setState({
    settings: {
      version: 1,
      webdav: enabled,
      s3: enabled,
      googleDrive: enabled,
      onedrive: enabled,
      dropbox: enabled,
      icloud: enabled,
    } as unknown as SystemSettings,
    requestedSubPage: null,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const openSubPage = (subPage: string) => {
  useSettingsStore.setState({ requestedSubPage: subPage as never });
  render(<IntegrationsPanel />);
};

describe('Send to Readest', () => {
  it('has no row in Integrations', () => {
    render(<IntegrationsPanel />);
    expect(screen.getByText('OPDS Catalogs')).toBeTruthy();
    expect(screen.queryByText('Send to Readest')).toBeNull();
  });

  it('is not opened by a request for its sub-page', () => {
    openSubPage('send');
    expect(screen.queryByText('send form')).toBeNull();
    expect(screen.getByText('OPDS Catalogs')).toBeTruthy();
  });
});

describe('Notion', () => {
  it('is left out on the web build, where it needs a Readest sign-in', () => {
    render(<IntegrationsPanel />);
    expect(screen.getByText('NeoDB')).toBeTruthy();
    expect(screen.queryByText('Notion')).toBeNull();
  });

  it('is not opened by a request for its sub-page on the web build', () => {
    openSubPage('notion');
    expect(screen.queryByText('notion form')).toBeNull();
  });

  it('stays in the apps', () => {
    platform.tauri = true;
    render(<IntegrationsPanel />);
    expect(screen.getByText('Notion')).toBeTruthy();
  });
});

describe('the sync provider pages', () => {
  it.each([
    'webdav',
    's3',
    'gdrive',
    'onedrive',
    'icloud',
    'dropbox',
  ])('%s names no Readest account', async (subPage) => {
    openSubPage(subPage);
    await waitFor(() => expect(screen.getByText(/keeps a full copy/)).toBeTruthy());
    expect(screen.queryByText(/Readest/)).toBeNull();
    // A tip that is left out leaves no bullet behind.
    const bullets = [...document.querySelectorAll('ul > li')];
    expect(bullets.filter((li) => !li.textContent)).toEqual([]);
  });
});
