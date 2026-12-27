// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

/** The account pages show nothing and go to the library while sign-in is off. */
vi.unmock('@/novikku/readestServices');

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import AuthLayout from '@/app/auth/layout';
import LinkLayout from '@/app/link/layout';
import ShareLayout from '@/app/s/layout';
import SendLayout from '@/app/send/layout';
import UserLayout from '@/app/user/layout';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const layouts: [string, ComponentType<{ children: ReactNode }>][] = [
  ['auth', AuthLayout],
  ['link', LinkLayout],
  ['s', ShareLayout],
  ['send', SendLayout],
  ['user', UserLayout],
];

it.each(layouts)('/%s renders no page and goes to the library', (_route, Layout) => {
  render(
    <Layout>
      <p>account page</p>
    </Layout>,
  );
  expect(screen.queryByText('account page')).toBeNull();
  expect(router.replace).toHaveBeenCalledWith('/library');
});

// A layout covers the pages under it, so a new page in one of these folders is
// covered too.
it('covers every account page', () => {
  const app = join(import.meta.dirname, '../../app');
  const pages = layouts.flatMap(([route]) =>
    readdirSync(join(app, route), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('page.tsx'))
      .map((file) => `${route}/${file.replaceAll('\\', '/')}`),
  );
  expect(pages.sort()).toEqual([
    'auth/callback/page.tsx',
    'auth/error/page.tsx',
    'auth/page.tsx',
    'auth/recovery/page.tsx',
    'auth/update/page.tsx',
    'link/page.tsx',
    's/page.tsx',
    'send/page.tsx',
    'user/page.tsx',
    'user/subscription/success/page.tsx',
  ]);
});
