import { vi } from 'vitest';

// The browser lanes' copy of the mocks in vitest.setup.ts; the reason is there.
vi.mock('../../novikku/readestServices', async (importOriginal) =>
  Object.fromEntries(Object.keys(await importOriginal<object>()).map((name) => [name, true])),
);
vi.mock('../../novikku/oauthClients', () => ({
  OAUTH_CLIENT_IDS: {
    google: 'test.apps.googleusercontent.com',
    googleWeb: 'test-web.apps.googleusercontent.com',
    microsoft: '00000000-0000-0000-0000-000000000000',
    dropbox: 'test',
    hardcover: 'test',
  },
  OAUTH_SCHEME_PREFIX: 'readest',
}));
