// @vitest-environment node
import type { NextApiRequest, NextApiResponse } from 'next';
import { describe, expect, it, vi } from 'vitest';

// The web build's "fetch a URL" route belongs to Send to Readest and names Readest
// to the sites it fetches. Novikku offers neither, so the route is not there.

vi.unmock('@/novikku/readestServices');

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/utils/publicFetch', () => ({ publicFetch: h.fetch }));
vi.mock('@/utils/cors', () => ({ corsAllMethods: {}, runMiddleware: async () => {} }));
vi.mock('@/utils/access', () => ({ validateUserAndToken: async () => ({ user: { id: 'u' } }) }));

import handler from '@/pages/api/send/fetch-url';

describe('GET /api/send/fetch-url in Novikku', () => {
  it('answers as a route that does not exist, and fetches nothing', async () => {
    h.fetch.mockResolvedValue(
      new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    );
    const res = { status: vi.fn(), json: vi.fn(), end: vi.fn() };
    res.status.mockReturnValue(res);

    await handler(
      {
        method: 'GET',
        headers: {},
        query: { url: 'https://example.com/' },
      } as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(h.fetch).not.toHaveBeenCalled();
  });
});
