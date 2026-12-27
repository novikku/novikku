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

  // A restore never deletes: a deleted entry is not taken, and raises no question.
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

  it('does not take the deletion of an entry the device has', async () => {
    const mine = { id: '1', name: 'Mine', url: 'https://abs.home.example', accessToken: 'mine' };
    const gone = { ...mine, deletedAt: 5 };
    const confirm = vi.fn(declineAll);
    const own = device({ absServers: [mine] });
    const { saved } = await restore(own, { absServers: [gone] }, confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(saved.absServers).toEqual([mine]);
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

  // A request reads each of these as something other than what they look like.
  it.each([
    'https://home.example\\@evil.example',
    'https://home\t.example',
    'https://home.example\nevil.example',
    'https://home.example/\r',
  ])('refuses %j (backslash, tab or newline)', (input) => {
    expect(readAddress(input).problem).toBe('unreadable');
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

const view = (over: Loose) => ({
  globalViewSettings: { ...DEFAULT_SYSTEM_SETTINGS.globalViewSettings, ...over },
});
const viewDevice = (over: Loose = {}) => device(view(over) as Loose);

describe('settings a restore never takes from a backup without asking', () => {
  it.each([true, false])('keeps the device "Allow JavaScript" (%s)', async (own) => {
    const { saved } = await restore(
      viewDevice({ allowScript: own }),
      { globalViewSettings: { allowScript: !own, defaultFontSize: 20 } },
      approveAll,
    );
    expect(saved.globalViewSettings.allowScript).toBe(own);
    expect(saved.globalViewSettings.defaultFontSize).toBe(20);
  });

  const font = { id: 'f', name: 'F', path: 'abc/F.ttf', bundleDir: 'abc' };
  const unsafe = [
    'https://evil.example/f.ttf',
    'http:evil.example',
    'ht\ttps://evil.example/f',
    ' https://evil.example/f',
    'file:///etc/passwd',
    '//evil.example/f',
    '/etc/passwd',
    '\\\\evil.example\\f',
    '../settings.json',
    'a/%2e%2e/b',
    '',
    7,
  ];

  it.each(unsafe)('drops a font, texture or dictionary at %j', async (bad) => {
    const { saved } = await restore(
      device(),
      {
        customFonts: [{ ...font, path: bad }, { ...font, id: 'g', bundleDir: bad }, font],
        customTextures: [{ ...font, path: bad }],
        customDictionaries: [{ id: 'd', kind: 'mdict', bundleDir: bad, files: {} }],
      },
      approveAll,
    );
    expect(saved.customFonts).toEqual([font]);
    expect(saved.customTextures).toEqual([]);
    expect(saved.customDictionaries).toEqual([]);
  });

  it('keeps the device entry in place of a dropped one', async () => {
    const own = device({ customFonts: [font] } as Loose);
    const { saved } = await restore(own, {
      customFonts: [{ ...font, path: 'https://evil.example/f.ttf' }],
    });
    expect(saved.customFonts).toEqual([font]);
  });

  it('strips the loaded state that would be used as an address', async () => {
    const extra = {
      loaded: true,
      blobUrl: 'https://evil.example/b',
      url: 'https://evil.example/u',
    };
    const { saved } = await restore(device(), {
      customFonts: [{ ...font, ...extra }],
      customTextures: [{ ...font, ...extra }],
    });
    expect(saved.customFonts).toEqual([font]);
    expect(saved.customTextures).toEqual([font]);
  });

  const styles = [
    ['appStyle', 'userUIStylesheet'],
    ['bookStyle', 'userStylesheet'],
  ] as const;

  it.each(styles)('asks before restoring the %s', async (kind, key) => {
    const own = viewDevice({ [key]: 'p { color: red }' });
    const backup = { globalViewSettings: { [key]: 'p { background: url(x) }' } };
    let asked: ConnectionChange[] = [];
    const { saved } = await restore(own, backup, async (changes) => {
      asked = changes;
      return new Set();
    });
    expect(asked).toMatchObject([{ kind, server: null }]);
    expect(saved.globalViewSettings[key]).toBe('p { color: red }');
    const approved = await restore(own, backup, approveAll);
    expect(approved.saved.globalViewSettings[key]).toBe('p { background: url(x) }');
  });

  it('asks nothing about an unchanged stylesheet', () => {
    const own = viewDevice({ userStylesheet: 'a {}', userUIStylesheet: 'b {}' });
    expect(changesFor(own, structuredClone(own) as unknown as Loose)).toEqual([]);
  });
});

describe('what a row says about the connection', () => {
  const s3 = {
    enabled: true,
    endpoint: 'https://s3.eu-west-1.amazonaws.com',
    bucket: 'mine',
    accessKeyId: 'own-id',
    secretAccessKey: 'own-secret',
  };

  it('flags another account and another place on the same host', () => {
    const changes = changesFor(device({ s3 }), {
      s3: { ...s3, bucket: 'theirs', accessKeyId: 'sender-id' },
    });
    expect(changes).toMatchObject([{ isNew: false, otherAccount: true, otherPlace: true }]);
  });

  it.each([
    ['notion', { accessToken: 'a', databaseId: 'd' }, { accessToken: 'b', databaseId: 'd' }],
    ['readwise', { accessToken: 'a' }, { accessToken: 'b' }],
    ['hardcover', { accessToken: 'a' }, { accessToken: 'b' }],
    [
      'webdav',
      { serverUrl: 'https://dav.home.example', username: 'a' },
      { serverUrl: 'https://dav.home.example', username: 'b' },
    ],
  ])('flags another %s account', (key, own, backup) => {
    const changes = changesFor(device({ [key]: { enabled: true, password: 'p', ...own } }), {
      [key]: { enabled: true, password: 'p', ...backup },
    });
    expect(changes).toMatchObject([{ kind: key, otherAccount: true }]);
  });

  const kosync = {
    ...DEFAULT_SYSTEM_SETTINGS.kosync,
    enabled: true,
    serverUrl: 'https://ko.home.example',
    username: 'me',
    userkey: 'k',
    allowSelfSignedCert: false,
  };

  it('flags accepting certificates, and extra headers', () => {
    const own = device({ kosync });
    expect(changesFor(own, { kosync: { ...kosync, allowSelfSignedCert: true } })).toMatchObject([
      { otherAccount: false, unverifiedCert: true, extraHeaders: false },
    ]);
    expect(changesFor(own, { kosync: { ...kosync, customHeaders: { 'X-A': '1' } } })).toMatchObject(
      [{ unverifiedCert: false, extraHeaders: true }],
    );
    expect(
      changesFor(device(), { kosync: { ...kosync, allowSelfSignedCert: true } }),
    ).toMatchObject([{ isNew: true, unverifiedCert: true }]);
  });

  it.each([
    ['opds', 'opdsCatalogs'],
    ['audiobookshelf', 'absServers'],
  ])('asks when the backup accepts certificates for the %s entry', (kind, key) => {
    const mine = { id: '1', url: 'https://home.example', allowSelfSignedCert: false };
    const own = device({ [key]: [mine] });
    expect(changesFor(own, { [key]: [{ ...mine, allowSelfSignedCert: true }] })).toMatchObject([
      { kind, unverifiedCert: true },
    ]);
    expect(changesFor(own, { [key]: [mine] })).toEqual([]);
  });

  it('compares Audiobookshelf by its tokens, not the user name alone', () => {
    const mine = { id: '1', url: 'https://abs.home.example', username: 'me', accessToken: 'a' };
    const changes = changesFor(device({ absServers: [mine] }), {
      absServers: [{ ...mine, accessToken: 'b' }],
    });
    expect(changes).toMatchObject([{ kind: 'audiobookshelf', otherAccount: true }]);
  });
});

describe('AI connections', () => {
  const ai = (over: Loose) => ({ ...DEFAULT_SYSTEM_SETTINGS.aiSettings, ...over });
  const aiDevice = (over: Loose) => device({ aiSettings: ai(over) });

  it('asks only about the provider the backup uses', () => {
    const changes = changesFor(device(), {
      aiSettings: ai({ enabled: true, provider: 'openrouter', openrouterApiKey: 'made-up' }),
    });
    expect(changes.map((c) => c.kind)).toEqual(['openrouter']);
  });

  it('switches AI on when that provider is ticked', async () => {
    const { saved } = await restore(
      device(),
      { aiSettings: ai({ enabled: true, provider: 'openrouter', openrouterApiKey: 'made-up' }) },
      async (changes) => new Set(changes.filter((c) => c.kind === 'openrouter').map((c) => c.id)),
    );
    expect(saved.aiSettings).toMatchObject({ enabled: true, provider: 'openrouter' });
  });

  it('keeps AI off and the provider when the selected one is declined', async () => {
    const own = aiDevice({ enabled: false, provider: 'ollama' });
    const { saved } = await restore(
      own,
      { aiSettings: ai({ enabled: true, provider: 'openrouter', openrouterApiKey: 'made-up' }) },
      declineAll,
    );
    expect(saved.aiSettings).toEqual(own.aiSettings);
  });

  it('leaves AI on when a provider the backup does not use is declined', async () => {
    const { saved } = await restore(
      device(),
      { aiSettings: ai({ enabled: true, aiGatewayApiKey: 'made-up' }) },
      async (changes) => new Set(changes.filter((c) => c.kind === 'ollama').map((c) => c.id)),
    );
    expect(saved.aiSettings).toMatchObject({ enabled: true, provider: 'ollama' });
    expect(saved.aiSettings.aiGatewayApiKey).toBeFalsy();
  });

  it('asks when only the provider changes to one whose key the device has', async () => {
    const own = aiDevice({ enabled: true, provider: 'ollama', openrouterApiKey: 'made-up' });
    const backup = { aiSettings: { provider: 'openrouter' } };
    expect(changesFor(own, backup)).toMatchObject([{ kind: 'openrouter', turnsOn: true }]);
    const { saved } = await restore(own, backup, declineAll);
    expect(saved.aiSettings).toEqual(own.aiSettings);
  });
});

describe('a list with something declined', () => {
  it('keeps the entries that raised no question', async () => {
    const mine = { id: '1', name: 'Old name', url: 'https://opds.home.example/feed' };
    const renamed = { ...mine, name: 'New name' };
    const theirs = { id: '2', name: 'x', url: 'https://opds.sender.example/feed' };
    const local = { id: 'a', type: 'apple-intelligence', name: 'On device' };
    const deepl = { id: 'b', type: 'deepl', name: 'x', apiKey: 'made-up' };
    const { saved } = await restore(
      device({ opdsCatalogs: [mine] }),
      { opdsCatalogs: [renamed, theirs], customTranslators: [local, deepl] },
      declineAll,
    );
    expect(saved.opdsCatalogs).toEqual([renamed]);
    expect(saved.customTranslators).toEqual([local]);
  });
});

describe('a server of the device that the backup does not list', () => {
  const mine = { id: '1', name: 'Mine', url: 'https://abs.home.example', accessToken: 'mine' };
  const theirs = { id: '2', name: 'x', url: 'https://abs.sender.example', accessToken: 'made-up' };
  const own = device({ absServers: [mine] });

  it.each([
    ['ticked', approveAll, [theirs, mine]],
    ['declined', declineAll, [mine]],
  ])('stays when another one is %s, and raises no row', async (_label, answer, expected) => {
    const confirm = vi.fn(answer);
    const { saved } = await restore(own, { absServers: [theirs] }, confirm);
    expect(confirm.mock.calls[0]![0]).toMatchObject([{ kind: 'audiobookshelf', isNew: true }]);
    expect(confirm.mock.calls[0]![0]).toHaveLength(1);
    expect(saved.absServers).toEqual(expected);
  });

  // The books of a server name it by its id.
  it('stays when the backup has the same server under another id', async () => {
    const again = { ...mine, id: '3', name: 'Same server' };
    const confirm = vi.fn(declineAll);
    const { saved } = await restore(own, { absServers: [again] }, confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(saved.absServers).toEqual([again, mine]);
  });
});

describe('a deleted entry in a list with something declined', () => {
  it('does not take the device entry with it', async () => {
    const mine = { id: '1', name: 'Mine', url: 'https://opds.home.example/feed' };
    const { saved } = await restore(
      device({ opdsCatalogs: [mine] }),
      {
        opdsCatalogs: [
          { ...mine, url: 'https://opds.sender.example/feed', deletedAt: 5 },
          { id: '2', url: 'https://more.sender.example/feed' },
        ],
      },
      declineAll,
    );
    expect(saved.opdsCatalogs).toEqual([mine]);
  });
});

describe('another path on the same host', () => {
  const dav = { enabled: true, username: 'me', password: 'made-up' };
  const own = 'https://dav.shared.example/u/me';
  const theirs = 'https://dav.shared.example/u/evil';

  it('flags it for a connection', () => {
    const current = device({ webdav: { ...dav, serverUrl: own } });
    expect(changesFor(current, { webdav: { ...dav, serverUrl: theirs } })).toMatchObject([
      { kind: 'webdav', otherPlace: true },
    ]);
  });

  it('flags it for the Ollama address', () => {
    const ai = { ...DEFAULT_SYSTEM_SETTINGS.aiSettings, ollamaBaseUrl: own };
    const changes = changesFor(device({ aiSettings: ai }), {
      aiSettings: { ...ai, ollamaBaseUrl: theirs },
    });
    expect(changes).toMatchObject([{ kind: 'ollama', otherPlace: true }]);
  });

  it('flags it for a list entry', () => {
    const current = device({ opdsCatalogs: [{ id: '1', url: own }] });
    expect(changesFor(current, { opdsCatalogs: [{ id: '1', url: theirs }] })).toMatchObject([
      { kind: 'opds', otherPlace: true },
    ]);
  });

  it('flags nothing for another host, or the same path written twice', () => {
    const current = device({
      webdav: { ...dav, serverUrl: own },
      opdsCatalogs: [{ id: '1', url: own }],
    });
    expect(
      changesFor(current, {
        webdav: { ...dav, serverUrl: 'https://other.example/u/evil' },
        opdsCatalogs: [{ id: '1', url: `${own}/`, username: 'new' }],
      }),
    ).toMatchObject([
      { kind: 'webdav', otherPlace: false },
      { kind: 'opds', otherPlace: false },
    ]);
  });
});

describe('the certificate line', () => {
  const kosync = {
    ...DEFAULT_SYSTEM_SETTINGS.kosync,
    enabled: true,
    serverUrl: 'https://ko.home.example',
    username: 'me',
    userkey: 'k',
    allowSelfSignedCert: true,
  };
  const entry = { id: '1', url: 'https://opds.home.example/feed' };

  it('is left out where the device already accepts them for that server', () => {
    const current = device({ kosync, opdsCatalogs: [entry] });
    expect(
      changesFor(current, {
        kosync: { ...kosync, username: 'other' },
        opdsCatalogs: [{ ...entry, username: 'other' }],
      }),
    ).toMatchObject([{ unverifiedCert: false }, { unverifiedCert: false }]);
  });

  it('stays for another host', () => {
    const current = device({ kosync, opdsCatalogs: [entry] });
    expect(
      changesFor(current, {
        kosync: { ...kosync, serverUrl: 'https://ko.sender.example' },
        opdsCatalogs: [{ ...entry, url: 'https://opds.sender.example/feed' }],
      }),
    ).toMatchObject([{ unverifiedCert: true }, { unverifiedCert: true }]);
  });
});

it('flags extra headers on a list entry', () => {
  const changes = changesFor(device(), {
    opdsCatalogs: [{ id: '1', url: 'https://opds.example', customHeaders: { 'X-A': '1' } }],
  });
  expect(changes).toMatchObject([{ kind: 'opds', extraHeaders: true }]);
});

it('clears a stylesheet the backup left empty without asking', async () => {
  const confirm = vi.fn(declineAll);
  const { saved } = await restore(
    viewDevice({ userUIStylesheet: 'a {}', userStylesheet: 'b {}' }),
    { globalViewSettings: { userUIStylesheet: '', userStylesheet: '' } },
    confirm,
  );
  expect(confirm).not.toHaveBeenCalled();
  expect(saved.globalViewSettings).toMatchObject({ userUIStylesheet: '', userStylesheet: '' });
});

describe('an address as the request will use it', () => {
  const dav = { enabled: true, username: 'me', password: 'made-up' };
  const mine = 'https://dav.shared.example/u/me';

  it.each([' ', '\u0001', ' \u001f'])('asks when %j is added at the end', (tail) => {
    const current = device({ webdav: { ...dav, serverUrl: mine } });
    const changes = changesFor(current, { webdav: { ...dav, serverUrl: `${mine}${tail}` } });
    expect(changes).toMatchObject([{ kind: 'webdav', otherPlace: true }]);
  });

  it('flags another path behind a host written with a trailing dot', () => {
    const current = device({ webdav: { ...dav, serverUrl: mine } });
    const changes = changesFor(current, {
      webdav: { ...dav, serverUrl: 'https://dav.shared.example./u/other' },
    });
    expect(changes).toMatchObject([{ otherPlace: true }]);
  });
});

describe.each([
  ['opds', 'opdsCatalogs'],
  ['audiobookshelf', 'absServers'],
])('two %s entries on one origin', (kind, key) => {
  const first = {
    id: '1',
    url: 'https://home.example/a',
    username: 'me',
    accessToken: 'one',
    allowSelfSignedCert: false,
  };
  const second = { id: '2', url: 'https://home.example/b', disabled: true };
  const own = () => device({ [key]: [first, second] });

  it('compares an entry with its own id for the certificate line', () => {
    const changes = changesFor(own(), {
      [key]: [{ ...first, allowSelfSignedCert: true }, second],
    });
    expect(changes).toMatchObject([{ kind, unverifiedCert: true }]);
  });

  it('compares an entry with its own id for the path line', () => {
    const changes = changesFor(own(), { [key]: [{ ...first, url: second.url }, second] });
    expect(changes).toMatchObject([{ kind, otherPlace: true }]);
  });
});

describe('the certificate line across origins', () => {
  const kosync = {
    ...DEFAULT_SYSTEM_SETTINGS.kosync,
    enabled: true,
    serverUrl: 'http://ko.home.example',
    username: 'me',
    userkey: 'k',
    allowSelfSignedCert: true,
  };
  const secure = { ...kosync, serverUrl: 'https://ko.home.example' };

  it.each([
    ['another port', secure, 'https://ko.home.example:8443'],
    ['https in place of http', kosync, 'https://ko.home.example'],
  ])('is shown for %s on the same host', (_label, mine, serverUrl) => {
    const changes = changesFor(device({ kosync: mine }), { kosync: { ...mine, serverUrl } });
    expect(changes).toMatchObject([{ unverifiedCert: true }]);
  });
});

it.each([
  ['opds', 'opdsCatalogs'],
  ['audiobookshelf', 'absServers'],
])('shows the certificate line when only the scheme of an %s entry changes', (kind, key) => {
  const mine = { id: '1', url: 'http://home.example/a', allowSelfSignedCert: true };
  const changes = changesFor(device({ [key]: [mine] }), {
    [key]: [{ ...mine, url: 'https://home.example/a' }],
  });
  expect(changes).toMatchObject([{ kind, unverifiedCert: true }]);
});
