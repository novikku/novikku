// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

/** Share and device sign-in links that reach the app do nothing. */
vi.unmock('@/novikku/readestServices');

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@tauri-apps/plugin-deep-link', () => ({ getCurrent: async () => [] }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));
vi.mock('@/context/EnvContext', () => {
  const env = { appService: {} };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));

import { useOpenDeviceLink } from '@/hooks/useOpenDeviceLink';
import { useOpenShareLink } from '@/hooks/useOpenShareLink';
import { useLibraryStore } from '@/store/libraryStore';
import { eventDispatcher } from '@/utils/event';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const deliver = async (url: string) => {
  await eventDispatcher.dispatch('app-incoming-url', { urls: [url] });
  await new Promise((resolve) => setTimeout(resolve, 0));
};

it('shows nothing for an incoming share link', async () => {
  useLibraryStore.setState({ libraryLoaded: true });
  const toast = vi.fn();
  eventDispatcher.on('toast', toast);
  renderHook(() => useOpenShareLink());
  await deliver('novikku://share/abcdefghijklmnopqrstuv');
  eventDispatcher.off('toast', toast);
  expect(toast).not.toHaveBeenCalled();
});

it('opens no page for a device sign-in link', async () => {
  renderHook(() => useOpenDeviceLink());
  await deliver('readest://link?code=RQGF-WDCF');
  expect(push).not.toHaveBeenCalled();
});
