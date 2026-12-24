import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ updater: 'on', os: 'windows' }));
vi.mock('@/novikku/flags', () => ({
  get UPDATER() {
    return mocks.updater;
  },
}));
vi.mock('@tauri-apps/plugin-os', () => ({ type: () => mocks.os, arch: () => 'x86_64' }));

const hasUpdater = async (updater: string, os: string) => {
  Object.assign(mocks, { updater, os });
  const { NativeAppService } = await import('@/services/nativeAppService');
  return new NativeAppService().hasUpdater;
};

describe('the app updates itself', () => {
  beforeEach(() => vi.resetModules());

  it.each([
    ['on', 'windows', true],
    ['on', 'android', true],
    ['off', 'android', false],
    ['notice', 'ios', false],
    ['on', 'ios', false],
  ])('with the flag %s on %s: %s', async (updater, os, expected) => {
    expect(await hasUpdater(updater, os)).toBe(expected);
  });
});
