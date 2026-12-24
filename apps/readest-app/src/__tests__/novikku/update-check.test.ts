import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// What the page does before and after the native side: src-tauri/src/novikku/ has
// the tests of the signature, the serial and the install.

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), invoke: vi.fn(), label: 'main' }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: mocks.fetch }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: mocks.label }) }));
vi.mock('@/utils/version', () => ({ getAppVersion: () => '0.1.0' }));

import {
  CHECK_TIMEOUT_MS,
  checkForNvkUpdates,
  checkForUpdate,
  INDEX_ADDRESS,
  lastSuccessfulCheck,
} from '@/novikku/updater/check';
import {
  MAX_INDEX_BYTES,
  MAX_SIGNATURE_BYTES,
  manifestAddress,
  type ReleaseStatus,
} from '@/novikku/updater/releaseIndex';

const SIGNATURE = 'c2lnbmF0dXJl';
const release = (version: string, status: ReleaseStatus = 'normal', keys = ['android-arm64']) => ({
  version,
  date: '2026-12-24',
  status,
  notes: [`Notes of ${version}`],
  platforms: Object.fromEntries(
    keys.map((key) => [key, { manifest: manifestAddress(version), sha256: 'a'.repeat(64) }]),
  ),
});
const index = (...releases: ReturnType<typeof release>[]) =>
  JSON.stringify({ kind: 'novikku-release-index', format: 1, serial: 1_766_563_200, releases });
const signed = (text: string) => `${SIGNATURE}\n${text}`;

const answer = (body: BodyInit | null, init?: ResponseInit) =>
  mocks.fetch.mockImplementation(async () => new Response(body, init));
/** The native side: verifies everything, unless told not to. */
const native = (over: Record<string, (args: never) => unknown> = {}) => {
  const commands: Record<string, (args: never) => unknown> = {
    verify_release_index: ({ index }: { index: number[] }) =>
      new TextDecoder().decode(new Uint8Array(index)),
    accept_release_index: () => ({ platform: 'android-arm64', canInstall: true }),
    ...over,
  };
  mocks.invoke.mockImplementation(async (name: string, args: never) => {
    if (!commands[name]) throw new Error(`no command ${name}`);
    return commands[name](args);
  });
};
const called = () => mocks.invoke.mock.calls.map(([name]) => name);
const reject = (message: string) => () => {
  throw message;
};

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.invoke.mockReset();
  mocks.label = 'main';
  localStorage.clear();
  vi.useRealTimers();
  native();
  answer(signed(index(release('0.1.0'), release('0.1.1'), release('0.1.2'))));
});

describe('checkForUpdate', () => {
  it('asks one address, follows no redirect and takes nothing from a cache', async () => {
    await checkForUpdate();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const [address, init] = mocks.fetch.mock.calls[0]!;
    expect(address).toBe(INDEX_ADDRESS);
    expect(address).toMatch(/^https:\/\/raw\.githubusercontent\.com\/novikku\/novikku\/updates\//);
    expect(init).toMatchObject({ maxRedirections: 0, cache: 'no-store' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('offers the next release, chosen from what the native side returned', async () => {
    const text = index(release('0.1.1'));
    native({ verify_release_index: () => index(release('0.1.0'), release('0.1.3')) });
    answer(signed(text));
    const check = await checkForUpdate();
    expect(check).toMatchObject({ kind: 'offer', urgent: false, release: { version: '0.1.3' } });
    // It got the bytes as they came, twice, and the signature.
    const args = { index: [...new TextEncoder().encode(text)], signature: SIGNATURE };
    expect(mocks.invoke.mock.calls).toEqual([
      ['verify_release_index', args],
      ['accept_release_index', args],
    ]);
  });

  it('looks for the platform that the native side names', async () => {
    answer(signed(index(release('0.1.1'), release('0.1.2', 'urgent', ['linux-x86_64-deb']))));
    expect(await checkForUpdate()).toMatchObject({ kind: 'offer', release: { version: '0.1.1' } });
    native({
      accept_release_index: () => ({ platform: 'linux-x86_64-deb', canInstall: false }),
    });
    expect(await checkForUpdate()).toMatchObject({
      kind: 'offer',
      urgent: true,
      canInstall: false,
      release: { version: '0.1.2' },
    });
  });

  it('says that there is nothing newer, with the date of the list', async () => {
    answer(signed(index(release('0.1.0'))));
    expect(await checkForUpdate()).toEqual({
      kind: 'nothing-newer',
      serial: 1_766_563_200,
      installed: release('0.1.0'),
      withdrawn: false,
    });
    answer(signed(index()));
    expect(await checkForUpdate()).toMatchObject({ kind: 'nothing-newer', withdrawn: false });
  });

  it('says when the installed version was withdrawn, with an offer or without', async () => {
    answer(signed(index(release('0.1.0', 'withdrawn'), release('0.1.1'))));
    expect(await checkForUpdate()).toMatchObject({ kind: 'offer', withdrawn: true });
    answer(signed(index(release('0.1.0', 'withdrawn'))));
    expect(await checkForUpdate()).toMatchObject({ kind: 'nothing-newer', withdrawn: true });
  });

  it('does not call an installation without releases up to date', async () => {
    native({ accept_release_index: () => ({ platform: null, canInstall: false }) });
    expect(await checkForUpdate()).toMatchObject({ kind: 'no-releases' });
  });
});

describe('a failed check', () => {
  const page = '<!DOCTYPE html>\n<title>Sign in to this network</title>';
  const cases: [string, () => void][] = [
    ['a request that fails', () => mocks.fetch.mockRejectedValue(new Error('offline'))],
    ['a 404', () => answer('404: Not Found', { status: 404 })],
    ['a 500', () => answer('', { status: 500 })],
    ['a 404 with a good list', () => answer(signed(index(release('0.1.1'))), { status: 404 })],
    ['part of a file', () => answer(signed(index(release('0.1.1'))), { status: 206 })],
    ['a redirect', () => answer(null, { status: 302, headers: { location: 'https://a.invalid' } })],
    ['a 204', () => answer(null, { status: 204 })],
    ['a web page', () => answer(page)],
    ['nothing', () => answer('')],
    ['an index without its signature', () => answer(index(release('0.1.1')))],
    ['a signature without an index', () => answer(`${SIGNATURE}\n`)],
    ['a bad signature', () => native({ verify_release_index: reject('no valid signature') })],
    ['an older serial', () => native({ accept_release_index: reject('older than one seen') })],
    ['a verified text that is no index', () => native({ verify_release_index: () => '{}' })],
    ['a verified text that is no JSON', () => native({ verify_release_index: () => page })],
  ];

  it.each(cases)('is one with %s, and never "nothing newer"', async (_, arrange) => {
    arrange();
    await expect(checkForUpdate()).rejects.toBeDefined();
    expect(lastSuccessfulCheck()).toBeNull();
  });

  it.each(
    cases,
  )('with %s is silent when automatic and an error when asked for', async (_, arrange) => {
    arrange();
    const open = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(false);
    await expect(checkForNvkUpdates(false, open)).rejects.toBeDefined();
    expect(open).not.toHaveBeenCalled();
  });

  it('comes before the native side for an answer that is too large', async () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(97);
    answer(
      new ReadableStream({
        pull: (controller) => {
          sent += 1;
          controller.enqueue(chunk);
        },
      }),
    );
    await expect(checkForUpdate()).rejects.toThrow('too large');
    expect(sent).toBeLessThan(10);
    answer('', { headers: { 'content-length': `${MAX_INDEX_BYTES + MAX_SIGNATURE_BYTES + 2}` } });
    await expect(checkForUpdate()).rejects.toThrow('too large');
    expect(called()).toEqual([]);
  });

  it.each([
    ['no answer', () => mocks.fetch.mockReturnValue(new Promise(() => {}))],
    ['a body that stalls', () => answer(new ReadableStream({ pull: () => new Promise(() => {}) }))],
  ])('ends the wait for %s', async (_, arrange) => {
    vi.useFakeTimers();
    arrange();
    const check = expect(checkForUpdate()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);
    await check;
  });

  it('does not use an index that the native side did not accept', async () => {
    const accept = vi.fn(reject('older'));
    // The page reads the whole index first, and asks to accept only a good one.
    native({ verify_release_index: () => '{}', accept_release_index: accept });
    await expect(checkForUpdate()).rejects.toBeDefined();
    expect(accept).not.toHaveBeenCalled();
  });
});

describe('checkForNvkUpdates', () => {
  const HOUR = 3_600_000;
  const open = vi.fn();
  beforeEach(() => open.mockReset());

  it('opens the window for an offer', async () => {
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith('update');
  });

  it('opens nothing when there is nothing newer', async () => {
    answer(signed(index(release('0.1.0'))));
    await expect(checkForNvkUpdates(false, open)).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('checks by itself once a day, and an hour after a failure', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const checks = async () => {
      mocks.fetch.mockClear();
      await checkForNvkUpdates(true, open);
      return mocks.fetch.mock.calls.length;
    };
    mocks.fetch.mockRejectedValueOnce(new Error('offline'));
    expect(await checks()).toBe(1);
    expect(await checks()).toBe(0);
    vi.advanceTimersByTime(HOUR);
    answer(signed(index()));
    expect(await checks()).toBe(1);
    vi.advanceTimersByTime(23 * HOUR);
    expect(await checks()).toBe(0);
    vi.advanceTimersByTime(HOUR);
    answer(signed(index()));
    expect(await checks()).toBe(1);
    // A clock that was set back does not stop it for long.
    vi.setSystemTime(Date.now() - 100 * HOUR);
    answer(signed(index()));
    expect(await checks()).toBe(1);
    // Someone who asks is not told to wait.
    await checkForNvkUpdates(false, open);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('remembers when the last check succeeded, through failures', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = Date.now();
    await checkForNvkUpdates(true, open);
    const done = lastSuccessfulCheck()!;
    expect(done.getTime()).toBeGreaterThanOrEqual(before);
    mocks.fetch.mockRejectedValue(new Error('offline'));
    await expect(checkForNvkUpdates(false, open)).rejects.toBeDefined();
    expect(lastSuccessfulCheck()).toEqual(done);
  });

  it('tells once by itself that the installed version was withdrawn, and always when asked', async () => {
    const withdrawn = () => answer(signed(index(release('0.1.0', 'withdrawn'))));
    vi.useFakeTimers();
    withdrawn();
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith('update');
    vi.advanceTimersByTime(24 * HOUR);
    withdrawn();
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(false);
    withdrawn();
    await expect(checkForNvkUpdates(false, open)).resolves.toBe(true);
  });

  it('shows the notes of the installed release once after an update, from the index', async () => {
    vi.useFakeTimers();
    const same = () => answer(signed(index(release('0.1.0'))));
    // A first start is no update.
    same();
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(false);
    localStorage.setItem('nvkNotesShownFor', '0.0.9');
    vi.advanceTimersByTime(24 * HOUR);
    same();
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith('notes');
    vi.advanceTimersByTime(24 * HOUR);
    same();
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(false);
  });

  it('does not show the notes of a version that was there before', async () => {
    vi.useFakeTimers();
    // 0.1.1 was offered and looked at, and then withdrawn.
    localStorage.setItem('nvkNotesShownFor', '0.1.1');
    answer(signed(index(release('0.1.0'), release('0.1.1', 'withdrawn'))));
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
    // The next one installed is news.
    expect(localStorage.getItem('nvkNotesShownFor')).toBe('0.1.1');
  });

  // The native side grants the check to the main and the update window only.
  it('leaves the check to the update window in a window for a book', async () => {
    mocks.label = 'reader-1';
    await expect(checkForNvkUpdates(true, open)).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
    await expect(checkForNvkUpdates(false, open)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith('window');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe('the native side', () => {
  it('has the same address of the releases', () => {
    const rust = readFileSync(
      join(import.meta.dirname, '../../../src-tauri/src/novikku/accepted_index.rs'),
      'utf8',
    );
    const [, releases] = /const RELEASES: &str = "([^"]+)";/.exec(rust)!;
    expect(manifestAddress('0.1.1')).toBe(`${releases}/v0.1.1/latest.json`);
  });
});
