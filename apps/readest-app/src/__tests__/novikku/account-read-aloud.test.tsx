// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * Read Aloud asks for no sign-in when an engine wants an account, says when the
 * system engine it defaults to has no voice for the book, and offers audio
 * downloads once the engine that reads can download.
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
      ttsLang: 'en',
      usesAudioTransport: () => false,
      stepsByPage: () => false,
      supportsLyrics: () => false,
      supportsNarrationTimeSkip: () => false,
      ttsClient: { name: 'web-speech' },
      // Only the online engine can download.
      canDownload(this: { ttsClient: { name: string } }) {
        return this.ttsClient.name === 'edge-tts';
      },
      async setVoice(this: { ttsClient: { name: string } }, voice: string) {
        if (voice === 'en-US-AriaNeural') this.ttsClient = { name: 'edge-tts' };
      },
      addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
      removeEventListener: () => {},
    } as Record<string, unknown>,
    {
      get: (target, key: string) => {
        if (key in target) return target[key];
        if (key === 'then') return undefined;
        // One answer for every call: a new promise each time would be a new
        // state for the player, and render it again by itself.
        if (!methods.has(key)) {
          const nothing = Promise.resolve(null);
          methods.set(
            key,
            vi.fn(() => nothing),
          );
        }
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
import { useTTSDownloads } from '@/app/reader/hooks/useTTSDownloads';
import { ttsDownloadManager } from '@/services/tts/ttsDownloadManager';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { eventDispatcher } from '@/utils/event';

afterEach(() => {
  cleanup();
  localStorage.clear();
  listeners.clear();
});

const player = vi.hoisted(() => ({
  setVoice: (_voice: string, _lang: string) => {},
  downloads: false,
}));

const Harness = () => {
  const tts = useTTSControl({ bookKey: 'book-1' });
  const downloads = useTTSDownloads('book-1', tts.getController, false, false);
  player.setVoice = tts.handleSetVoice;
  player.downloads = downloads.supported;
  return null;
};

const settle = (ms = 10) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const toasts = async (event: string) => {
  const toast = vi.fn();
  eventDispatcher.on('toast', toast);
  render(<Harness />);
  await settle();
  act(() => listeners.get(event)?.());
  eventDispatcher.off('toast', toast);
  return toast.mock.calls.map(([sent]) => sent.detail.message);
};

it('says the voice is not available, not to log in, when the chosen online engine fails', async () => {
  TTSUtils.setPreferredClient('edge-tts');
  expect(await toasts('tts-need-auth')).toEqual([
    'This voice is not available here. Choose another voice.',
  ]);
});

it('says nothing of the online engine failing while a system voice reads', async () => {
  expect(await toasts('tts-need-auth')).toEqual([]);
});

it('says the device has no voice for the language of the book', async () => {
  expect(await toasts('tts-no-voice')).toEqual([
    "This device has no voice for this book's language. Choose another voice in Settings > TTS.",
  ]);
});

it('offers audio downloads once the user has switched to a voice that can download', async () => {
  // As at app start: loading the queue later would render the player by itself.
  ttsDownloadManager.resumeLibraryDownloads(null);
  render(<Harness />);
  // Past the hook's take-over of the session, which renders again by itself.
  await settle(1000);
  // Two switches that change nothing: React renders once more for an equal
  // state set on a player that has just rendered, and stops after that.
  for (const voice of ['a', 'b']) {
    act(() => player.setVoice(voice, 'en'));
    // The hook takes a switch every three seconds.
    await settle(3100);
  }
  expect(player.downloads).toBe(false);
  act(() => player.setVoice('en-US-AriaNeural', 'en'));
  await settle();
  expect(player.downloads).toBe(true);
}, 15_000);
