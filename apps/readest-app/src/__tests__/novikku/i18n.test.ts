import { cleanup, renderHook, waitFor } from '@testing-library/react';
import i18n from 'i18next';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import '@/i18n/i18n';
import { useNvkTranslation } from '@/novikku/i18n';
import { stubNvkTranslation } from '@/novikku/i18nStub';

// The app loads locale files over HTTP, which unit tests don't serve.
const reads = vi.hoisted((): string[] => []);
vi.mock('i18next-http-backend', () => ({
  default: {
    type: 'backend',
    read: (lng: string, ns: string, callback: (error: null, data: object) => void) => {
      reads.push(`${lng}/${ns}`);
      callback(null, {});
    },
  },
}));

describe('_nvk', () => {
  beforeAll(async () => {
    if (!i18n.isInitialized) {
      await new Promise<void>((resolve) => i18n.on('initialized', () => resolve()));
    }
    await i18n.changeLanguage('de');
    i18n.addResourceBundle('de', 'novikku', {
      Translated: 'Uebersetzt',
      'Hello {{name}}': 'Hallo {{name}}',
    });
  });
  afterEach(cleanup);
  afterAll(async () => {
    await i18n.changeLanguage('en');
  });

  const nvk = () => renderHook(() => useNvkTranslation()).result.current;

  it('returns the English text when the language has no entry', () => {
    expect(nvk()('Missing text')).toBe('Missing text');
    expect(nvk()('Missing {{name}}', { name: 'x' })).toBe('Missing x');
  });

  it('returns the translation from the novikku namespace', () => {
    expect(nvk()('Translated')).toBe('Uebersetzt');
  });

  it('interpolates values', () => {
    expect(nvk()('Hello {{name}}', { name: 'Ann' })).toBe('Hallo Ann');
  });

  it('loads novikku.json for the current language and after a language change', async () => {
    await waitFor(() => expect(reads).toContain('de/novikku'));
    await i18n.changeLanguage('fr');
    await waitFor(() => expect(reads).toContain('fr/novikku'));
    await i18n.changeLanguage('de');
  });

  it('stubNvkTranslation returns the key untouched', () => {
    expect(stubNvkTranslation('Translated')).toBe('Translated');
  });
});
