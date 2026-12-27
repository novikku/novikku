import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The answer of a sign-in that comes back as a link is not logged.

const opened = vi.hoisted(() => ({ send: (_urls: string[]) => {}, launch: [] as string[] }));
vi.mock('@tauri-apps/plugin-deep-link', () => ({
  onOpenUrl: async (handler: (urls: string[]) => void) => {
    opened.send = handler;
    return () => {};
  },
  getCurrent: async () => opened.launch,
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ listen: async () => () => {} }),
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));
vi.mock('@/context/EnvContext', () => {
  const env = { appService: {} };
  return { useEnv: () => env };
});

import { parseOpenWithFiles } from '@/helpers/openWith';
import { useAppUrlIngress } from '@/hooks/useAppUrlIngress';
import { logUrl } from '@/novikku/logUrl';
import type { AppService } from '@/types/system';

const logged = () => {
  const lines: unknown[] = [];
  for (const level of ['log', 'info', 'warn'] as const) {
    vi.spyOn(console, level).mockImplementation((...line) => void lines.push(line));
  }
  return () => JSON.stringify(lines);
};
afterEach(() => vi.restoreAllMocks());

describe('logUrl', () => {
  it.each([
    ['novikku://neodb-callback?code=SECRET&state=SECRET', 'novikku://neodb-callback'],
    ['opds://authorize/#access_token=SECRET', 'opds://authorize/'],
    ['com.example.app:/oauthredirect?code=SECRET', 'com.example.app:/oauthredirect'],
    ['https://user:SECRET@example.com:8443/a/b?q=SECRET#SECRET', 'https://example.com:8443/a/b'],
    ['content://com.example.files/document/12?x=SECRET', 'content://com.example.files/document/12'],
    ['file:///Users/me/a.epub', 'file:///Users/me/a.epub'],
    ['mailto:SECRET', 'mailto:'],
    ['https://[SECRET', 'https:'],
    ['/Users/me/a.epub', '/Users/me/a.epub'],
    ['C:\\books\\a.epub', 'C:\\books\\a.epub'],
    ['callback?code=SECRET', 'callback'],
  ])('logs %s as %s', (url, line) => expect(logUrl(url)).toBe(line));
});

const ANSWER = 'novikku://neodb-callback?code=SECRET&state=SECRET';

it('keeps a sign-in answer out of the log when the app is open', async () => {
  const lines = logged();
  renderHook(() => useAppUrlIngress());
  opened.send([ANSWER]);
  expect(lines()).toContain('novikku://neodb-callback');
  expect(lines()).not.toContain('SECRET');
});

it('keeps a sign-in answer out of the log when it starts the app', async () => {
  const lines = logged();
  opened.launch = [ANSWER];
  await parseOpenWithFiles({ isMobileApp: true } as AppService);
  expect(lines()).toContain('novikku://neodb-callback');
  expect(lines()).not.toContain('SECRET');
});
