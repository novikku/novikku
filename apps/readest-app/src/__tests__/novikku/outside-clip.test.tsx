import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A link from outside the app asks before the page is loaded, and never loads a
// page on a private network.

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));
vi.mock('@/context/EnvContext', () => {
  const env = { appService: {}, envConfig: {} };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => {
  const _ = (key: string) => key;
  return { useTranslation: () => _ };
});
vi.mock('@/services/send/clipOptions', () => ({ getClipOptions: () => ({}) }));
vi.mock('@/services/send/conversion/conversionWorker', () => ({
  convertToEpubWithWorker: vi.fn(),
}));

import { useClipUrlIngress } from '@/hooks/useClipUrlIngress';
import OutsideClipQuestion from '@/novikku/OutsideClipQuestion';
import { useOutsideClips } from '@/novikku/outsideClips';
import { eventDispatcher } from '@/utils/event';

type Pending = { __readestOnShareExtensionPending: (saves: { url: string }[]) => boolean };
const open = (url: string) => eventDispatcher.dispatch('app-incoming-url', { urls: [url] });
const ROUTES: [string, (url: string) => unknown][] = [
  ['another app', open],
  ['a clip link', (url) => open(`novikku://clip?url=${encodeURIComponent(url)}`)],
  [
    'the iOS share sheet',
    (url) => (window as unknown as Pending).__readestOnShareExtensionPending([{ url }]),
  ],
];
const toasts: string[] = [];
eventDispatcher.on('toast', (event: CustomEvent) => {
  toasts.push(event.detail.message);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const clipped = () =>
  invoke.mock.calls.filter(([command]) => command === 'clip_url').map(([, { url }]) => url);
const save = () => screen.findByRole('button', { name: 'Save page' });

beforeEach(() => {
  invoke.mockReset().mockRejectedValue(new Error('stub'));
  useOutsideClips.setState({ waiting: [] });
  toasts.length = 0;
});
afterEach(cleanup);

const start = () => {
  renderHook(() => useClipUrlIngress());
  render(<OutsideClipQuestion />);
};

describe.each(ROUTES)('a page sent by %s', (_name, send) => {
  it('is loaded only after a yes to a question that names its host', async () => {
    start();
    void send('https://news.example.com:8443/a?b=c');
    await settle();
    expect(clipped()).toEqual([]);
    expect(toasts).toEqual([]);
    screen.getByText('news.example.com:8443');
    fireEvent.click(await save());
    await vi.waitFor(() => expect(clipped()).toEqual(['https://news.example.com:8443/a?b=c']));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is not loaded after a no, and can be sent again', async () => {
    start();
    void send('https://example.com/a');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await settle();
    expect(clipped()).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
    void send('https://example.com/a');
    await save();
  });

  it.each([
    'http://192.168.1.1/admin',
    'http://127.0.0.1:8080/',
    'http://localhost:3000/',
    'http://2130706433/',
    'http://169.254.169.254/latest',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://router.local/',
    'http://router/',
  ])('is refused without a question at %s', async (url) => {
    start();
    void send(url);
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(clipped()).toEqual([]);
    expect(toasts).toEqual(['Novikku does not open addresses on a private network']);
  });
});

describe('the question', () => {
  it('is asked for one link at a time, and the same link once', async () => {
    start();
    void open('https://one.example.com/');
    void open('https://one.example.com/');
    void open('https://two.example.com/');
    await save();
    screen.getByText('one.example.com');
    expect(screen.queryByText('two.example.com')).toBeNull();
    fireEvent.click(await save());
    await screen.findByText('two.example.com');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(clipped()).toEqual(['https://one.example.com/']);
  });

  it('waits for the page that shows it', async () => {
    renderHook(() => useClipUrlIngress());
    void open('https://example.com/');
    await settle();
    expect(clipped()).toEqual([]);
    render(<OutsideClipQuestion />);
    fireEvent.click(await save());
    await vi.waitFor(() => expect(clipped()).toEqual(['https://example.com/']));
  });

  it('does not take an Enter pressed elsewhere for a yes', async () => {
    start();
    void open('https://example.com/');
    await save();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await settle();
    expect(clipped()).toEqual([]);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('is not asked without end', async () => {
    start();
    for (let i = 0; i < 50; i++) void open(`https://example.com/${i}`);
    await save();
    expect(useOutsideClips.getState().waiting).toHaveLength(10);
  });
});

it('says in the user’s language that the native clipper refused a page', async () => {
  invoke.mockRejectedValue('Cannot import from a private network URL');
  start();
  void open('https://example.com/');
  fireEvent.click(await save());
  await vi.waitFor(() =>
    expect(toasts).toContain('Novikku does not open addresses on a private network'),
  );
});
