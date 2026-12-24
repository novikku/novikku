// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranslationProvider } from '@/services/translators/types';

/** No translator that needs a Readest sign-in is listed or named. */
vi.unmock('@/novikku/readestServices');

const platform = vi.hoisted(() => ({ tauri: true }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => platform.tauri,
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, values?: Record<string, string>) =>
    key.replace('{{provider}}', values?.['provider'] ?? ''),
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ token: null }) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({ getViewSettings: () => ({}) }),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    // A choice stored before: DeepL, which needs a Readest sign-in.
    settings: { globalReadSettings: { translateTargetLang: 'zh', translationProvider: 'deepl' } },
    setSettings: vi.fn(),
  }),
}));
const azure = vi.hoisted(() => ({ name: 'azure', label: 'Azure Translator' }));
vi.mock('@/hooks/useTranslator', () => {
  const translators = [azure];
  const translate = vi.fn(async () => ['bonjour']);
  return { useTranslator: () => ({ translate, translator: azure, translators, loading: false }) };
});
vi.mock('@/components/Popup', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import TranslatorPopup from '@/app/reader/components/annotator/TranslatorPopup';
import { getTranslator, getTranslators } from '@/services/translators';
import { useCustomTranslatorStore } from '@/store/customTranslatorStore';

beforeEach(() => {
  platform.tauri = true;
});
afterEach(() => {
  cleanup();
  useCustomTranslatorStore.setState({ translators: [] });
});

const names = () => getTranslators().map((t: TranslationProvider) => t.name);

describe('the translator list', () => {
  it('leaves out DeepL through Readest, and keeps what needs no sign-in', () => {
    expect(names()).toEqual(['azure', 'google', 'yandex']);
    expect(getTranslator('deepl')).toBeUndefined();
  });

  it('leaves out Azure and Yandex on the web, where Readest proxies them', () => {
    platform.tauri = false;
    expect(names()).toEqual(['google']);
  });

  it("keeps the user's own DeepL key", () => {
    useCustomTranslatorStore.setState({
      translators: [{ id: 'mine', type: 'deepl', name: 'My DeepL', apiKey: 'test' } as never],
    });
    expect(names()).toContain('custom:mine');
  });
});

describe('the translator popup', () => {
  it('names the provider that did the work, not the stored choice', async () => {
    render(
      <TranslatorPopup
        bookKey='book-1'
        text='hello'
        position={{ point: { x: 0, y: 0 } }}
        trianglePosition={{ point: { x: 0, y: 0 } }}
        popupWidth={300}
        popupHeight={200}
      />,
    );
    expect(await screen.findByText('Translated by Azure Translator.')).toBeTruthy();
    expect(screen.queryByText(/Login Required/)).toBeNull();
  });
});
