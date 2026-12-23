// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AboutWindow, setAboutDialogVisible } from '@/components/AboutWindow';
import upstream from '@/novikku/upstream.json';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, params?: Record<string, unknown>) =>
    params ? s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(params[k] ?? '')) : s,
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: { updateChannel: 'stable' } }),
}));
vi.mock('@/helpers/updater', () => ({
  checkForAppUpdates: vi.fn(),
  checkAppReleaseNotes: vi.fn(),
}));
vi.mock('@/services/constants', () => ({}));
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => false }));
vi.mock('@/utils/ua', () => ({ parseWebViewInfo: () => 'Chrome 148' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/SupportLinks', () => ({ default: () => null }));
vi.mock('@/components/LegalLinks', () => ({ default: () => null }));
vi.mock('@/components/Link', () => ({
  default: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

describe('About', () => {
  afterEach(cleanup);

  it('shows the Readest version Novikku is based on', async () => {
    render(
      <>
        <div id='about_window' />
        <AboutWindow />
      </>,
    );
    setAboutDialogVisible(true);
    expect(await screen.findByText(`Based on Readest ${upstream.readest}`)).toBeTruthy();
  });
});
