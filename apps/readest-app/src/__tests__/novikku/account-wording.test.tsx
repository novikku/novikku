// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

/** Texts that would name Readest Cloud or a Readest sign-in. */
vi.unmock('@/novikku/readestServices');

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useAppRouter', () => ({ useAppRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/services/tts/voicePreview', () => ({
  READEST_TTS_ENGINE: 'readest-tts',
  primeVoicePreview: vi.fn(),
  suspendReadingForPreview: vi.fn(async () => false),
  // What the web build's Edge voices answer without a Readest sign-in.
  playVoicePreview: vi.fn(async () => {
    throw new Error('NOT_AUTHENTICATED');
  }),
}));

import BookshelfFilterEditor from '@/app/library/components/BookshelfFilterEditor';
import { useVoicePreview } from '@/hooks/useVoicePreview';
import { discoverBookshelfFields } from '@/services/bookshelves/fields';
import { eventDispatcher } from '@/utils/event';

afterEach(cleanup);

it.each([
  ['availability', 'text', 'cloud'],
  ['uploaded', 'boolean', true],
] as const)('the %s bookshelf filter says "In the cloud"', (field, kind, value) => {
  render(
    <BookshelfFilterEditor
      group={{
        type: 'group',
        match: 'all',
        children: [{ type: 'rule', field, kind, operator: 'is', value } as never],
      }}
      fields={discoverBookshelfFields([])}
      onChange={vi.fn()}
    />,
  );
  expect(screen.getAllByText('In the cloud').length).toBeGreaterThan(0);
  expect(screen.queryByText(/Readest/)).toBeNull();
});

it('asks for no sign-in when a voice preview needs one', async () => {
  const toast = vi.fn();
  eventDispatcher.on('toast', toast);
  const { result } = renderHook(() => useVoicePreview(() => ({ text: 'Hi', lang: 'en' })));
  await act(async () => {
    result.current.toggle({ engine: 'edge-tts' } as never, { id: 'voice' } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  eventDispatcher.off('toast', toast);
  expect(toast.mock.calls[0]![0].detail.message).toBe(
    'This voice is not available here. Choose another voice.',
  );
});
