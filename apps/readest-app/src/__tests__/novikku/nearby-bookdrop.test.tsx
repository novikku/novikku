// @vitest-environment happy-dom
import type React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

/**
 * Nearby BookDrop is opt-in in Novikku: until the user turns it on, nothing
 * starts the service that listens on the local network and announces the
 * device. Upstream has it on by default (vitest.setup.ts turns that switch on
 * for upstream's tests).
 */

vi.unmock('@/novikku/readestServices');

const mocks = vi.hoisted(() => ({
  env: {
    envConfig: {},
    appService: { osPlatform: 'android', isAndroidApp: true, hasContextMenu: true },
  },
  translate: (s: string, o?: Record<string, unknown>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(o?.[k] ?? '')),
  router: { push: () => {}, replace: () => {} },
  params: new URLSearchParams(),
  durations: {},
  startLocalSend: vi.fn(async () => ({ running: true, alias: 'Test Device' })),
  stopLocalSend: vi.fn(async () => {}),
  setMulticastLock: vi.fn(async (_acquire: boolean) => {}),
  menuNew: vi.fn(async (_options: unknown) => ({ popup: async () => {}, close: async () => {} })),
  selectActions: vi.fn(
    (_props: { sendNearbyEnabled?: boolean; onSendNearby?: () => void }) => null,
  ),
  resolveBookSendFile: vi.fn(async () => ({ path: '/b.epub', fileName: 'b.epub' })),
  createCollectionPack: vi.fn(async () => null),
}));

vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
  isWebAppPlatform: () => false,
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => mocks.env }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => mocks.translate }));
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: 'free', customizationPurchased: false }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.params,
}));
vi.mock('@/utils/bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/bridge')>()),
  setMulticastLock: mocks.setMulticastLock,
}));
vi.mock('@/services/localsend/service', () => ({
  startLocalSend: mocks.startLocalSend,
  stopLocalSend: mocks.stopLocalSend,
  announceLocalSend: vi.fn(async () => {}),
  listLocalSendDevices: vi.fn(async () => []),
}));
vi.mock('@/services/localsend/bookFile', () => ({
  resolveBookSendFile: mocks.resolveBookSendFile,
}));
vi.mock('@/services/pack/packService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/pack/packService')>()),
  createCollectionPack: mocks.createCollectionPack,
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/menu', () => ({
  Menu: { new: mocks.menuNew },
  MenuItem: { new: async (options: object) => options },
}));
vi.mock('@tauri-apps/plugin-os', () => ({ hostname: async () => 'host', type: () => 'android' }));
vi.mock('@/app/opds/components/CatalogManager', () => ({ CatalogManager: () => null }));
vi.mock('@/app/library/components/BookItem', () => ({ default: () => null }));
vi.mock('@/app/library/components/BookshelfDragDrop', () => ({
  BookshelfDragDrop: ({ children }: { children: React.ReactNode }) => children,
  BookshelfDragItem: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/app/library/components/BookshelfStream', () => ({ default: () => null }));
vi.mock('@/app/library/components/ShareBookDialog', () => ({ default: () => null }));
vi.mock('@/app/library/components/SelectModeActions', () => ({ default: mocks.selectActions }));
vi.mock('@/hooks/useMedianPageDurationSecs', () => ({
  useMedianPageDurationsSecs: () => mocks.durations,
}));
vi.mock('@/app/library/hooks/useSpatialNavigation', () => ({ useSpatialNavigation: () => {} }));
vi.mock('@/app/library/hooks/useOpenBook', () => ({ useOpenBook: () => ({ openBook: vi.fn() }) }));
vi.mock('overlayscrollbars-react', () => ({
  useOverlayScrollbars: () => [() => {}, () => undefined],
}));

import Bookshelf from '@/app/library/components/Bookshelf';
import BookshelfItem from '@/app/library/components/BookshelfItem';
import LocalSendManager from '@/components/localsend/LocalSendManager';
import DevicePickerDialog from '@/components/localsend/DevicePickerDialog';
import IntegrationsPanel from '@/components/settings/IntegrationsPanel';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { isLocalSendEnabled } from '@/services/localsend/devicePrefs';
import { useLibraryStore } from '@/store/libraryStore';
import { useLocalSendStore } from '@/store/localsendStore';
import { useSettingsStore } from '@/store/settingsStore';
import { eventDispatcher } from '@/utils/event';

const ENABLED_KEY = 'readest-localsend-enabled';

const book: Book = {
  hash: 'hash-1',
  format: 'EPUB',
  title: 'Test Book',
  author: 'Test Author',
  createdAt: 0,
  updatedAt: 0,
  downloadedAt: 1,
};

const noop = () => {};
const done = async () => true;

const shelf = (handleSetSelectMode: (selectMode: boolean) => void = noop) => (
  <Bookshelf
    libraryBooks={[book]}
    isSelectMode
    isSelectAll={false}
    isSelectNone={false}
    onScrollerRef={noop}
    handleImportBooks={noop}
    handleBookDownload={done}
    handleBookUpload={done}
    handleBookDelete={done}
    handleBookPurge={done}
    handleBookDeleteLocalCopy={done}
    handleSetSelectMode={handleSetSelectMode}
    handleShowDetailsBook={noop}
    handleLibraryNavigation={noop}
    handlePushLibrary={async () => {}}
    booksTransferProgress={{}}
    contentSearch={null}
    onSearchContents={noop}
  />
);

const ASK = 'Enable Nearby BookDrop in Settings to send books.';

const mount = async (ui: React.ReactElement) => {
  await act(async () => {
    render(ui);
  });
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useLocalSendStore.setState({ status: null });
  useSettingsStore.setState({ settings: DEFAULT_SYSTEM_SETTINGS as SystemSettings });
});

afterEach(cleanup);

describe('Nearby BookDrop preference in Novikku', () => {
  it('is off on a profile that never chose', () => {
    expect(isLocalSendEnabled()).toBe(false);
  });

  it('respects a stored choice', () => {
    localStorage.setItem(ENABLED_KEY, 'true');
    expect(isLocalSendEnabled()).toBe(true);
    localStorage.setItem(ENABLED_KEY, 'false');
    expect(isLocalSendEnabled()).toBe(false);
  });

  it('is off when storage cannot be read', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(isLocalSendEnabled()).toBe(false);
    read.mockRestore();
  });
});

describe('Nearby BookDrop service in Novikku', () => {
  it('does not start on first launch, and starts once turned on in Settings', async () => {
    await mount(
      <>
        <LocalSendManager />
        <IntegrationsPanel />
      </>,
    );
    const toggle = screen.getByLabelText<HTMLInputElement>('Enable Nearby BookDrop');
    expect(toggle.checked).toBe(false);
    expect(mocks.startLocalSend).not.toHaveBeenCalled();
    expect(mocks.setMulticastLock).not.toHaveBeenCalledWith(true);

    await act(async () => {
      fireEvent.click(toggle);
    });

    await waitFor(() => expect(mocks.startLocalSend).toHaveBeenCalledTimes(1));
    expect(mocks.setMulticastLock).toHaveBeenCalledWith(true);
  });

  it('starts at launch when it was left on', async () => {
    localStorage.setItem(ENABLED_KEY, 'true');
    await mount(<LocalSendManager />);
    await waitFor(() => expect(mocks.startLocalSend).toHaveBeenCalledTimes(1));
  });

  it('does not start at launch when it was left off', async () => {
    localStorage.setItem(ENABLED_KEY, 'false');
    await mount(<LocalSendManager />);
    await waitFor(() => expect(mocks.stopLocalSend).toHaveBeenCalled());
    expect(mocks.startLocalSend).not.toHaveBeenCalled();
  });
});

describe('sending to a nearby device while BookDrop is off', () => {
  it('is offered on a book, and asks to turn BookDrop on', async () => {
    await mount(
      <>
        <LocalSendManager />
        <BookshelfItem
          mode='grid'
          item={book}
          coverFit='crop'
          isSelectMode={false}
          itemSelected={false}
          transferProgress={null}
          setLoading={noop}
          toggleSelection={noop}
          handleGroupBooks={noop}
          handleBookDownload={done}
          handleBookUpload={done}
          handleBookDelete={done}
          handleSetSelectMode={noop}
          handleShowDetailsBook={noop}
          handleLibraryNavigation={noop}
          handleUpdateReadingStatus={noop}
          showTimeRemaining={false}
        />
      </>,
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Test Book' }));
    await waitFor(() => expect(mocks.menuNew).toHaveBeenCalled());
    const { items } = mocks.menuNew.mock.calls[0]![0] as {
      items: { text: string; action: () => Promise<void> }[];
    };
    const send = items.find((item) => item.text === 'Send to Nearby Device');
    expect(send).toBeDefined();

    await act(async () => {
      await send!.action();
    });

    expect(
      await screen.findByText('Enable Nearby BookDrop in Settings to send books.'),
    ).toBeTruthy();
    expect(mocks.startLocalSend).not.toHaveBeenCalled();
  });

  it('is offered in select mode', async () => {
    await mount(shelf());
    await waitFor(() => expect(mocks.selectActions).toHaveBeenCalled());
    expect(mocks.selectActions.mock.lastCall![0].sendNearbyEnabled).toBe(true);
  });

  it('asks at once, with nothing prepared', async () => {
    await mount(<LocalSendManager />);
    for (const asPack of [true, false]) {
      await act(async () => {
        await eventDispatcher.dispatch('localsend-send-books', {
          books: [book, { ...book, hash: 'hash-2' }],
          asPack,
          collectionName: 'Series',
        });
      });
    }

    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(mocks.createCollectionPack).not.toHaveBeenCalled();
    expect(mocks.resolveBookSendFile).not.toHaveBeenCalled();
  });

  it('keeps the selection', async () => {
    useLibraryStore.getState().setSelectedBooks([book.hash]);
    const setSelectMode = vi.fn();
    await mount(
      <>
        <LocalSendManager />
        {shelf(setSelectMode)}
      </>,
    );
    await waitFor(() => expect(mocks.selectActions).toHaveBeenCalled());

    await act(async () => {
      mocks.selectActions.mock.lastCall![0].onSendNearby!();
    });

    expect(await screen.findByText(ASK)).toBeTruthy();
    expect(setSelectMode).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().selectedBooks).toEqual(new Set([book.hash]));
  });
});

describe('the device picker', () => {
  const KEEP_ON = 'Keep this screen on so nearby devices can find you.';

  it('asks to keep the screen on only while BookDrop runs', async () => {
    await mount(<DevicePickerDialog files={[]} onClose={noop} />);
    expect(screen.getByText(ASK)).toBeTruthy();
    expect(screen.queryByText(KEEP_ON)).toBeNull();

    await act(async () => {
      useLocalSendStore.setState({ status: { running: true, alias: 'Test' } as never });
    });
    expect(screen.getByText(KEEP_ON)).toBeTruthy();
  });
});
