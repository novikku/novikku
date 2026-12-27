import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '@/services/environment';
import LibraryAudioDialog from '@/app/library/components/LibraryAudioDialog';
import { loadLibraryAudio } from '@/services/tts/libraryAudio';
import { ttsDownloadManager } from '@/services/tts/ttsDownloadManager';
import { BookTTSCacheStore } from '@/services/tts/providers/bookCacheStore';
import { EdgeSpeechProvider } from '@/services/tts/providers/edge';
import { useSettingsStore } from '@/store/settingsStore';
import { useTTSDownloadStore } from '@/store/ttsDownloadStore';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import type { Book } from '@/types/book';

/** An audio download waits until the user has chosen an online voice. */

vi.unmock('@/novikku/readestServices');

vi.mock('@/context/EnvContext', () => {
  const env = { appService: {} };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
const dialogOpen = vi.hoisted(() => vi.fn());
vi.mock('@/services/tts/libraryAudio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/tts/libraryAudio')>()),
  openLibraryAudio: dialogOpen,
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: unknown }) => children,
}));

const app = {
  resolveNativeBookFilePath: async () => undefined,
  loadBookContent: async () => ({
    file: new File(
      [readFileSync(resolve(__dirname, '../fixtures/data/sample-alice.epub'))],
      'alice.epub',
    ),
  }),
  loadBookConfig: async () => ({ viewSettings: {} }),
} as unknown as AppService;
const open = () => loadLibraryAudio(app, { hash: 'alice' } as Book, false);

beforeEach(() => {
  useSettingsStore.setState({ settings: { globalViewSettings: {} } as SystemSettings });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(BookTTSCacheStore.prototype, 'canStoreDownloads').mockResolvedValue(true);
  vi.spyOn(BookTTSCacheStore.prototype, 'open').mockResolvedValue();
  vi.spyOn(EdgeSpeechProvider.prototype, 'init').mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  useTTSDownloadStore.setState({ items: {} });
});

it('leaves a queued chapter waiting while no online voice is chosen', async () => {
  const chapter = { key: 'a', label: 'A', depth: 0, startSection: 0, endSection: 1 };
  const id = useTTSDownloadStore.getState().enqueue(chapter, 'alice', 10);
  const opener = vi.fn(() => open);
  ttsDownloadManager.resumeLibraryDownloads(opener);
  await vi.waitFor(() => expect(opener).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(useTTSDownloadStore.getState().items[id]?.status).toBe('pending');
  expect(EdgeSpeechProvider.prototype.init).not.toHaveBeenCalled();
  ttsDownloadManager.resumeLibraryDownloads(null);
});

it('says in the library to choose an online voice first', async () => {
  dialogOpen.mockRejectedValue(new Error('No online voice chosen'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  render(createElement(LibraryAudioDialog, { books: [{ hash: 'a' } as Book], onClose: () => {} }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Offline audio uses an online voice. Choose one in Settings > TTS first.',
  );
});
