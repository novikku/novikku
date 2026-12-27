import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HlcGenerator, hlcPack } from '@/libs/crdt';
import {
  createBookshelfOrderRows,
  readBookshelfItemOrders,
} from '@/services/bookshelves/orderRecords';
import { applyBookshelfDraft, readBookshelves } from '@/services/bookshelves/state';
import { repairSettings } from '@/novikku/settingsTypes';
import type { BookshelfDefinition, BookshelfReplicaRow } from '@/types/bookshelf';
import type { SystemSettings } from '@/types/settings';
import { device, type Loose, restoreSettings } from './restoreHarness';

/** P0-25: the dates and stamps that a backup's settings may bring. */

const NOW = Date.UTC(2026, 11, 27);
const FUTURE = NOW + 3600_000;

beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const ID = 'c0a8012e-7d3b-4c55-9f7a-1f2e3d4c5b6a';
const stamp = (ms: number, counter = 0) => hlcPack(ms, counter, 'x');
const LARGEST = `${'f'.repeat(13)}-${'f'.repeat(8)}-x` as ReturnType<typeof stamp>;

/** A shelf named `name`, with every stamp `t`. */
const shelf = (name: string, t: string, over: Loose = {}) => {
  const [standard] = readBookshelves(device());
  const definition: BookshelfDefinition = { ...standard!, id: ID, name };
  return {
    user_id: '',
    kind: 'bookshelf',
    replica_id: ID,
    fields_jsonb: { definition: { v: definition, t, s: 'x' } },
    updated_at_ts: t,
    deleted_at_ts: null,
    reincarnation: null,
    manifest_jsonb: null,
    schema_version: 1,
    ...over,
  } as unknown as BookshelfReplicaRow;
};
const settingsWith = (row: BookshelfReplicaRow) => ({ bookshelves: { rows: { [ID]: row } } });
const nameOf = (settings: SystemSettings) =>
  readBookshelves(settings).find((each) => each.id === ID)?.name;

const PAST = stamp(NOW - 5000);
const mine = () => device(settingsWith(shelf('Mine', PAST)));

describe('the bookshelves of a backup', () => {
  const late = shelf('Theirs', stamp(FUTURE));
  const envelope = (t: string) => ({
    definition: { ...shelf('Theirs', PAST).fields_jsonb['definition']!, t },
  });

  it.each([
    ['every stamp', late],
    ['the largest stamp there is', shelf('Theirs', LARGEST)],
    ['the stamp of the row', shelf('Theirs', PAST, { updated_at_ts: stamp(FUTURE) })],
    ['the stamp of its deletion', shelf('Theirs', PAST, { deleted_at_ts: stamp(FUTURE) })],
    ['the stamp of a field', shelf('Theirs', PAST, { fields_jsonb: envelope(stamp(FUTURE)) })],
  ])('do not replace the device’s when %s is later than the restore', async (_label, row) => {
    const saved = await restoreSettings(mine(), settingsWith(row));
    expect(saved.bookshelves!.rows[ID]).toEqual(mine().bookshelves!.rows[ID]);
  });

  it('leave a shelf that can still be edited', async () => {
    const saved = await restoreSettings(mine(), settingsWith(shelf('Theirs', LARGEST)));
    const clock = new HlcGenerator('mine');
    for (const row of Object.values(saved.bookshelves!.rows)) clock.observe(row.updated_at_ts);
    const base = readBookshelves(saved);
    const draft = base.map((each) => (each.id === ID ? { ...each, name: 'Edited' } : each));
    const next = () => clock.next();
    const edited = applyBookshelfDraft(saved.bookshelves!, base, draft, {
      userId: '',
      deviceId: 'mine',
      next,
    });
    expect(nameOf({ ...saved, bookshelves: edited.state })).toBe('Edited');
  });

  it.each([
    ['a moment ago', stamp(NOW - 1)],
    ['at the time of the restore', stamp(NOW, 7)],
  ])('are merged when stamped %s', async (_label, t) => {
    expect(nameOf(await restoreSettings(mine(), settingsWith(shelf('Theirs', t))))).toBe('Theirs');
    expect(nameOf(await restoreSettings(device(), settingsWith(shelf('New', t))))).toBe('New');
  });

  it.each([
    ['later', stamp(NOW - 1)],
    ['earlier', stamp(NOW - 9000)],
  ])('delete no shelf of the device, by a stamp %s than its own', async (_label, t) => {
    const row = shelf('Theirs', t, { deleted_at_ts: t });
    const saved = await restoreSettings(mine(), settingsWith(row));
    expect(saved.bookshelves!.rows[ID]).toEqual(mine().bookshelves!.rows[ID]);
    const fresh = await restoreSettings(device(), settingsWith(row));
    expect(fresh.bookshelves?.rows[ID]).toBeUndefined();
  });

  it.each([
    ['later than the restore is that of the restore', FUTURE, NOW],
    ['in the past stays', NOW - 5, NOW - 5],
  ])('have an item order whose date %s', async (_label, orderedAt, expected) => {
    let t = 0;
    const next = () => stamp(NOW - 100, t++);
    const ids = Array.from({ length: 300 }, (_, i) => `${i}`);
    const clock = { userId: '', deviceId: 'x', next };
    const rows = createBookshelfOrderRows(ID, 'none:', ids, clock, orderedAt);
    expect(rows.length).toBeGreaterThan(1);
    // The clock moves on while the rows are read.
    let reads = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => NOW + reads++);
    const saved = await restoreSettings(device(), {
      bookshelves: { rows: Object.fromEntries(rows.map((row) => [row.replica_id, row])) },
    });
    const { orders, updatedAt } = readBookshelfItemOrders(Object.values(saved.bookshelves!.rows));
    expect(orders[ID]!['none:']).toEqual(ids);
    expect(updatedAt[ID]!['none:']! - expected).toBeLessThan(1000);
    vi.mocked(Date.now).mockRestore();
  });

  it('are the only ones held to this: the device’s own load as they are', () => {
    const own = device(settingsWith(late));
    expect(repairSettings(structuredClone(own), device()).bookshelves).toEqual(own.bookshelves);
  });
});

describe('the fonts of a backup', () => {
  const font = (id: string, over: Loose = {}) => ({
    id,
    name: id,
    path: `${id}/a.ttf`,
    bundleDir: id,
    contentId: `content-${id}`,
    downloadedAt: NOW - 9,
    ...over,
  });
  const restore = async (own: Loose[], backup: Loose[]) =>
    (await restoreSettings(device({ customFonts: own }), { customFonts: backup })).customFonts;

  it('have no date later than the restore', async () => {
    const late = { addedAt: FUTURE, downloadedAt: FUTURE };
    expect(await restore([], [font('a', late), font('b')])).toEqual([
      font('a', { addedAt: NOW, downloadedAt: NOW }),
      font('b'),
    ]);
  });

  it('delete no font of the device, and record no deletion of another', async () => {
    const own = [font('a'), font('b', { deletedAt: 7 })];
    const gone = { deletedAt: NOW - 1 };
    const backup = [font('a', gone), font('b', gone), font('c', gone)];
    expect(await restore(own, backup)).toEqual(own);
  });
});

describe('the date of the global stylesheets', () => {
  it.each([
    ['none', {}],
    ['its own', { userStylesheetsUpdatedAt: 5 }],
  ])('stays the device’s when it has %s', async (_label, own: Loose) => {
    const current = device();
    Object.assign(current.globalViewSettings, own);
    const view = { userStylesheet: 'p { color: red }', userStylesheetsUpdatedAt: NOW - 5 };
    // With the stylesheet ticked, and with none to ask about.
    for (const restored of [view, { userStylesheetsUpdatedAt: FUTURE }]) {
      const saved = await restoreSettings(current, { globalViewSettings: restored });
      expect(saved.globalViewSettings.userStylesheetsUpdatedAt).toBe(
        own['userStylesheetsUpdatedAt'],
      );
    }
  });
});
