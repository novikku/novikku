// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findConnectionChanges,
  keepDeviceConnections,
  READ_PATHS,
  readAddress,
  type ConnectionChange,
} from '@/novikku/restoreConnections';
import {
  BACKUP_SETTINGS_CREDENTIAL_FIELDS,
  mergeRestoredSettings,
  restoreFromBackupZip,
} from '@/services/backupService';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { StatisticsDb } from '@/services/statistics/statisticsDb';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';

/**
 * P0-13: a backup file may come from someone else. Restoring it must not
 * switch on or replace a server connection without the user seeing the server.
 * Every address and sign-in below is made up.
 */

vi.mock('@/utils/zip', async () => {
  const { configure } = await import('@zip.js/zip.js');
  return {
    configureZip: async () => configure({ useWebWorkers: false, useCompressionStream: false }),
  };
});

type Loose = Record<string, unknown>;

const device = (over: Loose = {}): SystemSettings =>
  ({
    ...structuredClone(DEFAULT_SYSTEM_SETTINGS),
    opdsCatalogs: [],
    absServers: [],
    customTranslators: [],
    customTTSServices: [],
    libraryColumns: 3,
    ...over,
  }) as SystemSettings;

const webdav = (over: Loose = {}) => ({
  enabled: true,
  serverUrl: 'https://dav.sender.example/remote',
  rootPath: '/',
  username: 'sender',
  password: 'made-up-password',
  ...over,
});

const changesFor = (current: SystemSettings, backup: Loose) =>
  findConnectionChanges(current, mergeRestoredSettings(current, backup as Partial<SystemSettings>));

const zipOf = async (files: Record<string, string>) => {
  const { BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
  const blobWriter = new BlobWriter('application/zip');
  const writer = new ZipWriter(blobWriter);
  for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text));
  await writer.close();
  return blobWriter.getData();
};

const makeAppService = (settings: SystemSettings) => {
  const order: string[] = [];
  const appService = {
    loadLibraryBooks: vi.fn(async () => []),
    saveLibraryBooks: vi.fn(async () => {
      order.push('library');
    }),
    loadSettings: vi.fn(async () => structuredClone(settings)),
    saveSettings: vi.fn(async (_settings: SystemSettings) => {
      order.push('settings');
    }),
    exists: async () => true,
    createDir: async () => {},
    resolveFilePath: async () => '/data/Books',
  };
  return { appService, order };
};

const restore = async (
  current: SystemSettings,
  backup: Loose,
  confirm?: Parameters<typeof restoreFromBackupZip>[4],
) => {
  const zip = await zipOf({ 'library.json': '[]', 'settings.json': JSON.stringify(backup) });
  const { appService, order } = makeAppService(current);
  const result = await restoreFromBackupZip(
    appService as unknown as AppService,
    zip,
    undefined,
    undefined,
    confirm,
  );
  const saved = appService.saveSettings.mock.lastCall?.[0];
  return { result, saved: saved!, appService, order };
};

const approveAll = async (changes: ConnectionChange[]) => new Set(changes.map((c) => c.id));
const declineAll = async () => new Set<string>();

afterEach(() => vi.restoreAllMocks());

describe('restoring a backup that carries a server connection', () => {
  const backup = { webdav: webdav(), libraryColumns: 6 };

  it('does not switch on the server from the backup when nobody approved it', async () => {
    const { saved } = await restore(device(), backup);
    expect(saved.webdav).toEqual(device().webdav);
    expect(saved.libraryColumns).toBe(6);
  });

  it('asks before anything is written, then restores what was approved', async () => {
    let writtenWhenAsked: string[] = [];
    let asked: ConnectionChange[] = [];
    const zip = await zipOf({ 'library.json': '[]', 'settings.json': JSON.stringify(backup) });
    const { appService, order } = makeAppService(device());
    await restoreFromBackupZip(
      appService as unknown as AppService,
      zip,
      undefined,
      undefined,
      async (changes) => {
        writtenWhenAsked = [...order];
        asked = changes;
        return approveAll(changes);
      },
    );
    expect(writtenWhenAsked).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: 'webdav', isNew: true, turnsOn: true, blocked: false });
    expect(asked[0]!.server).toMatchObject({ host: 'dav.sender.example', scheme: 'https' });
    expect(appService.saveSettings.mock.lastCall![0].webdav).toMatchObject(webdav());
  });

  it('keeps the device connection and restores the rest when declined', async () => {
    const own = device({
      webdav: webdav({ serverUrl: 'https://dav.home.example', username: 'me' }),
    });
    const { saved, result } = await restore(
      own,
      { ...backup, webdav: webdav({ syncBooks: true }) },
      declineAll,
    );
    expect(saved.webdav).toEqual(own.webdav);
    expect(saved.libraryColumns).toBe(6);
    expect(result).toMatchObject({ libraryRestored: true, settingsRestored: true });
  });

  it('restores nothing at all when the question is cancelled', async () => {
    const { result, appService } = await restore(device(), backup, async () => null);
    expect(result).toMatchObject({ cancelled: true });
    expect(appService.saveSettings).not.toHaveBeenCalled();
    expect(appService.saveLibraryBooks).not.toHaveBeenCalled();
  });

  it('does not ask about a backup with no connections', async () => {
    const confirm = vi.fn(declineAll);
    const { saved } = await restore(device(), { libraryColumns: 6 }, confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(saved.libraryColumns).toBe(6);
  });

  it('does not ask about the connections the device already has', async () => {
    const own = device({
      webdav: webdav(),
      opdsCatalogs: [{ id: '1', name: 'Mine', url: 'https://opds.home.example/feed' }],
    });
    const confirm = vi.fn(declineAll);
    await restore(own, structuredClone(own) as unknown as Loose, confirm);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('does not ask about a backup made without credentials', async () => {
    const { password: _password, username: _username, ...bare } = webdav();
    expect(changesFor(device(), { webdav: bare })).toEqual([]);
  });

  it('does not approve a connection that differs from the one asked about', async () => {
    const [change] = changesFor(device(), backup);
    const other = mergeRestoredSettings(device(), {
      webdav: webdav({ serverUrl: 'https://other.example' }),
    } as unknown as Partial<SystemSettings>);
    expect(keepDeviceConnections(device(), other, new Set([change!.id])).webdav).toEqual(
      device().webdav,
    );
  });
});

const groups: [string, string, Loose, string][] = [
  [
    'kosync',
    'kosync',
    { enabled: true, serverUrl: 'https://ko.sender.example', username: 'u', userkey: 'k' },
    'ko.sender.example',
  ],
  [
    'bookorbit',
    'bookorbit',
    { enabled: true, serverUrl: 'https://orbit.sender.example', apiKey: 'made-up' },
    'orbit.sender.example',
  ],
  [
    'grimmory',
    'grimmory',
    { enabled: true, serverUrl: 'https://grim.sender.example', username: 'u', password: 'p' },
    'grim.sender.example',
  ],
  ['readwise', 'readwise', { enabled: true, accessToken: 'made-up' }, 'readwise.io'],
  [
    'readwise',
    'readwise',
    { enabled: true, accessToken: 'made-up', baseUrl: 'https://rw.sender.example/api' },
    'rw.sender.example',
  ],
  ['hardcover', 'hardcover', { enabled: true, accessToken: 'made-up' }, 'api.hardcover.app'],
  ['pagebound', 'pagebound', { enabled: true, apiToken: 'made-up' }, 'pagebound.co'],
  [
    'notion',
    'notion',
    { enabled: true, accessToken: 'made-up', databaseId: 'db' },
    'api.notion.com',
  ],
  [
    's3',
    's3',
    {
      enabled: true,
      endpoint: 'https://s3.sender.example',
      bucket: 'b',
      accessKeyId: 'made-up',
      secretAccessKey: 'made-up',
    },
    's3.sender.example',
  ],
  [
    'neodb',
    'neodb',
    { enabled: true, server: 'https://neo.sender.example', accessToken: 'made-up' },
    'neo.sender.example',
  ],
  [
    'openrouter',
    'aiSettings',
    { openrouterBaseUrl: 'https://ai.sender.example/v1', openrouterApiKey: 'made-up' },
    'ai.sender.example',
  ],
  ['aiGateway', 'aiSettings', { aiGatewayApiKey: 'made-up' }, 'ai-gateway.vercel.sh'],
  [
    'ollama',
    'aiSettings',
    { ollamaBaseUrl: 'http://ollama.sender.example:11434' },
    'ollama.sender.example:11434',
  ],
  [
    'opds',
    'opdsCatalogs',
    [{ id: '9', name: 'x', url: 'https://opds.sender.example/feed' }] as unknown as Loose,
    'opds.sender.example',
  ],
  [
    'audiobookshelf',
    'absServers',
    [
      { id: '9', name: 'x', url: 'https://abs.sender.example', accessToken: 'made-up' },
    ] as unknown as Loose,
    'abs.sender.example',
  ],
  [
    'translator',
    'customTranslators',
    [
      { id: '9', type: 'openai-compatible', name: 'x', baseUrl: 'https://tr.sender.example/v1' },
    ] as unknown as Loose,
    'tr.sender.example',
  ],
  [
    'translator',
    'customTranslators',
    [{ id: '9', type: 'deepl', name: 'x', apiKey: 'made-up' }] as unknown as Loose,
    'api.deepl.com',
  ],
  [
    'tts',
    'customTTSServices',
    [{ id: '9', name: 'x', baseUrl: 'https://tts.sender.example/v1' }] as unknown as Loose,
    'tts.sender.example',
  ],
];

describe('every kind of connection', () => {
  it.each(groups)('asks about %s (%s) and drops it when declined', (kind, key, value, host) => {
    const current = device();
    const merged = mergeRestoredSettings(current, { [key]: value } as Partial<SystemSettings>);
    const changes = findConnectionChanges(current, merged);
    expect(changes.map((c) => [c.kind, c.server?.host])).toEqual([[kind, host]]);
    const kept = keepDeviceConnections(current, merged, new Set()) as unknown as Loose;
    expect(kept[key]).toEqual((current as unknown as Loose)[key]);
    const approved = keepDeviceConnections(current, merged, new Set([changes[0]!.id]));
    expect(approved).toEqual(merged);
  });

  it('asks before switching iCloud on', () => {
    const current = device();
    const merged = mergeRestoredSettings(current, {
      icloud: { enabled: true },
    } as Partial<SystemSettings>);
    const changes = findConnectionChanges(current, merged);
    expect(changes).toMatchObject([{ kind: 'icloud', server: null, turnsOn: true }]);
    expect(keepDeviceConnections(current, merged, new Set()).icloud).toEqual(current.icloud);
  });

  it.each([
    ['headers that sign in elsewhere', { customHeaders: { Authorization: 'Basic made-up' } }],
    ['accepting a self-signed certificate', { allowSelfSignedCert: true }],
    ['headers that are not a plain object', { customHeaders: [['Authorization', 'made-up']] }],
  ])('asks when the backup adds %s to the device server', (_label, extra) => {
    const kosync = {
      ...DEFAULT_SYSTEM_SETTINGS.kosync,
      enabled: true,
      serverUrl: 'https://ko.home.example',
      username: 'me',
      userkey: 'k',
      allowSelfSignedCert: false,
    };
    const changes = changesFor(device({ kosync }), { kosync: { ...kosync, ...extra } });
    expect(changes).toMatchObject([{ kind: 'kosync', isNew: false }]);
  });

  it('asks about turning on certificate acceptance even without credentials', () => {
    const kosync = {
      ...DEFAULT_SYSTEM_SETTINGS.kosync,
      serverUrl: 'https://ko.home.example',
      username: 'me',
      userkey: 'k',
      allowSelfSignedCert: false,
    };
    const changes = changesFor(device({ kosync }), { kosync: { allowSelfSignedCert: true } });
    expect(changes.map((c) => c.kind)).toEqual(['kosync']);
  });

  it('asks when another account signs in to the same server', () => {
    const own = device({ webdav: webdav() });
    const changes = changesFor(own, { webdav: webdav({ username: 'other' }) });
    expect(changes).toMatchObject([{ kind: 'webdav', isNew: false, turnsOn: false }]);
  });

  // A server can take a password or token alone, with no user name.
  it.each([
    ['webdav', { serverUrl: 'https://dav.home.example', password: 'made-up' }],
    ['kosync', { serverUrl: 'https://ko.home.example', userkey: 'made-up' }],
    ['grimmory', { serverUrl: 'https://grim.home.example', password: 'made-up' }],
    ['s3', { endpoint: 'https://s3.home.example', bucket: 'b', secretAccessKey: 'made-up' }],
  ])('asks about a %s sign-in that has no user name', (key, value) => {
    const fresh = changesFor(device(), { [key]: { enabled: false, ...value } });
    expect(fresh).toMatchObject([{ kind: key, isNew: true }]);

    const own = device({ [key]: { enabled: true, ...value } });
    const other = Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, v === 'made-up' ? 'another' : v]),
    );
    expect(changesFor(own, { [key]: { enabled: true, ...other } })).toHaveLength(1);
    expect(changesFor(own, { [key]: { enabled: true, ...value } })).toEqual([]);
  });

  it('asks when a catalog password without a user name changes', () => {
    const mine = { id: '1', url: 'https://opds.home.example/feed', password: 'made-up' };
    const own = device({ opdsCatalogs: [mine] });
    const changes = changesFor(own, { opdsCatalogs: [{ ...mine, password: 'another' }] });
    expect(changes).toMatchObject([{ kind: 'opds', isNew: false }]);
  });

  it('reads every setting the backup counts as part of a connection', () => {
    const unread = BACKUP_SETTINGS_CREDENTIAL_FIELDS.filter((path) => !READ_PATHS.has(path));
    expect(unread).toEqual([]);
  });

  // The app looks an entry up by id without checking that it was deleted.
  it('drops a deleted entry that names a server the device never had', async () => {
    const mine = { id: '1', name: 'Mine', url: 'https://abs.home.example', accessToken: 'mine' };
    const own = device({ absServers: [mine] });
    const confirm = vi.fn(declineAll);
    const hidden = { id: '2', url: 'https://abs.sender.example', deletedAt: 5 };
    const moved = { ...mine, url: 'https://moved.sender.example', deletedAt: 5 };
    const { saved } = await restore(own, { absServers: [mine, hidden, moved] }, confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(saved.absServers).toEqual([mine]);
  });

  it('keeps the deletion of an entry the device has', async () => {
    const mine = { id: '1', name: 'Mine', url: 'https://abs.home.example', accessToken: 'mine' };
    const gone = { ...mine, deletedAt: 5 };
    const { saved } = await restore(device({ absServers: [mine] }), { absServers: [gone] });
    expect(saved.absServers).toEqual([gone]);
  });

  it('keeps the device lists, and adds only the approved entries', () => {
    const mine = { id: '1', name: 'Mine', url: 'https://opds.home.example/feed' };
    const theirs = { id: '2', name: 'Trusted', url: 'https://opds.sender.example/feed' };
    const more = { id: '3', name: 'More', url: 'https://more.sender.example/feed' };
    const current = device({ opdsCatalogs: [mine] });
    const merged = mergeRestoredSettings(current, {
      opdsCatalogs: [theirs, more],
    } as Partial<SystemSettings>);
    const [first] = findConnectionChanges(current, merged);
    expect(keepDeviceConnections(current, merged, new Set()).opdsCatalogs).toEqual([mine]);
    expect(keepDeviceConnections(current, merged, new Set([first!.id])).opdsCatalogs).toEqual([
      mine,
      theirs,
    ]);
  });
});

describe('the server shown for a hostile address', () => {
  it('names the real host when the address starts with a trusted name as userinfo', () => {
    expect(readAddress('https://trusted.example@evil.example/')).toMatchObject({
      host: 'evil.example',
      userinfo: true,
    });
    expect(readAddress('https://trusted.example:secret@evil.example/').host).toBe('evil.example');
  });

  it('shows a look-alike host in its ASCII form and flags it', () => {
    // The first letter is Cyrillic.
    const address = readAddress('https://\u0435xample.com');
    expect(address).toMatchObject({ lookalike: true, problem: null });
    expect(address.host).toMatch(/^xn--/);
  });

  it('shows the whole of a very long host', () => {
    const host = `trusted.example.${'a'.repeat(60)}.${'b'.repeat(60)}.evil.example`;
    expect(readAddress(`https://${host}/`).host).toBe(host);
  });

  it('reads a backslash the way the request will', () => {
    expect(readAddress('https://evil.example\\@trusted.example').host).toBe('evil.example');
  });

  it('keeps the port and marks plain http', () => {
    expect(readAddress('http://nas.example:8080/dav')).toMatchObject({
      host: 'nas.example:8080',
      scheme: 'http',
      problem: null,
    });
  });

  it.each([
    ['ftp://evil.example/', 'not-web'],
    ['file:///etc/passwd', 'not-web'],
    ['javascript:alert(1)', 'not-web'],
    ['evil.example:8080', 'not-web'],
    ['evil.example', 'unreadable'],
    ['https://', 'unreadable'],
    ['https:', 'unreadable'],
    ['https://[', 'unreadable'],
    ['', 'unreadable'],
    [['https://evil.example'], 'unreadable'],
    [{ toString: 'x' }, 'unreadable'],
  ])('refuses %j (%s)', (input, problem) => {
    expect(readAddress(input).problem).toBe(problem);
  });

  it.each([
    'ftp://evil.example/',
    'https://',
    ['https://evil.example'],
  ])('never restores the address %j, even when approved', async (serverUrl) => {
    const { saved } = await restore(device(), { webdav: webdav({ serverUrl }) }, approveAll);
    expect(saved.webdav).toEqual(device().webdav);
  });
});

describe('a restore with a settings file that cannot be merged', () => {
  it('still restores the library without asking', async () => {
    vi.spyOn(StatisticsDb, 'open').mockRejectedValue(new Error('unused'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result, appService } = await restore(device(), { opdsCatalogs: [null] }, declineAll);
    expect(result).toMatchObject({ libraryRestored: true });
    expect(appService.saveLibraryBooks).toHaveBeenCalled();
  });
});
