/**
 * Settings a restored backup never changes, whatever was approved (P0-13).
 * There is nothing to ask: an honest backup loses nothing by it.
 */
import { isPlainFont, keepPlainCss } from './restoreCss';
import type { SystemSettings } from '@/types/settings';

type Loose = Record<string, unknown>;

const isObject = (value: unknown): value is Loose =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/**
 * A path inside the app's own folder. Anything that reads as a URL is fetched
 * when the file is opened, and `..` or a leading slash leaves the folder.
 */
const isPlainRelative = (path: unknown) =>
  typeof path === 'string' &&
  // No control characters, which the URL parser drops, or backslashes.
  !/[\u0000-\u001f\\]/.test(path) &&
  [path, decoded(path)].every(
    (form) =>
      !!form.trim() &&
      !/^\s|^\/|^[a-z][a-z0-9+.-]*:/i.test(form) &&
      !form.split('/').includes('..'),
  );

/** Lists of files the app opens, and the settings that say where each one is. */
const FILE_LISTS = [
  { key: 'customFonts', paths: ['path'] },
  { key: 'customTextures', paths: ['path'] },
  { key: 'customDictionaries', paths: ['bundleDir'] },
] as const;

/** Set while the app runs, never saved; each would be used as an address. */
const RUNTIME_FIELDS = ['blobUrl', 'url', 'loaded', 'error'];

/** One folder or file name, never `.`, `..` or a path. */
const isPlainFileName = (name: unknown) =>
  typeof name === 'string' && isPlainRelative(name) && !name.includes('/') && !/[. ]$/.test(name);

/**
 * The app deletes an entry's whole folder with it, and opens the files it names
 * inside that folder.
 */
const staysInItsFolder = (entry: Loose) => {
  const { bundleDir, path, files } = entry;
  if (bundleDir !== undefined && !isPlainFileName(bundleDir)) return false;
  if (typeof path === 'string') {
    const name = bundleDir === undefined ? path : path.slice(String(bundleDir).length + 1);
    if (bundleDir !== undefined && !path.startsWith(`${bundleDir}/`)) return false;
    if (!isPlainFileName(name)) return false;
  }
  return (
    files === undefined || (isObject(files) && Object.values(files).flat().every(isPlainFileName))
  );
};

const safeFiles = (
  own: unknown,
  restored: unknown,
  paths: readonly string[],
  isValid: (entry: Loose) => boolean,
) => {
  const device = Array.isArray(own) ? own.filter(isObject) : [];
  if (!Array.isArray(restored)) return device;
  const unchanged = new Set(device.map((entry) => JSON.stringify(entry)));
  /** Whose folder each of the device's is. */
  const folders = new Map(device.map((entry) => [entry['bundleDir'], entry['id']]));
  return restored.flatMap((entry) => {
    if (!isObject(entry)) return [];
    if (unchanged.has(JSON.stringify(entry))) return [entry];
    const safe =
      isValid(entry) &&
      staysInItsFolder(entry) &&
      (entry['bundleDir'] === undefined ||
        !folders.has(entry['bundleDir']) ||
        folders.get(entry['bundleDir']) === entry['id']) &&
      paths.every((key) => isPlainRelative(entry[key])) &&
      (entry['bundleDir'] === undefined || isPlainRelative(entry['bundleDir']));
    if (!safe) return device.filter((mine) => mine['id'] === entry['id']);
    const copy = { ...entry };
    for (const field of RUNTIME_FIELDS) delete copy[field];
    return [copy];
  });
};

/** Settings a restore always takes from the device, never from a backup. */
export const DEVICE_ONLY = [
  // Runs a book's scripts inside the app. The settings screen only saves it per
  // book, so the device's global value is never a backup's.
  'globalViewSettings.allowScript',
  // Note templates are evaluated as code, so neither they nor their switches
  // are restored.
  'globalViewSettings.noteExportConfig.useCustomTemplate',
  'globalViewSettings.noteExportConfig.customTemplate',
  'notion.useCustomTemplate',
  'notion.customTemplate',
  // Sends the text of an opened book, or what is being read, to a service.
  'globalViewSettings.translationEnabled',
  'discordRichPresenceEnabled',
  // A lock the restoring user doesn't know the PIN of would shut them out.
  'pinCodeEnabled',
  'pinCodeHash',
  'pinCodeSalt',
  'biometricUnlockEnabled',
];

const AI_PROVIDERS: unknown[] = ['ollama', 'ai-gateway', 'openrouter'];

/** Puts the device's value at `path` into `out`, or removes what `out` has there. */
export const keepDeviceValue = (own: Loose, out: Loose, path: string) => {
  const keys = path.split('.');
  const last = keys.pop()!;
  let from: unknown = own;
  let to: Loose = out;
  for (const key of keys) {
    from = isObject(from) ? from[key] : undefined;
    if (!isObject(to[key])) {
      if (!isObject(from) || from[last] === undefined) return;
      to[key] = {};
    }
    to = to[key] as Loose;
  }
  const value = isObject(from) ? from[last] : undefined;
  if (value === undefined) delete to[last];
  else to[last] = structuredClone(value);
};

/** Changes `restored`, the settings about to be written. */
export function keepSafeSettings(current: SystemSettings, restored: SystemSettings): void {
  const out = restored as unknown as Loose;
  const own = current as unknown as Loose;

  for (const path of DEVICE_ONLY) keepDeviceValue(own, out, path);

  // An unknown provider throws when the assistant opens.
  const ai = out['aiSettings'];
  if (isObject(ai) && !AI_PROVIDERS.includes(ai['provider'])) {
    keepDeviceValue(own, out, 'aiSettings.provider');
  }

  for (const { key, paths } of FILE_LISTS) {
    const isValid = key === 'customFonts' ? isPlainFont : () => true;
    if (out[key] !== undefined) out[key] = safeFiles(own[key], out[key], paths, isValid);
  }
  keepPlainCss(current, restored);
}
