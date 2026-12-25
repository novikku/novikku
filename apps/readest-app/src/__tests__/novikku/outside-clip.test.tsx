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
vi.mock('@/services/ingestService', () => ({ ingestFile: vi.fn() }));
vi.mock('@/services/send/conversion/conversionWorker', () => ({
  convertToEpubWithWorker: vi.fn(),
}));

import { useClipUrlIngress } from '@/hooks/useClipUrlIngress';
import OutsideClipQuestion from '@/novikku/OutsideClipQuestion';
import { useOutsideClips } from '@/novikku/outsideClips';
import { ingestFile } from '@/services/ingestService';
import { handleOpenArticle } from '@/services/rss/articleIngest';
import { clipPageToBook } from '@/services/send/clipSignIn';
import { convertToEpubWithWorker } from '@/services/send/conversion/conversionWorker';
import { useLibraryStore } from '@/store/libraryStore';
import type { Book } from '@/types/book';
import { eventDispatcher } from '@/utils/event';

type Save = { url: string; groupId?: string; groupName?: string; htmlFile?: string };
type Pending = { __readestOnShareExtensionPending: (saves: Save[]) => boolean };
const queue = (...saves: Save[]) =>
  (window as unknown as Pending).__readestOnShareExtensionPending(saves);
const open = (url: string) => eventDispatcher.dispatch('app-incoming-url', { urls: [url] });
const ROUTES: [string, (url: string) => unknown][] = [
  ['another app', open],
  ['a clip link', (url) => open(`novikku://clip?url=${encodeURIComponent(url)}`)],
];
const toasts: string[] = [];
eventDispatcher.on('toast', (event: CustomEvent) => {
  toasts.push(event.detail.message);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const clipped = () =>
  invoke.mock.calls.filter(([command]) => command === 'clip_url').map(([, { url }]) => url);
/** The button, once it listens. */
const save = async () => {
  const button = await screen.findByRole('button', { name: 'Save page' });
  now += 1000;
  return button;
};
const cancel = async () => {
  await save();
  return screen.getByRole('button', { name: 'Cancel' });
};
let now = 1_000_000;

beforeEach(() => {
  now += 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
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
    fireEvent.click(await cancel());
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
    fireEvent.click(await cancel());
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

describe('a page saved in the iOS share extension', () => {
  const PAGE = 'https://example.com/a';
  const captured = () =>
    invoke.mockImplementation(async (command: string) => {
      if (command.endsWith('read_share_clip_html')) return { html: '<html>captured</html>' };
      return '<html>loaded</html>';
    });
  const books = () => vi.mocked(updateBooks).mock.calls.flatMap(([, list]) => list);
  const updateBooks = vi.fn();
  beforeEach(() => {
    updateBooks.mockReset();
    useLibraryStore.setState({ library: [], updateBooks });
    vi.mocked(convertToEpubWithWorker)
      .mockReset()
      .mockImplementation(
        async (input) => ({ file: new File([], 'a'), title: input.kind }) as never,
      );
    vi.mocked(ingestFile)
      .mockReset()
      .mockImplementation(async () => ({ hash: 'a', title: 'A' }) as Book);
  });

  it('is loaded without a question', async () => {
    start();
    queue({ url: PAGE });
    await vi.waitFor(() => expect(clipped()).toEqual([PAGE]));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    'before',
    'after',
  ])('is saved once, as it was captured, with a link to it that comes %s', async (when) => {
    captured();
    start();
    const link = () => open(`novikku://clip?url=${encodeURIComponent(PAGE)}`);
    if (when === 'before') {
      void link();
      await save();
    }
    queue({ url: PAGE, htmlFile: 'a.html', groupId: 'g', groupName: 'Group' });
    if (when === 'after') {
      await vi.waitFor(() => expect(books()).toHaveLength(1));
      void link();
    }
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(clipped()).toEqual([]);
    expect(
      vi.mocked(convertToEpubWithWorker).mock.calls.map(([input]) => 'html' in input && input.html),
    ).toEqual(['<html>captured</html>']);
    expect(books()).toMatchObject([{ groupId: 'g', groupName: 'Group' }]);
  });

  it('is kept when a link to it is already being loaded', async () => {
    invoke.mockImplementation((command: string) =>
      command === 'clip_url' ? new Promise(() => {}) : Promise.resolve({ html: 'captured' }),
    );
    start();
    void open(PAGE);
    fireEvent.click(await save());
    await vi.waitFor(() => expect(clipped()).toEqual([PAGE]));
    queue({ url: PAGE, htmlFile: 'a.html', groupId: 'g' });
    await vi.waitFor(() => expect(books()).toMatchObject([{ groupId: 'g' }]));
  });

  it('is not dropped at any count, and one is loaded at a time', async () => {
    let [loading, most] = [0, 0];
    invoke.mockImplementation(async () => {
      most = Math.max(most, ++loading);
      await Promise.resolve();
      loading--;
      throw new Error('stub');
    });
    start();
    const pages = Array.from({ length: 40 }, (_, i) => `https://example.com/${i}`);
    queue(...pages.map((url) => ({ url })));
    await vi.waitFor(() => expect(clipped()).toEqual(pages));
    expect(most).toBe(1);
  });

  it('is saved from a private or an http address when it was captured there', async () => {
    captured();
    start();
    queue({ url: 'http://192.168.1.5/wiki', htmlFile: 'a.html' });
    await vi.waitFor(() => expect(books()).toHaveLength(1));
    expect(clipped()).toEqual([]);
    queue({ url: 'http://192.168.1.5/other' });
    await vi.waitFor(() =>
      expect(toasts).toContain('Novikku does not open addresses on a private network'),
    );
    expect(clipped()).toEqual([]);
  });
});

describe('a page from outside', () => {
  it('is not loaded over http', async () => {
    start();
    void open('http://example.com/');
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(clipped()).toEqual([]);
    expect(toasts).toEqual(['Novikku opens links from other apps only over https']);
  });

  it('asks the native clipper to keep to https', async () => {
    start();
    void open('https://example.com/');
    fireEvent.click(await save());
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'clip_url',
        expect.objectContaining({ options: expect.objectContaining({ httpsOnly: true }) }),
      ),
    );
    invoke.mockClear();
    await clipPageToBook('http://example.com/', String).catch(() => {});
    expect(invoke.mock.calls[0]![1].options.httpsOnly).toBe(false);
  });
});

it('ignores a press that was on its way when the question appeared', async () => {
  start();
  void open('https://example.com/');
  const button = await screen.findByRole('button', { name: 'Save page' });
  for (const after of [0, 200, 299]) {
    now += after;
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  }
  await settle();
  screen.getByRole('alert');
  expect(clipped()).toEqual([]);
  now += 1;
  fireEvent.click(button);
  await vi.waitFor(() => expect(clipped()).toEqual(['https://example.com/']));
});

it('ignores early presses on each new question', async () => {
  start();
  void open('https://one.example.com/');
  void open('https://two.example.com/');
  fireEvent.click(await cancel());
  await screen.findByText('two.example.com');
  now += 499;
  fireEvent.click(screen.getByRole('button', { name: 'Save page' }));
  await settle();
  screen.getByText('two.example.com');
  expect(clipped()).toEqual([]);
  now += 1;
  fireEvent.click(screen.getByRole('button', { name: 'Save page' }));
  await vi.waitFor(() => expect(clipped()).toEqual(['https://two.example.com/']));
});

it.each([
  [
    'Cannot import from a private network URL',
    'Novikku does not open addresses on a private network',
  ],
  [
    'Cannot import from a private or unsupported URL',
    'Novikku does not open addresses on a private network',
  ],
  ['Could not find the address of this page', 'The address of this page could not be found'],
  ['This page has no secure address', 'Novikku opens links from other apps only over https'],
])('says "%s" in words that are translated', async (native, shown) => {
  invoke.mockRejectedValue(native);
  start();
  void open('https://example.com/');
  fireEvent.click(await save());
  await vi.waitFor(() => expect(toasts).toContain(shown));

  const onError = vi.fn();
  const openArticle = async () => Promise.reject(native);
  await handleOpenArticle({} as never, { onError, openArticle } as never);
  expect(onError).toHaveBeenCalledWith(shown);
});
