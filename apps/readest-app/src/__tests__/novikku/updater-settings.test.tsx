import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileSystem } from '@/types/system';

// Settings as Novikku ships them. The mocks are those of
// src/__tests__/components/settings/ControlPanelUpdateReset.test.tsx.
vi.unmock('@/novikku/readestServices');

const mocks = vi.hoisted(() => ({ updater: 'on', hasUpdater: true }));
vi.mock('@/novikku/flags', () => ({
  get UPDATER() {
    return mocks.updater;
  },
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    // The panel saves its settings when it opens.
    envConfig: { getAppService: async () => ({ saveSettings: async () => {} }) },
    appService: {
      isMobileApp: false,
      get hasUpdater() {
        return mocks.hasUpdater;
      },
      getDefaultViewSettings: () => defaultViewSettings,
    },
  }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
const state = vi.hoisted(() => (value: object) => {
  const store = () => value;
  return Object.assign(store, { getState: store });
});
vi.mock('@/store/readerStore', () => ({
  useReaderStore: state({
    bookKeys: [],
    getView: () => null,
    getViews: () => [],
    getViewSettings: () => undefined,
    getViewState: () => undefined,
    setViewSettings: () => {},
    recreateViewer: () => {},
  }),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: state({
    getBookData: () => undefined,
    getConfig: () => undefined,
    saveConfig: () => {},
  }),
}));
vi.mock('@/hooks/useEinkMode', () => ({ useEinkMode: () => ({ applyEinkMode: vi.fn() }) }));
vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
  getInitializedAppService: () => null,
}));
vi.mock('@/utils/share', () => ({ canShareText: () => true }));
vi.mock('@/utils/telemetry', () => ({
  hasTelemetry: () => false,
  optInTelemetry: vi.fn(),
  optOutTelemetry: vi.fn(),
}));
vi.mock('@/components/settings/PageTurnerSettings', () => ({ default: () => null }));
vi.mock('@/utils/style', () => ({ getStyles: () => '' }));
vi.mock('@/app/reader/hooks/useCapturedTurn', () => ({ applyPageTurnAttributes: vi.fn() }));

import ControlPanel from '@/components/settings/ControlPanel';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { getDefaultViewSettings } from '@/services/settingsService';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';

const defaultViewSettings = getDefaultViewSettings({
  fs: {} as FileSystem,
  isMobile: false,
  isEink: false,
  isAppDataSandbox: false,
});

describe('the update settings', () => {
  beforeEach(() => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SYSTEM_SETTINGS,
        globalViewSettings: defaultViewSettings,
      } as SystemSettings,
    });
  });
  afterEach(cleanup);
  const shown = (updater: string, hasUpdater: boolean) => {
    Object.assign(mocks, { updater, hasUpdater });
    render(<ControlPanel bookKey='' onRegisterReset={() => {}} />);
    return {
      check: screen.queryByText('Check Updates on Start') !== null,
      nightly: screen.queryByText('Nightly Builds') !== null,
    };
  };

  it('offer the check, and no nightly builds', () => {
    expect(shown('on', true)).toEqual({ check: true, nightly: false });
  });

  it('offer the check where the app only tells of updates', () => {
    expect(shown('notice', false)).toEqual({ check: true, nightly: false });
  });

  it.each([
    ['on', true],
    ['notice', false],
  ])('are reset with the others, with the flag %s', async (updater, hasUpdater) => {
    Object.assign(mocks, { updater, hasUpdater });
    const { settings } = useSettingsStore.getState();
    useSettingsStore.setState({ settings: { ...settings, autoCheckUpdates: false } });
    let reset!: () => void;
    render(<ControlPanel bookKey='' onRegisterReset={(run) => (reset = run)} />);
    await act(async () => reset());
    expect(useSettingsStore.getState().settings.autoCheckUpdates).toBe(true);
  });

  it('are not there without the updater', () => {
    expect(shown('off', false)).toEqual({ check: false, nightly: false });
  });
});
