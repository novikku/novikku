/**
 * What a restored backup would connect to (P0-13). A backup file can come from
 * anyone, so restoring one asks before it adds, replaces or switches on a server
 * connection, or adds custom CSS, which can load from anywhere. These functions compare the device's settings with the merged
 * result of the restore, which is what would be written, and put the device's
 * own values back for whatever was not approved.
 */
import type { FileEntry } from '@zip.js/zip.js';
import { NEODB_DEFAULT_SERVER, READWISE_API_BASE_URL } from '@/services/constants';
import { DEFAULT_AI_SETTINGS } from '@/services/ai/constants';
import { isKindOffered } from './offeredKinds';
import { keepSafeSettings } from './restoreSafety';
import { isObject, keepOwn, type LeftOut, type Loose, putBack } from './restoreValues';
import type { AIProviderName } from '@/services/ai/types';
import type { SystemSettings } from '@/types/settings';

export type ConnectionKind =
  | 'kosync'
  | 'bookorbit'
  | 'grimmory'
  | 'readwise'
  | 'hardcover'
  | 'pagebound'
  | 'notion'
  | 's3'
  | 'webdav'
  | 'neodb'
  | 'icloud'
  | 'openrouter'
  | 'aiGateway'
  | 'ollama'
  | 'opds'
  | 'audiobookshelf'
  | 'translator'
  | 'tts'
  | 'appStyle'
  | 'bookStyle'
  | 'savedStyles';

export interface ServerAddress {
  /** As the request would name it: ASCII, with the port, without any sign-in. */
  host: string;
  scheme: string;
  /** Has a sign-in before the host, which can pass for the server's name. */
  userinfo: boolean;
  /** Has a non-Latin name, which can look like another one. */
  lookalike: boolean;
  /** Set when there is no server to name; such a connection is never restored. */
  problem: 'unreadable' | 'not-web' | null;
}

export interface ConnectionChange {
  /** Identifies exactly this connection. Holds sign-ins: never show or log it. */
  id: string;
  kind: ConnectionKind;
  /** Null for iCloud and the stylesheets, which have no address. */
  server: ServerAddress | null;
  isNew: boolean;
  turnsOn: boolean;
  blocked: boolean;
  /** The device signs in here as someone else. */
  otherAccount?: boolean;
  /** Somewhere else on the same server: a path, bucket, folder or database. */
  otherPlace?: boolean;
  unverifiedCert?: boolean;
  extraHeaders?: boolean;
  /** For styles saved with books: how many books, and whether any restyles the app. */
  count?: number;
  appStyle?: boolean;
}

/** The one question about the styles saved with books, whichever books they are. */
export const SAVED_STYLES = 'savedStyles';

const get = (from: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((at, key) => (isObject(at) ? at[key] : undefined), from);

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && !value.trim());

export function readAddress(input: unknown): ServerAddress {
  const none = { host: '', scheme: '', userinfo: false, lookalike: false };
  // The URL parser reads a backslash as a slash and drops tabs and newlines, so
  // such an address names another host than it seems to.
  if (typeof input !== 'string' || /[\\\t\n\r]/.test(input)) {
    return { ...none, problem: 'unreadable' };
  }
  try {
    const url = new URL(input);
    const scheme = url.protocol.slice(0, -1);
    if (scheme !== 'http' && scheme !== 'https') return { ...none, scheme, problem: 'not-web' };
    // Clients append their paths to the address: that must not change the host.
    const appended = new URL(`${input.replace(/\/+$/, '')}/p`);
    if (!url.host || appended.host !== url.host) return { ...none, problem: 'unreadable' };
    return {
      host: url.host,
      scheme,
      userinfo: !!(url.username || url.password),
      lookalike: url.hostname.split('.').some((label) => label.startsWith('xn--')),
      problem: null,
    };
  } catch {
    return { ...none, problem: 'unreadable' };
  }
}

/**
 * The address as a client extends it: it appends a path to the string, so a
 * space or control character at its end stays in the request.
 */
const asRequested = (address: string) => `${address.replace(/\/+$/, '')}/`;

/** The same address written two ways compares equal. */
const canonical = (address: unknown): unknown => {
  if (typeof address !== 'string') return address;
  try {
    return new URL(asRequested(address)).href.replace(/\/+$/, '');
  } catch {
    return address;
  }
};

/** The parts of an address that pick a server, and a place on it. */
const partsOf = (address: unknown) => {
  if (typeof address !== 'string') return null;
  try {
    const url = new URL(asRequested(address));
    return {
      origin: url.origin,
      // `example.com.` names the same server as `example.com`.
      host: `${url.hostname.replace(/\.$/, '')}:${url.port}`,
      path: url.pathname.replace(/\/+$/, '') + url.search,
    };
  } catch {
    return null;
  }
};

/** Custom headers in one order; anything that isn't an object counts as it is. */
const headersOf = (value: unknown) => {
  if (!isObject(value)) return value || null;
  const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? entries : null;
};

interface Group {
  kind: ConnectionKind;
  slice: keyof SystemSettings;
  /** The setting that holds the address; absent for a service with a fixed one. */
  address?: string;
  /** Used when the address is left blank, or always when there is no setting. */
  fallback?: string;
  /** What names the account. */
  account: string[];
  /** The other credentials: they name it when the above are blank. */
  secrets: string[];
  /** Other settings that change where the data goes, and how to read a blank one. */
  target?: [path: string, read: (value: unknown) => unknown][];
  /** Settings the connection carries that change nothing about it. */
  display?: string[];
  /** Has `allowSelfSignedCert`. */
  tls?: boolean;
  /** For AI: the connection is on only while AI is on and uses this provider. */
  provider?: AIProviderName;
}

// Each server connection `backupService` restores, plus the two it merges from
// any backup: the AI Gateway key and the Ollama address.
const GROUPS: Group[] = [
  {
    kind: 'kosync',
    slice: 'kosync',
    address: 'kosync.serverUrl',
    account: ['kosync.username'],
    secrets: ['kosync.userkey', 'kosync.password'],
    tls: true,
  },
  {
    kind: 'bookorbit',
    slice: 'bookorbit',
    address: 'bookorbit.serverUrl',
    account: ['bookorbit.username', 'bookorbit.apiKey'],
    secrets: ['bookorbit.userkey', 'bookorbit.password'],
    tls: true,
  },
  {
    kind: 'grimmory',
    slice: 'grimmory',
    address: 'grimmory.serverUrl',
    account: ['grimmory.username'],
    secrets: ['grimmory.password'],
    tls: true,
  },
  {
    kind: 'readwise',
    slice: 'readwise',
    address: 'readwise.baseUrl',
    fallback: READWISE_API_BASE_URL,
    account: ['readwise.accessToken'],
    secrets: [],
  },
  {
    kind: 'hardcover',
    slice: 'hardcover',
    fallback: 'https://api.hardcover.app',
    account: ['hardcover.accessToken', 'hardcover.oauth.accessToken'],
    secrets: ['hardcover.oauth'],
  },
  {
    kind: 'pagebound',
    slice: 'pagebound',
    fallback: 'https://pagebound.co',
    account: ['pagebound.refreshToken', 'pagebound.apiToken'],
    secrets: [],
    display: ['pagebound.email'],
  },
  {
    kind: 'notion',
    slice: 'notion',
    fallback: 'https://api.notion.com',
    account: ['notion.accessToken'],
    secrets: [],
    target: [['notion.databaseId', (value) => value]],
  },
  {
    kind: 's3',
    slice: 's3',
    address: 's3.endpoint',
    account: ['s3.accessKeyId'],
    secrets: ['s3.secretAccessKey'],
    target: [
      ['s3.bucket', (value) => value],
      ['s3.region', (value) => value || 'auto'],
    ],
  },
  {
    kind: 'webdav',
    slice: 'webdav',
    address: 'webdav.serverUrl',
    account: ['webdav.username'],
    secrets: ['webdav.password'],
    target: [['webdav.rootPath', (value) => String(value ?? '').replace(/^\/+|\/+$/g, '')]],
  },
  {
    kind: 'neodb',
    slice: 'neodb',
    address: 'neodb.server',
    fallback: NEODB_DEFAULT_SERVER,
    account: ['neodb.accessToken'],
    secrets: ['neodb.client'],
    display: ['neodb.username'],
  },
  {
    kind: 'openrouter',
    slice: 'aiSettings',
    provider: 'openrouter',
    address: 'aiSettings.openrouterBaseUrl',
    fallback: DEFAULT_AI_SETTINGS.openrouterBaseUrl,
    account: ['aiSettings.openrouterApiKey'],
    secrets: [],
  },
  {
    kind: 'aiGateway',
    slice: 'aiSettings',
    provider: 'ai-gateway',
    fallback: 'https://ai-gateway.vercel.sh',
    account: ['aiSettings.aiGatewayApiKey'],
    secrets: [],
  },
  {
    kind: 'ollama',
    slice: 'aiSettings',
    provider: 'ollama',
    address: 'aiSettings.ollamaBaseUrl',
    fallback: DEFAULT_AI_SETTINGS.ollamaBaseUrl,
    account: [],
    secrets: [],
  },
];

// Every setting read above, so that a test notices one `backupService` adds.
export const READ_PATHS: ReadonlySet<string> = new Set(
  GROUPS.flatMap((group) => [
    `${group.slice}.enabled`,
    `${group.slice}.customHeaders`,
    ...(group.address ? [group.address] : []),
    ...group.account,
    ...group.secrets,
    ...(group.target ?? []).map(([path]) => path),
    ...(group.display ?? []),
  ]),
);

/** The settings that name the account, or all its credentials when they are blank. */
const identity = (names: unknown[], secrets: unknown[]) => (names.some(Boolean) ? names : secrets);

const readGroup = (group: Group, settings: SystemSettings) => {
  const stored = group.address ? get(settings, group.address) : undefined;
  const address = isBlank(stored) ? (group.fallback ?? '') : stored;
  const values = (paths: string[]) => paths.map((path) => get(settings, path) || '');
  const account = values(group.account);
  const secrets = values(group.secrets);
  const signedIn = [...account, ...secrets].some(Boolean);
  const slice = get(settings, group.slice);
  const place = JSON.stringify(group.target?.map(([path, read]) => read(get(settings, path))));
  const who = JSON.stringify(identity(account, secrets));
  return {
    address,
    who,
    place,
    signature: JSON.stringify([canonical(address), who, place]),
    headers: JSON.stringify(headersOf(get(slice, 'customHeaders'))),
    enabled:
      !!get(slice, 'enabled') && (!group.provider || get(slice, 'provider') === group.provider),
    relaxed: !!group.tls && get(slice, 'allowSelfSignedCert') !== false,
    signedIn,
    configured: signedIn || !isBlank(stored) || (!group.account.length && !!address),
  };
};

const groupChange = (group: Group, current: SystemSettings, merged: SystemSettings) => {
  const own = readGroup(group, current);
  const next = readGroup(group, merged);
  if (!next.configured) return null;
  const isNew = !own.configured || (next.signedIn && !own.signedIn);
  const turnsOn = next.enabled && !own.enabled;
  const differs =
    (next.signedIn && !own.signedIn) ||
    own.signature !== next.signature ||
    own.headers !== next.headers ||
    (next.relaxed && !own.relaxed);
  if (!turnsOn && !differs) return null;
  const server = readAddress(next.address);
  const was = partsOf(own.address);
  const is = partsOf(next.address);
  // The row names only the host, which may be one the user knows.
  const otherPath = !!was && !!is && was.host === is.host && was.path !== is.path;
  const accepted = own.signedIn && own.relaxed && !!was && was.origin === is?.origin;
  return {
    id: JSON.stringify([group.kind, next.signature, next.headers, next.enabled, next.relaxed]),
    kind: group.kind,
    server,
    isNew,
    turnsOn,
    blocked: !!server.problem,
    otherAccount: own.signedIn && next.signedIn && own.who !== next.who,
    otherPlace: otherPath || (own.signedIn && own.place !== next.place),
    unverifiedCert: next.relaxed && server.scheme !== 'http' && !accepted,
    extraHeaders: next.headers !== 'null',
  } satisfies ConnectionChange;
};

interface List {
  kind: ConnectionKind;
  key: 'opdsCatalogs' | 'absServers' | 'customTranslators' | 'customTTSServices';
  /** Undefined for an entry that runs on the device. */
  address: (entry: Loose) => unknown;
  account: string[];
  secrets: string[];
  tls?: boolean;
}

const LISTS: List[] = [
  {
    kind: 'opds',
    key: 'opdsCatalogs',
    address: (entry) => entry['url'] ?? '',
    account: ['username', 'accessToken'],
    secrets: ['password'],
    tls: true,
  },
  {
    kind: 'audiobookshelf',
    key: 'absServers',
    address: (entry) => entry['url'] ?? '',
    // The tokens are what signs in, whatever the username says.
    account: ['accessToken', 'refreshToken', 'username'],
    secrets: ['password'],
    tls: true,
  },
  {
    kind: 'translator',
    key: 'customTranslators',
    address: (entry) => {
      if (entry['type'] === 'apple-intelligence') return undefined;
      return entry['type'] === 'deepl' ? 'https://api.deepl.com' : (entry['baseUrl'] ?? '');
    },
    account: ['apiKey'],
    secrets: [],
  },
  {
    kind: 'tts',
    key: 'customTTSServices',
    address: (entry) => entry['baseUrl'] ?? '',
    account: ['apiKey'],
    secrets: [],
  },
];

const entriesOf = (list: unknown): Loose[] => (Array.isArray(list) ? list.filter(isObject) : []);

const readEntry = (list: List, entry: Loose) => {
  const address = list.address(entry);
  const account = list.account.map((key) => entry[key] || '');
  const secrets = list.secrets.map((key) => entry[key] || '');
  const who = JSON.stringify(identity(account, secrets));
  const headers = headersOf(entry['customHeaders']);
  return {
    id: entry['id'],
    address,
    who,
    headers,
    signedIn: [...account, ...secrets].some(Boolean),
    signature: JSON.stringify([canonical(address), entry['type'], who, headers]),
    enabled: !entry['disabled'],
    relaxed: !!list.tls && entry['allowSelfSignedCert'] !== false,
  };
};

/**
 * A deleted entry is not asked about, but the app can still look one up by its
 * id, so it is restored only for a connection the device already knows.
 */
const dropUnknownDeleted = (list: List, current: SystemSettings, entries: unknown) => {
  if (!Array.isArray(entries)) return entries;
  const known = new Set(entriesOf(current[list.key]).map((e) => readEntry(list, e).signature));
  return entries.filter(
    (entry) =>
      !isObject(entry) || !entry['deletedAt'] || known.has(readEntry(list, entry).signature),
  );
};

/** The entries of one list that would connect somewhere the device doesn't. */
const listChanges = (list: List, current: SystemSettings, merged: SystemSettings) => {
  const own = entriesOf(current[list.key])
    .filter((entry) => !entry['deletedAt'])
    .map((entry) => readEntry(list, entry));
  return entriesOf(merged[list.key]).flatMap((entry) => {
    if (entry['deletedAt']) return [];
    const next = readEntry(list, entry);
    if (next.address === undefined) return [];
    const same = own.filter((o) => o.signature === next.signature);
    if (same.some((o) => (o.enabled || !next.enabled) && (o.relaxed || !next.relaxed))) {
      return [];
    }
    const known = own.filter(
      (o) => o.id === next.id || canonical(o.address) === canonical(next.address),
    );
    const server = readAddress(next.address);
    const is = partsOf(next.address);
    // The device's entry of this id on this origin is the one that changes;
    // another entry there must not speak for it.
    const itself = own.filter((o) => o.id === next.id && partsOf(o.address)?.origin === is?.origin);
    const peers = itself.length ? itself : own;
    const sameHost = peers.flatMap((o) => {
      const was = partsOf(o.address);
      return was && was.host === is?.host ? [was] : [];
    });
    const accepted = peers.some((o) => o.relaxed && partsOf(o.address)?.origin === is?.origin);
    const change: ConnectionChange = {
      id: JSON.stringify([list.kind, next.id, next.signature, next.enabled, next.relaxed]),
      kind: list.kind,
      server,
      isNew: !known.length,
      turnsOn: next.enabled && !known.some((o) => o.enabled),
      blocked: !!server.problem,
      otherAccount:
        next.signedIn && known.some((o) => o.signedIn) && !known.some((o) => o.who === next.who),
      otherPlace: sameHost.length > 0 && !sameHost.some((was) => was.path === is?.path),
      unverifiedCert: next.relaxed && server.scheme !== 'http' && !accepted,
      extraHeaders: !!next.headers,
    };
    return [{ change, entry }];
  });
};

/** Custom CSS can load from any address, so a restore asks before changing it. */
const STYLES = [
  { kind: 'appStyle', key: 'userUIStylesheet' },
  { kind: 'bookStyle', key: 'userStylesheet' },
] as const;

const styleChanges = (current: SystemSettings, merged: SystemSettings): ConnectionChange[] =>
  STYLES.flatMap(({ kind, key }) => {
    const next: unknown = merged.globalViewSettings?.[key];
    // Removing a style loads nothing.
    if (!next || next === current.globalViewSettings?.[key]) return [];
    const id = JSON.stringify([kind, next]);
    return [{ id, kind, server: null, isNew: false, turnsOn: false, blocked: false }];
  });

/** What JSON keeps is what gets written, so compare that. */
const asWritten = (settings: SystemSettings): SystemSettings =>
  JSON.parse(JSON.stringify(settings));

/** Every change, to a kind this build offers or not. */
const allChanges = (current: SystemSettings, restored: SystemSettings): ConnectionChange[] => {
  const merged = asWritten(restored);
  const changes: ConnectionChange[] = GROUPS.flatMap((group) => {
    return groupChange(group, current, merged) ?? [];
  });
  // The OS account is the sign-in, so switching iCloud on is all there is to it.
  if (merged.icloud?.enabled && !current.icloud?.enabled) {
    changes.push({
      id: 'icloud',
      kind: 'icloud',
      server: null,
      isNew: false,
      turnsOn: true,
      blocked: false,
    });
  }
  for (const list of LISTS) {
    changes.push(...listChanges(list, current, merged).map(({ change }) => change));
  }
  changes.push(...styleChanges(current, merged));
  // The same entry twice is one question.
  return [...new Map(changes.map((change) => [change.id, change])).values()];
};

/** The connections a restore asks about. A kind that isn't offered is none. */
export const findConnectionChanges = (
  current: SystemSettings,
  restored: SystemSettings,
): ConnectionChange[] =>
  allChanges(current, restored).filter((change) => isKindOffered(change.kind));

const SHARED_SENDS = [
  'syncBooks',
  'syncProgress',
  'syncNotes',
  'syncFonts',
  'fullSync',
  'strategy',
];
const SERVICE_SENDS = ['syncProgress', 'syncNotes', 'syncStats', 'syncBookStates', 'strategy'];

/**
 * What a connection sends. A backup's choice comes only along with that
 * connection's ticked row; a kind without rows never takes one.
 */
const SENDS: [kind: ConnectionKind | null, slice: keyof SystemSettings, fields: string[]][] = [
  ['kosync', 'kosync', ['sendMetadata', 'strategy']],
  ['bookorbit', 'bookorbit', [...SERVICE_SENDS, 'syncLibrary', 'autoSync']],
  ['grimmory', 'grimmory', SERVICE_SENDS],
  ['readwise', 'readwise', ['includeCoverImage']],
  ['hardcover', 'hardcover', ['autoSync']],
  ['neodb', 'neodb', ['autoSync']],
  ['pagebound', 'pagebound', ['autoSync']],
  ['webdav', 'webdav', SHARED_SENDS],
  ['s3', 's3', SHARED_SENDS],
  ['icloud', 'icloud', SHARED_SENDS],
  [null, 'googleDrive', SHARED_SENDS],
  [null, 'onedrive', SHARED_SENDS],
  [null, 'dropbox', SHARED_SENDS],
];

/** The catalog options that download without being asked. */
const CATALOG_SENDS = ['autoDownload', 'showNew', 'redownloadUpdated'];

/**
 * The restore's result with the device's own values for every connection change
 * that is not in `approved`. Works from what would be written now, so anything
 * that wasn't asked about stays out.
 */
export function keepDeviceConnections(
  current: SystemSettings,
  restored: SystemSettings,
  approved: ReadonlySet<string>,
  leftOut: Set<LeftOut> = new Set(),
): SystemSettings {
  const result = structuredClone(restored);
  const out = result as unknown as Loose;
  const own = current as unknown as Loose;
  const changes = allChanges(current, restored);
  if (changes.some((change) => !isKindOffered(change.kind))) leftOut.add('connections');
  const accepted = changes.filter(
    (change) => isKindOffered(change.kind) && !change.blocked && approved.has(change.id),
  );
  const declined = changes.filter((change) => !accepted.includes(change));
  const kinds = new Set(declined.map((change) => change.kind));
  // What isn't offered is never restored, whether or not anything changed.
  for (const { kind } of [...GROUPS, ...LISTS]) if (!isKindOffered(kind)) kinds.add(kind);
  if (!isKindOffered('icloud')) kinds.add('icloud');

  for (const group of GROUPS) {
    if (!kinds.has(group.kind)) continue;
    if (group.slice !== 'aiSettings') {
      putBack(out, own, group.slice);
      continue;
    }
    // AI shares one settings object with much else: put back its connection.
    const ai = (out['aiSettings'] ??= {}) as Loose;
    const ownAi = (own['aiSettings'] ?? {}) as Loose;
    const paths = [...(group.address ? [group.address] : []), ...group.account];
    for (const path of paths) putBack(ai, ownAi, path.split('.')[1]!);
    // Whether and where AI is on goes with the provider the backup selects.
    if (restored.aiSettings?.provider === group.provider) {
      putBack(ai, ownAi, 'enabled');
      putBack(ai, ownAi, 'provider');
    }
  }
  if (kinds.has('icloud')) putBack(out, own, 'icloud');

  // A list with anything declined stays the device's, plus the backup's entries
  // that were approved or raised no question.
  const written = asWritten(restored);
  for (const list of LISTS) {
    if (!kinds.has(list.kind)) continue;
    const kept = [...((own[list.key] as Loose[] | undefined) ?? [])];
    const asked = new Map(
      listChanges(list, current, written).map(({ change, entry }) => [entry, change]),
    );
    for (const entry of entriesOf(dropUnknownDeleted(list, current, written[list.key]))) {
      const change = asked.get(entry);
      if (change && (change.blocked || !approved.has(change.id))) continue;
      const at = kept.findIndex((existing) => existing['id'] === entry['id']);
      if (at >= 0) kept[at] = entry;
      // Unasked and not on the device by id: only what runs on the device is new.
      else if (change || list.address(entry) === undefined) kept.push(entry);
    }
    out[list.key] = kept;
  }
  for (const list of LISTS) {
    if (out[list.key] !== undefined) {
      out[list.key] = dropUnknownDeleted(list, current, out[list.key]);
    }
  }
  for (const { kind, key } of STYLES) {
    if (!kinds.has(kind)) continue;
    const view = out['globalViewSettings'] as Loose;
    const ownView = (own['globalViewSettings'] ?? {}) as Loose;
    putBack(view, ownView, key);
    if (kind === 'bookStyle') putBack(view, ownView, 'userStylesheetsUpdatedAt');
  }

  for (const [kind, slice, fields] of SENDS) {
    const restoredSlice = out[slice];
    if (!isObject(restoredSlice) || accepted.some((change) => change.kind === kind)) continue;
    const mine = own[slice] as Loose | undefined;
    for (const field of fields) keepOwn(restoredSlice, mine, field, 'sending', leftOut);
  }
  const ticked = new Set(
    LISTS.filter((list) => list.kind === 'opds').flatMap((list) =>
      listChanges(list, current, written)
        .filter(({ change }) => accepted.some((c) => c.id === change.id))
        .map(({ entry }) => entry['id']),
    ),
  );
  for (const entry of entriesOf(out['opdsCatalogs'])) {
    if (ticked.has(entry['id'])) continue;
    const mine = entriesOf(own['opdsCatalogs']).find((other) => other['id'] === entry['id']);
    for (const field of CATALOG_SENDS) keepOwn(entry, mine, field, 'sending', leftOut);
  }

  keepSafeSettings(current, result, leftOut);
  return result;
}

/** Asks about the connections; resolves to the approved ids, or null to cancel. */
export type ConfirmConnections = (
  changes: ConnectionChange[],
) => Promise<ReadonlySet<string> | null>;

/**
 * Runs before a restore writes anything. Without someone to ask, nothing is
 * approved. A settings file that can't be read or merged asks nothing: the
 * restore reports it when it gets there.
 */
export async function askAboutConnections(
  entry: FileEntry | undefined,
  loadSettings: () => Promise<SystemSettings>,
  merge: (current: SystemSettings, backup: Partial<SystemSettings>) => SystemSettings,
  confirm?: ConfirmConnections,
  bookStyles?: () => Promise<{ count: number; app: boolean }>,
): Promise<ReadonlySet<string> | null> {
  const none = new Set<string>();
  if (!confirm) return none;
  const changes: ConnectionChange[] = [];
  if (entry) {
    try {
      const { Uint8ArrayWriter } = await import('@zip.js/zip.js');
      const data = await entry.getData!(new Uint8ArrayWriter());
      const backup: Partial<SystemSettings> = JSON.parse(new TextDecoder().decode(data));
      const current = await loadSettings();
      changes.push(...findConnectionChanges(current, merge(current, backup)));
    } catch (error) {
      console.warn('Could not read the connections in the backup:', error);
    }
  }
  const styles = await bookStyles?.();
  if (styles?.count) {
    changes.push({
      id: SAVED_STYLES,
      kind: SAVED_STYLES,
      server: null,
      isNew: false,
      turnsOn: false,
      blocked: false,
      count: styles.count,
      appStyle: styles.app,
    });
  }
  return changes.length ? confirm(changes) : none;
}
