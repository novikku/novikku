import { vi } from 'vitest';

// The browser lanes' copy of the mock in vitest.setup.ts; the reason is there.
vi.mock('../../novikku/readestServices', async (importOriginal) =>
  Object.fromEntries(Object.keys(await importOriginal<object>()).map((name) => [name, true])),
);
