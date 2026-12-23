// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { getAccessToken, getSignedInToken, getUserID } from '@/utils/access';
import { fetchWithAuth } from '@/utils/fetch';

/**
 * A session left by a build that could sign in. Without sign-in it is not used
 * and not sent anywhere, and stays stored for a later build with a server.
 */

vi.unmock('@/novikku/readestServices');
vi.mock('posthog-js', () => ({ default: { identify: vi.fn() } }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isWebAppPlatform: () => true, // where the token is read from localStorage
}));

const stored = {
  token: 'old-access-token',
  refresh_token: 'old-refresh-token',
  user: JSON.stringify({ id: 'old-user' }),
};
const request = vi.fn<typeof fetch>(async () => {
  throw new TypeError('Failed to fetch');
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', request);
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  request.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const storedNow = () =>
  Object.fromEntries(Object.keys(stored).map((key) => [key, localStorage.getItem(key)]));

const Account = () => {
  const { user, token } = useAuth();
  return <p>{user || token ? `signed in as ${user?.id}` : 'signed out'}</p>;
};

it('starts signed out and does not refresh it', async () => {
  render(
    <AuthProvider>
      <Account />
    </AuthProvider>,
  );
  expect(screen.getByRole('paragraph').textContent).toBe('signed out');
  await act(() => vi.advanceTimersByTimeAsync(60_000)); // the SDK retries for up to 30 s
  expect(request.mock.calls.map(([url]) => String(url))).toEqual([]);
  expect(screen.getByRole('paragraph').textContent).toBe('signed out');
  expect(storedNow()).toEqual(stored);
});

it('sends its token with no request', async () => {
  await expect(fetchWithAuth('https://api.example.test', {})).rejects.toThrow('Not authenticated');
  expect(request).not.toHaveBeenCalled();
});

it('has no account for the code that asks outside React', async () => {
  expect({
    accessToken: await getAccessToken(),
    userId: await getUserID(),
    signedInToken: getSignedInToken(),
  }).toEqual({ accessToken: null, userId: null, signedInToken: null });
});
