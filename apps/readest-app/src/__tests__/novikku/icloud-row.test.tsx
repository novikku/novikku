// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';

/**
 * A reachable iCloud that was never turned on is "Available" in Novikku, not
 * "Configured": nothing was set up.
 */

vi.unmock('@/novikku/readestServices');

const h = vi.hoisted(() => ({
  reachable: true,
  env: { envConfig: {}, appService: { osPlatform: 'macos', isMacOSApp: true } },
  router: { push: () => {}, replace: () => {} },
}));

vi.mock('@/context/EnvContext', () => ({ useEnv: () => h.env }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: 'pro', customizationPurchased: false }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/services/sync/providers/icloud/buildICloudProvider', () => ({
  isICloudSupportedPlatform: () => true,
  buildICloudProvider: async () => null,
}));
vi.mock('@/utils/bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/bridge')>()),
  getICloudContainerStatus: async () => ({ available: h.reachable, documentsPath: '/docs' }),
}));
vi.mock('@/app/opds/components/CatalogManager', () => ({ CatalogManager: () => null }));

import IntegrationsPanel from '@/components/settings/IntegrationsPanel';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { useSettingsStore } from '@/store/settingsStore';

/** The status line of the iCloud row. */
const statusOf = async (reachable: boolean, enabled: boolean) => {
  h.reachable = reachable;
  useSettingsStore.setState({
    settings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      icloud: { enabled, syncBooks: true },
    } as SystemSettings,
  });
  await act(async () => {
    render(<IntegrationsPanel />);
  });
  return screen.getByText('iCloud').nextElementSibling?.textContent;
};

afterEach(cleanup);

describe('the iCloud row', () => {
  it('says Available when iCloud is off and reachable', async () => {
    expect(await statusOf(true, false)).toBe('Available');
  });

  it('says Not connected when iCloud is unreachable', async () => {
    expect(await statusOf(false, false)).toBe('Not connected');
  });

  it('says what upstream says when iCloud is on', async () => {
    expect(await statusOf(true, true)).toBe('Active');
  });
});
