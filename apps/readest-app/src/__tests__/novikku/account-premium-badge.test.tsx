// @vitest-environment happy-dom
import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * A Novikku build has no user and is built self-hosted, which unlocks every
 * premium feature, so nothing may be badged "Premium".
 */
vi.unmock('@/novikku/readestServices');

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
vi.mock('@/context/EnvContext', () => {
  const env = { envConfig: {}, appService: { hasHaptics: false } };
  return { useEnv: () => env };
});
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, values?: Record<string, unknown>) =>
    Object.entries(values ?? {}).reduce((s, [k, v]) => s.replace(`{{${k}}}`, String(v)), key),
}));
vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (size: number) => size,
  useDefaultIconSize: () => 24,
}));
// As useQuotaStats answers without a user.
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: undefined, customizationPurchased: false }),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({ getViewSettings: () => ({}), setViewSettings: vi.fn() }),
}));
vi.mock('@/store/settingsStore', () => {
  const state = { settings: { globalViewSettings: {} }, setSettings: vi.fn() };
  return { useSettingsStore: Object.assign(() => state, { getState: () => state }) };
});
vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({ getBookData: () => ({ book: { title: 'Book' } }) })),
}));
vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => null,
  getBookProgress: () => null,
}));
vi.mock('@/app/reader/components/tts/TTSChaptersView', () => ({
  default: () => <div>chapters-view</div>,
}));

import TTSPlayerSheet from '@/app/reader/components/tts/TTSPlayerSheet';

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SELF_HOSTED', 'true'));
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const downloads = {
  supported: true,
  chapters: [{ key: 'c1', label: 'One', depth: 0, startSection: 0, endSection: 1 }],
  statusOf: () => 'complete',
} as never;

it('the Offline Audio row has no Premium badge and opens the download list', () => {
  const nothing = vi.fn(async () => null);
  render(
    <TTSPlayerSheet
      bookKey='b1'
      isOpen
      ttsLang='en'
      isPlaying
      hasTimeline={false}
      audioTransport={false}
      timeoutOption={0}
      timeoutTimestamp={0}
      chapterRemainingSec={null}
      onClose={vi.fn()}
      onTogglePlay={vi.fn()}
      onBackward={vi.fn()}
      onForward={vi.fn()}
      loopState='off'
      onToggleLoop={vi.fn()}
      onGetLyricLoopRange={() => null}
      onSetRate={vi.fn()}
      clientsReady={false}
      onGetVoices={vi.fn(async () => [])}
      onSetVoice={vi.fn()}
      onGetVoiceId={() => ''}
      voiceId=''
      onSelectTimeout={vi.fn()}
      onSeek={vi.fn(async () => {})}
      onSeekPreview={vi.fn()}
      onSeekRelative={vi.fn(async () => {})}
      onGetPlaybackInfo={() => null}
      supportsLyrics={false}
      supportsNarrationTimeSkip={false}
      buffering={false}
      onGetLyrics={nothing}
      onGetActiveIndex={() => -1}
      onGetLyricPage={nothing}
      onPlayFromLyric={vi.fn(async () => {})}
      downloads={downloads}
      activeSectionIndex={null}
    />,
  );
  const row = screen.getByLabelText('Offline Audio');
  expect(screen.queryByText('Premium')).toBeNull();
  expect(screen.getByText('1 of 1 downloaded')).toBeTruthy();
  fireEvent.click(row);
  expect(screen.getByText('chapters-view')).toBeTruthy();
  expect(push).not.toHaveBeenCalled();
});
