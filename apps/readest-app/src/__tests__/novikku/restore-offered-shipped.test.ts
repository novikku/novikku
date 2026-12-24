// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { isKindOffered } from '@/novikku/offeredKinds';

/** P0-16: what a restore asks about with the values Novikku ships. */

vi.unmock('@/novikku/oauthClients');
vi.unmock('@/novikku/readestServices');

describe('the connections this build offers', () => {
  it('leaves out what signs in with a client it lacks, and Notion on the web', () => {
    expect(isKindOffered('hardcover')).toBe(false);
    expect(isKindOffered('notion')).toBe(false);
    for (const kind of ['webdav', 's3', 'icloud', 'kosync', 'opds'] as const) {
      expect(isKindOffered(kind)).toBe(true);
    }
  });
});
