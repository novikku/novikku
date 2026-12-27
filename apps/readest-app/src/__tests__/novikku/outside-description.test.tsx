import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

// The page of a book in a catalogue loads no picture that its description names. The
// details of a book in the library: `components/BookDetailView.test.tsx`.

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/components/CachedImage', () => ({ CachedImage: () => null }));

import { PublicationView } from '@/app/opds/components/PublicationView';
import { DropdownProvider } from '@/context/DropdownContext';

afterEach(cleanup);

it('links to the picture in a description from a catalogue', () => {
  const { container } = render(
    <DropdownProvider>
      <PublicationView
        publication={{
          metadata: {
            title: 'A book',
            description: '<p>About</p><img src="https://example.com/cover.png">',
          },
          links: [],
          images: [],
        }}
        baseURL='https://catalog.example.com/opds'
        resolveURL={(url) => url}
        onDownload={vi.fn()}
        onNavigate={vi.fn()}
        onGenerateCachedImageUrl={vi.fn(async (url: string) => url)}
      />
    </DropdownProvider>,
  );
  expect(container.querySelector('img')).toBeNull();
  const link = screen.getByRole('link', { name: 'Open image (example.com)' });
  expect(link.getAttribute('href')).toBe('https://example.com/cover.png');
});
