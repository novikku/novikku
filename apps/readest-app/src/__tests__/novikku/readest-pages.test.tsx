// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Pages, addresses and keys of Readest's that Novikku no longer shows or carries.

const params = vi.hoisted(() => ({ value: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(params.value),
  usePathname: () => '/o',
}));
vi.mock('next/script', () => ({ default: () => null }));
vi.mock('@/components/Providers', () => ({ default: () => null }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { isMacOSApp: true } }),
  EnvProvider: () => null,
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));

import { metadata } from '@/app/layout';
import OpenPage from '@/app/o/page';
import LegalLinks from '@/components/LegalLinks';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows no Terms and Privacy links until Novikku has its own page', () => {
  render(<LegalLinks />);
  expect(document.querySelectorAll('a')).toHaveLength(0);
});

it('names no address of Readest in the page metadata', () => {
  expect(JSON.stringify(metadata)).not.toMatch(/readest\.com/i);
});

describe('the page an exported link opens', () => {
  it('falls back to the site it is on when the Android app is missing', () => {
    params.value = 'book=abc&note=def&cfi=x';
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140' });
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    render(<OpenPage />);
    const intent = String(replace.mock.calls[0]?.[0]);
    expect(intent).toMatch(/^intent:\/\/book\/abc\/annotation\/def/);
    const fallback = /S\.browser_fallback_url=([^;]+);/.exec(intent)?.[1];
    expect(decodeURIComponent(fallback ?? '')).toBe(`${window.location.origin}/reader/abc?cfi=x`);
    expect(window.location.origin).toMatch(/^http/);
  });
});

it('has no Stripe key, and loads without one', async () => {
  const { readFileSync } = await import('node:fs');
  const env = readFileSync('.env', 'utf8');
  expect(env).not.toMatch(/^\s*NEXT_PUBLIC_STRIPE/m);
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY_BASE64', undefined);
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY_DEV_BASE64', undefined);
  await expect(import('@/libs/payment/stripe/client')).resolves.toHaveProperty('getStripe');
  vi.unstubAllEnvs();
});
