import { describe, expect, it, vi } from 'vitest';
import { addBackupEntriesToZip, restoreFromBackupZip } from '@/services/backupService';
import type { AppService } from '@/types/system';
import { approveAll, device, zipOf } from './restoreHarness';

/** P0-20a: the app lock's hash and salt never leave the device in a backup. */

const locked = device({ pinCodeEnabled: true, pinCodeHash: 'HASH', pinCodeSalt: 'SALT' });

/** The settings.json a backup of `locked` holds. */
const exported = async (includeCredentials: boolean) => {
  const { BlobReader, BlobWriter, TextWriter, ZipReader, ZipWriter } = await import(
    '@zip.js/zip.js'
  );
  const blobWriter = new BlobWriter();
  const writer = new ZipWriter(blobWriter);
  await addBackupEntriesToZip(
    writer,
    { loadSettings: async () => locked } as unknown as AppService,
    { includeLibrary: false, includeCredentials },
  );
  await writer.close();
  const entries = await new ZipReader(new BlobReader(await blobWriter.getData())).getEntries();
  const entry = entries.find((e) => e.filename === 'settings.json')!;
  return (entry as import('@zip.js/zip.js').FileEntry).getData(new TextWriter());
};

describe('the app lock in a backup', () => {
  it.each([
    ['without', false],
    ['with', true],
  ])('leaves out the hash and salt %s credentials', async (_label, includeCredentials) => {
    const settings = JSON.parse(await exported(includeCredentials));
    expect(settings).not.toHaveProperty('pinCodeHash');
    expect(settings).not.toHaveProperty('pinCodeSalt');
    // That the lock was on is no secret, and says what a restore leaves out.
    expect(settings.pinCodeEnabled).toBe(true);
  });

  it('keeps the lock of a device that restores such a backup, and says so', async () => {
    const zip = await zipOf({ 'settings.json': await exported(true) });
    const saveSettings = vi.fn();
    const result = await restoreFromBackupZip(
      { loadSettings: async () => device(), saveSettings } as unknown as AppService,
      zip,
      undefined,
      undefined,
      approveAll,
    );
    expect(result.leftOut).toContain('appLock');
    expect(saveSettings.mock.lastCall![0].pinCodeEnabled).toBeFalsy();
  });
});
