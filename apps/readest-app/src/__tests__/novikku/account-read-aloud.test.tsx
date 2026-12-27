// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * Read Aloud asks for no sign-in when an engine wants an account, and says when
 * the system engine it defaults to has no voice for the book.
 */
vi.unmock('@/novikku/readestServices');

// A background session for the book, which the hook adopts: the shortest way
// to a controller it listens to.
const listeners = vi.hoisted(() => new Map<string, () => void>());
const session = vi.hoisted(() => {
  const methods = new Map<string, unknown>();
  const controller = new Proxy(
    {
      kind: 'tts',
      state: 'playing',
      terminated: false,
      addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
      removeEventListener: () => {},
    } as Record<string, unknown>,
    {
      get: (target, key: string) => {
        if (key in target) return target[key];
        if (key === 'then') return undefined;
        if (!methods.has(key))
          methods.set(
            key,
            vi.fn(async () => null),
          );
        return methods.get(key);
      },
    },
  );
  return { bookKey: 'book-1', bookHash: 'book', controller };
});
vi.mock('@/services/tts/TTSSessionManager', () => ({
  getBookHashFromKey: () => 'book',
  asTTSController: (source: unknown) => source,
  ttsSessionManager: new Proxy({} as Record<string, unknown>, {
    get: (_target, key) =>
      key === 'getSessionByHash' || key === 'getActiveSession' ? () => session : vi.fn(),
  }),
  TTS_STOP_AT_CHAPTER_END: -1,
}));
vi.mock('@/context/EnvContext', () => {
  const env = { appService: { isIOSApp: false, isMobile: false }, envConfig: {} };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: Object.assign(() => ({ isDarkMode: false }), {
    getState: () => ({ isDarkMode: false }),
  }),
}));
vi.mock('@/store/readerStore', () => {
  const view = new Proxy({ isConnected: true, renderer: new EventTarget() } as object, {
    get: (target, key) => (key in target ? Reflect.get(target, key) : () => {}),
  });
  const store = {
    viewStates: {},
    bookKeys: ['book-1'],
    getView: () => view,
    getProgress: () => null,
    getViewSettings: () => ({}),
    setViewSettings: vi.fn(),
    setTTSEnabled: vi.fn(),
    setTTSLocation: vi.fn(),
  };
  const useReaderStore = (selector?: (s: typeof store) => unknown) =>
    selector ? selector(store) : store;
  useReaderStore.getState = () => store;
  return { useReaderStore };
});
vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => null,
  getBookProgress: () => null,
}));
vi.mock('@/store/bookDataStore', () => {
  const state = { getBookData: () => ({ book: { format: 'EPUB', title: 'T' } }) };
  return {
    useBookDataStore: (selector?: (s: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});
vi.mock('@/libs/mediaSession', () => ({
  TauriMediaSession: class {},
  getMediaSession: () => null,
}));

import { useTTSControl } from '@/app/reader/hooks/useTTSControl';
import { eventDispatcher } from '@/utils/event';

afterEach(cleanup);

const Harness = () => {
  useTTSControl({ bookKey: 'book-1' });
  return null;
};

it.each([
  ['instead of asking to log in', 'tts-need-auth'],
  ['when the system has no voice for the book', 'tts-no-voice'],
])('says the voice is not available %s', async (_, event) => {
  const toast = vi.fn();
  eventDispatcher.on('toast', toast);
  render(<Harness />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  act(() => listeners.get(event)!());
  eventDispatcher.off('toast', toast);
  expect(toast.mock.lastCall![0].detail.message).toBe(
    'This voice is not available here. Choose another voice.',
  );
});
