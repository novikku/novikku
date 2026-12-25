// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { READEST_OPDS_USER_AGENT } from '@/services/constants';

/**
 * A catalogue with its own headers has its thumbnails downloaded natively, and
 * that request names Novikku like every other catalogue request.
 */

const h = vi.hoisted(() => ({
  thumbnail: null as null | ((url: string) => Promise<string>),
  customHeaders: {} as Record<string, string>,
  downloadFile: vi.fn(async (_options: { headers?: Record<string, string> }) => ({})),
}));

const ENTRY = `<?xml version="1.0" encoding="UTF-8"?>
<entry xmlns="http://www.w3.org/2005/Atom">
  <title>Book</title>
  <id>urn:test:book</id>
  <link rel="http://opds-spec.org/acquisition" href="https://catalog.example/b.epub" type="application/epub+zip"/>
</entry>`;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams('url=https://catalog.example/entry.xml&id=c1'),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
  isWebAppPlatform: () => false,
}));

const appService = {
  hasRoundedWindow: false,
  resolveFilePath: vi.fn(async () => '/cache'),
  exists: vi.fn(async () => false),
  getImageURL: vi.fn(async (path: string) => path),
};
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService, envConfig: { getAppService: async () => appService } }),
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => {} }));
vi.mock('@/hooks/useTransferQueue', () => ({ useTransferManager: () => {} }));
vi.mock('@/hooks/useKeyDownActions', () => ({ useKeyDownActions: () => {} }));
vi.mock('@/hooks/useQuotaStats', () => ({ useQuotaStats: () => ({ userProfilePlan: 'free' }) }));
vi.mock('@/hooks/useLibrary', () => ({ useLibrary: () => ({ libraryLoaded: true }) }));
vi.mock('@/app/library/hooks/useLibraryFileSync', () => ({ useLibraryFileSync: () => {} }));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ safeAreaInsets: null, isRoundedWindow: false, isIPhoneDuo: false }),
}));
vi.mock('@/store/settingsStore', () => {
  const state = () => ({
    settings: {
      opdsCatalogs: [
        {
          id: 'c1',
          url: 'https://catalog.example/entry.xml',
          customHeaders: h.customHeaders,
        },
      ],
    },
  });
  return { useSettingsStore: Object.assign(state, { getState: state }) };
});
vi.mock('@/app/opds/components/PublicationView', () => ({
  PublicationView: (props: { onGenerateCachedImageUrl: (url: string) => Promise<string> }) => {
    h.thumbnail = props.onGenerateCachedImageUrl;
    return null;
  },
}));
vi.mock('@/app/opds/components/Navigation', () => ({ Navigation: () => null }));
vi.mock('@/app/opds/utils/opdsReq', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/opds/utils/opdsReq')>()),
  fetchWithAuth: vi.fn(async () => {
    const res = new Response(ENTRY, { status: 200 });
    Object.defineProperty(res, 'url', { value: 'https://catalog.example/entry.xml' });
    return res;
  }),
}));
vi.mock('@/libs/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/libs/storage')>()),
  downloadFile: h.downloadFile,
}));

const { default: BrowserPage } = await import('@/app/opds/page');

const sentFor = async (customHeaders: Record<string, string>) => {
  h.customHeaders = customHeaders;
  h.thumbnail = null;
  h.downloadFile.mockClear();
  render(<BrowserPage />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await h.thumbnail!('https://catalog.example/cover.jpg');
  });
  return h.downloadFile.mock.calls[0]![0].headers;
};

afterEach(cleanup);

describe('the thumbnail download of a catalogue', () => {
  it('names Novikku in its User-Agent', async () => {
    expect(await sentFor({ 'X-Token': 't' })).toEqual({
      'User-Agent': READEST_OPDS_USER_AGENT,
      'X-Token': 't',
    });
  });

  it("leaves a User-Agent of the user's own", async () => {
    expect(await sentFor({ 'User-Agent': 'Mine/1' })).toEqual({ 'User-Agent': 'Mine/1' });
  });

  // The native download sends every key it is given: two spellings are two headers.
  it('sends only theirs when it is spelled another way', async () => {
    expect(await sentFor({ 'user-agent': 'Mine/1' })).toEqual({ 'user-agent': 'Mine/1' });
  });
});
