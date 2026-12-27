// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findConnectionChanges, keepDeviceConnections } from '@/novikku/restoreConnections';
import { mergeRestoredSettings } from '@/services/backupService';
import type { SystemSettings } from '@/types/settings';
import { device } from './restoreHarness';

/** P0-16: the restore asks about no connection this build doesn't offer. */

const mocks = vi.hoisted(() => ({ isKindOffered: vi.fn() }));

vi.mock('@/novikku/offeredKinds', () => mocks);

const backup = {
  hardcover: { enabled: true, accessToken: 'made-up' },
  icloud: { enabled: true },
} as Partial<SystemSettings>;

const restored = () => {
  const current = device();
  return { current, merged: mergeRestoredSettings(current, backup) };
};

beforeEach(() => {
  mocks.isKindOffered.mockReset();
});

describe('a connection this build offers', () => {
  it('is asked about, and restored when approved', () => {
    mocks.isKindOffered.mockReturnValue(true);
    const { current, merged } = restored();
    const changes = findConnectionChanges(current, merged);
    expect(changes.map((c) => c.kind)).toEqual(['hardcover', 'icloud']);
    const saved = keepDeviceConnections(current, merged, new Set(changes.map((c) => c.id)));
    expect(saved.hardcover.enabled).toBe(true);
  });
});

describe('a connection this build does not offer', () => {
  it('raises no row and is never restored', () => {
    mocks.isKindOffered.mockImplementation((kind) => kind !== 'hardcover' && kind !== 'icloud');
    const { current, merged } = restored();
    expect(findConnectionChanges(current, merged)).toEqual([]);
    const saved = keepDeviceConnections(current, merged, new Set());
    expect(saved.hardcover).toEqual(current.hardcover);
    expect(saved.icloud).toEqual(current.icloud);
  });

  it('keeps the device settings even where there was nothing to ask', () => {
    mocks.isKindOffered.mockImplementation((kind) => kind !== 'hardcover');
    const current = device();
    const merged = { ...current, hardcover: { ...current.hardcover, autoSync: true } };
    expect(keepDeviceConnections(current, merged, new Set()).hardcover).toEqual(current.hardcover);
  });
});
