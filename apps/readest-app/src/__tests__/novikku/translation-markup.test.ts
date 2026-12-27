// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTextTranslation } from '@/app/reader/hooks/useTextTranslation';
import { azureProvider } from '@/services/translators/providers/azure';
import { googleProvider } from '@/services/translators/providers/google';
import { yandexProvider } from '@/services/translators/providers/yandex';

/**
 * The stored provider may not be offered in Novikku. Whether markup is kept
 * follows the provider that does the work.
 */
vi.unmock('@/novikku/readestServices');

const viewSettings = vi.hoisted(() => ({
  translationEnabled: true,
  translationProvider: 'deepl',
  translateTargetLang: 'fr',
}));
const readerState = vi.hoisted(() => ({
  getViewSettings: () => viewSettings,
  setIsLoading: () => {},
}));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: (selector: (s: typeof readerState) => unknown) => selector(readerState),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: (selector: (s: { getBookData: () => null }) => unknown) =>
    selector({ getBookData: () => null }),
}));
vi.mock('@/store/readerProgressStore', () => ({ useBookProgress: () => null }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ token: null }) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (text: string) => text }));
vi.mock('@/store/customTranslatorStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/customTranslatorStore')>()),
  ensureCustomTranslatorsLoaded: () => {},
}));
vi.mock('@/services/translators/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/translators/cache')>()),
  getFromCache: async () => null,
  storeInCache: async () => {},
}));

let onIntersect: IntersectionObserverCallback = () => {};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        onIntersect = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  azureProvider.disabled = false;
  googleProvider.disabled = false;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const translateParagraph = async (html: string) => {
  const view = document.createElement('div');
  view.innerHTML = `<p>${html}</p>`;
  const paragraph = view.querySelector('p')!;
  renderHook(() => useTextTranslation('book-1', view));
  onIntersect(
    [{ isIntersecting: true, target: paragraph } as unknown as IntersectionObserverEntry],
    {} as IntersectionObserver,
  );
  return await waitFor(() => {
    const target = view.querySelector('.translation-target');
    expect(target).not.toBeNull();
    return target!;
  });
};

it('keeps bold and italics when the stored provider is not offered and another does the work', async () => {
  viewSettings.translationProvider = 'deepl';
  const azure = vi
    .spyOn(azureProvider, 'translate')
    .mockResolvedValue(['Le renard <b>rapide</b> et <i>brun</i>']);

  const target = await translateParagraph('The <b>quick</b> and <i>brown</i> fox');

  expect(azure.mock.calls[0]![0]).toEqual(['The <b>quick</b> and <i>brown</i> fox']);
  expect(target.querySelector('b')?.textContent).toBe('rapide');
  expect(target.querySelector('i')?.textContent).toBe('brun');
});

it('sends bare text when the provider that does the work would not keep markup', async () => {
  viewSettings.translationProvider = 'azure';
  azureProvider.disabled = true;
  googleProvider.disabled = true;
  const yandex = vi.spyOn(yandexProvider, 'translate').mockResolvedValue(['Le renard rapide']);

  const target = await translateParagraph('The <b>quick</b> fox');

  expect(yandex.mock.calls[0]![0]).toEqual(['The quick fox']);
  expect(target.textContent).toBe('Le renard rapide');
});
