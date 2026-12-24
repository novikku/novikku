// @vitest-environment happy-dom
import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';

/** Book menus and editors offer no web share link and no metadata search. */
vi.unmock('@/novikku/readestServices');

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { appPlatform: 'web', hasWindow: false } }),
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (n: number) => n,
  useDefaultIconSize: () => 20,
}));
vi.mock('@/hooks/useKeyDownActions', () => ({ useKeyDownActions: () => {} }));
vi.mock('@/hooks/useDefaultBookshelfCovers', () => ({
  useDefaultBookshelfCovers: () => ({ skeuomorphicCovers: false }),
}));
vi.mock('@/hooks/useFileSelector', () => ({ useFileSelector: () => ({ selectFiles: vi.fn() }) }));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
vi.mock('@/helpers/settings', () => ({ saveViewSettings: vi.fn(), saveSysSettings: vi.fn() }));
vi.mock('@/store/themeStore', () => {
  const useThemeStore = () => ({ themeMode: 'auto', isDarkMode: false, setThemeMode: vi.fn() });
  useThemeStore.getState = () => ({ isIPhoneDuo: false, duoFold: null });
  return { useThemeStore };
});
vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => null,
    getViewSettings: () => ({ paragraphMode: { enabled: false }, zoomLevel: 100 }),
    getViewState: () => ({}),
    getProgress: () => null,
    setViewSettings: vi.fn(),
  };
  const useReaderStore = () => state;
  useReaderStore.getState = () => state;
  return { useReaderStore };
});
vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({
    getConfig: () => ({}),
    getBookData: () => ({ isFixedLayout: false, book: { format: 'EPUB' } }),
  })),
}));
vi.mock('@/store/settingsStore', () => {
  const state = {
    settings: { metadataSeriesCollapsed: true, metadataOthersCollapsed: true },
    setSettingsDialogOpen: vi.fn(),
    setSettingsDialogBookKey: vi.fn(),
  };
  const useSettingsStore = () => state;
  useSettingsStore.getState = () => state;
  return { useSettingsStore };
});

import { getBookContextMenuItemIds } from '@/app/library/utils/libraryUtils';
import ViewMenu from '@/app/reader/components/ViewMenu';
import BookDetailEdit from '@/components/metadata/BookDetailEdit';
import BookDetailView from '@/components/metadata/BookDetailView';
import { DropdownProvider } from '@/context/DropdownContext';

afterEach(cleanup);

const book = {
  hash: 'abc',
  title: 'Book',
  author: 'Author',
  format: 'EPUB',
  createdAt: 0,
  updatedAt: 0,
  downloadedAt: 1,
} as Book;

describe('sharing a book by web link', () => {
  it('is not in the library context menu', () => {
    const ids = getBookContextMenuItemIds(book, { localSend: true });
    expect(ids).toContain('sendNearby');
    expect(ids).not.toContain('share');
  });

  it('is not in the reader view menu', () => {
    render(<ViewMenu bookKey='book-1' />);
    expect(screen.getByText('Settings')).toBeTruthy();
    expect(screen.queryByText('Share Book')).toBeNull();
  });

  it('is not in the book details menu', () => {
    const { container } = render(
      <DropdownProvider>
        <BookDetailView
          book={book}
          metadata={null}
          fileSize={1}
          onShare={vi.fn()}
          shareEnabled
          onDelete={vi.fn()}
          onDeleteCloudBackup={vi.fn()}
          onDeleteLocalCopy={vi.fn()}
        />
      </DropdownProvider>,
    );
    fireEvent.click(container.querySelector('button[aria-label="More Actions"]')!);
    expect(screen.getByText('Search on Goodreads')).toBeTruthy();
    expect(screen.queryByText('Share Book')).toBeNull();
  });
});

it('offers no Auto-Retrieve, which searches on a Readest server', () => {
  render(
    <BookDetailEdit
      book={book}
      metadata={{ title: 'Book', author: 'Author', language: 'en' }}
      tags={[]}
      fieldSources={{}}
      lockedFields={{}}
      fieldErrors={{}}
      searchLoading={false}
      onFieldChange={vi.fn()}
      onFieldReset={vi.fn()}
      onToggleFieldLock={vi.fn()}
      onAutoRetrieve={vi.fn()}
      onLockAll={vi.fn()}
      onUnlockAll={vi.fn()}
      onCancel={vi.fn()}
      onReset={vi.fn()}
      onSave={vi.fn()}
    />,
  );
  expect(screen.getByText('Unlock All')).toBeTruthy();
  expect(screen.queryByTitle('Auto-Retrieve Metadata')).toBeNull();
});
