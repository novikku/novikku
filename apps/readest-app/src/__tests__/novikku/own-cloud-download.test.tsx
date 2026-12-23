// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import BookItem from '@/app/library/components/BookItem';
import { useBookTransferActions } from '@/app/library/hooks/useBookTransferActions';
import type { EnvConfigType } from '@/services/environment';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';

/**
 * A book that WebDAV sync found on the reader's own server is listed without
 * its file. Upstream asks for a Readest account before it downloads one.
 */

vi.unmock('@/novikku/readestServices');

const runFileBookDownload = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/services/sync/file/runLibrarySync', () => ({
  runFileBookDownload,
  runFileBookUpload: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useMedianPageDurationSecs', () => ({ useMedianPageDurationSecs: () => null }));
vi.mock('@/components/BookCover', () => ({ default: () => null }));

const book: Book = {
  hash: 'on-webdav',
  title: 'Dune',
  author: 'Frank Herbert',
  format: 'EPUB',
  createdAt: 1,
  updatedAt: 1,
  uploadedAt: 1,
  downloadedAt: null,
};
const downloadBook = vi.fn(); // Readest Cloud's download
const updateBook = vi.fn(async () => {});
const appService = { downloadBook } as unknown as AppService;
const envConfig = { getAppService: async () => appService } as EnvConfigType;

const Shelf = () => {
  const { handleBookUpload, handleBookDownload } = useBookTransferActions(
    envConfig,
    appService,
    updateBook,
    vi.fn(),
  );
  return (
    <BookItem
      book={book}
      mode='grid'
      coverFit='crop'
      isSelectMode={false}
      bookSelected={false}
      transferProgress={null}
      handleBookUpload={handleBookUpload}
      handleBookDownload={handleBookDownload}
      showBookDetailsModal={vi.fn()}
      showTimeRemaining={false}
    />
  );
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SELF_HOSTED', 'true'); // as in .env.tauri and .env.web
  useLibraryStore.getState().setLibrary([book]);
  useSettingsStore.setState({ settings: { webdav: { enabled: true } } as SystemSettings });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it('downloads a book from the own cloud without an account', async () => {
  render(<Shelf />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Download Book' })[0]!);
  await waitFor(() => expect(runFileBookDownload).toHaveBeenCalledOnce());
  await waitFor(() => expect(updateBook).toHaveBeenCalledOnce());
  expect(downloadBook).not.toHaveBeenCalled();
});
