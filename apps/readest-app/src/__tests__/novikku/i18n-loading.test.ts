import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Each case boots i18next afresh, with a backend that answers each file after a
// delay, as the app does over HTTP. Every `novikku.json` translates one string
// to `<lng>:Translated`, so the text shows which file it came from.
const reads = vi.hoisted((): string[] => []);
vi.mock('i18next-http-backend', () => ({
  default: {
    type: 'backend',
    read: (lng: string, ns: string, callback: (error: null, data: object) => void) => {
      reads.push(`${lng}/${ns}`);
      const data = ns === 'novikku' ? { Translated: `${lng}:Translated` } : {};
      setTimeout(() => callback(null, data), 50);
    },
  },
}));

// Everything that holds state is imported per case, after `resetModules`.
const boot = async () => {
  // i18next is prebundled and survives `resetModules`, so hand out a new instance.
  const actual = await vi.importActual<typeof import('i18next')>('i18next');
  const i18n = actual.default.createInstance();
  vi.doMock('i18next', () => ({ default: i18n }));
  const { act, cleanup, renderHook, waitFor } = await import('@testing-library/react');
  await import('@/i18n/i18n');
  const { useNvkTranslation } = await import('@/novikku/i18n');
  const hook = renderHook(() => useNvkTranslation());
  const text = () => hook.result.current('Translated');
  return { i18n, act, cleanup, waitFor, text };
};

let done = () => {};

beforeEach(() => {
  vi.resetModules();
  reads.length = 0;
  localStorage.setItem('i18nextLng', 'de');
});
afterEach(() => {
  done();
  localStorage.removeItem('i18nextLng');
});

describe('_nvk loading', () => {
  it('renders English first and re-renders when the file arrives', async () => {
    const { cleanup, waitFor, text } = await boot();
    done = cleanup;

    expect(text()).toBe('Translated');
    await waitFor(() => expect(text()).toBe('de:Translated'));
  });

  it.each([
    ['fr', 'fr'],
    ['zh-HK', 'zh-TW'],
    ['kk', 'ru'],
  ])('loads the strings for %s chosen while the first load runs', async (chosen, file) => {
    const { i18n, act, cleanup, waitFor, text } = await boot();
    done = cleanup;
    await waitFor(() => expect(reads).toContain('de/translation'), { interval: 5 });
    expect(i18n.isInitialized).toBeFalsy();

    await act(async () => {
      void i18n.changeLanguage(chosen);
    });

    await waitFor(() => expect(reads).toContain(`${file}/novikku`));
    await waitFor(() => expect(text()).toBe(`${file}:Translated`));
  });
});
