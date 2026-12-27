/**
 * Settings a restored backup never changes, whatever was approved (P0-13).
 * There is nothing to ask: an honest backup loses nothing by it.
 */
import { isPlainFont, keepPlainCss } from './restoreCss';
import type { AIProviderName } from '@/services/ai/types';
import type { SystemSettings } from '@/types/settings';
import { isPlainSegment } from './restoreLibrary';
import {
  capDates,
  isObject,
  keepOwn,
  keepPlainRules,
  type LeftOut,
  type Loose,
} from './restoreValues';

/** Lists of files the app opens, and the settings that say where each one is. */
const FILE_LISTS = [
  { key: 'customFonts', needed: 'path' },
  { key: 'customTextures', needed: 'path' },
  { key: 'customDictionaries', needed: 'bundleDir' },
] as const;

/** Set while the app runs, never saved; each would be used as an address. */
const RUNTIME_FIELDS = ['blobUrl', 'url', 'loaded', 'error'];

/** A sync compares them. An entry marked deleted never gets here (`withoutDeletions`). */
const FILE_DATES = ['addedAt', 'downloadedAt'];

/** A plain name, also once its percent escapes are read, as iOS reads them. */
const isPlainFileName = (name: unknown) => {
  if (!isPlainSegment(name)) return false;
  try {
    return isPlainSegment(decodeURIComponent(name));
  } catch {
    return true;
  }
};

/**
 * The app deletes an entry's whole folder with it, and opens the files it names
 * inside that folder. A file without a folder must not read as a web address.
 */
const staysInItsFolder = (entry: Loose, needed: string) => {
  const { bundleDir, files } = entry;
  const path = entry['path'];
  if (entry[needed] === undefined) return false;
  // A file without a folder begins the path that is opened.
  const readsAsAddress = (first: unknown) => /^\s*https?:/i.test(String(first));
  // A colon in a folder names a drive or a scheme.
  if (bundleDir !== undefined && (!isPlainFileName(bundleDir) || String(bundleDir).includes(':'))) {
    return false;
  }
  if (path !== undefined) {
    if (typeof path !== 'string') return false;
    if (bundleDir !== undefined) {
      if (!path.startsWith(`${bundleDir}/`)) return false;
      if (!isPlainFileName(path.slice(String(bundleDir).length + 1))) return false;
    } else if (!isPlainFileName(path) || readsAsAddress(path)) {
      return false;
    }
  }
  return (
    files === undefined || (isObject(files) && Object.values(files).flat().every(isPlainFileName))
  );
};

const safeFiles = (
  own: unknown,
  restored: unknown,
  needed: string,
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
      staysInItsFolder(entry, needed) &&
      (entry['bundleDir'] === undefined ||
        !folders.has(entry['bundleDir']) ||
        folders.get(entry['bundleDir']) === entry['id']);
    if (!safe) return device.filter((mine) => mine['id'] === entry['id']);
    const copy = { ...entry };
    for (const field of RUNTIME_FIELDS) delete copy[field];
    capDates(copy, FILE_DATES);
    return [copy];
  });
};

/** Settings a restore always takes from the device, never from a backup. */
const DEVICE_ONLY: [path: string, kind: LeftOut][] = [
  // Saved only per book by the settings screen, so never a backup's globally.
  ['globalViewSettings.allowScript', 'scripts'],
  // Note templates are evaluated as code, so neither they nor their switches.
  ['globalViewSettings.noteExportConfig.useCustomTemplate', 'templates'],
  ['globalViewSettings.noteExportConfig.customTemplate', 'templates'],
  ['notion.useCustomTemplate', 'templates'],
  ['notion.customTemplate', 'templates'],
  // What sends text, activity or secrets out, or changes where updates come from.
  ['globalViewSettings.translationEnabled', 'translation'],
  ['discordRichPresenceEnabled', 'discord'],
  ['globalViewSettings.translationProvider', 'sending'],
  ['globalViewSettings.annotationQuickAction', 'sending'],
  ['globalReadSettings.translationProvider', 'sending'],
  ['globalViewSettings.noteExportConfig.includeCoverImage', 'sending'],
  ['dictionarySettings.xrayAutoUpdate', 'sending'],
  ['dictionarySettings.xrayFallback', 'sending'],
  ['syncCategories.credentials', 'sending'],
  ['telemetryEnabled', 'sending'],
  ['updateChannel', 'sending'],
  ['autoCheckUpdates', 'sending'],
  // The app lock.
  ['pinCodeEnabled', 'appLock'],
  ['pinCodeHash', 'appLock'],
  ['pinCodeSalt', 'appLock'],
  ['biometricUnlockEnabled', 'appLock'],
];

/** The compiler asks for each provider Readest adds. */
const AI_PROVIDERS: Record<AIProviderName, true> = {
  ollama: true,
  'ai-gateway': true,
  openrouter: true,
};

/** `keepOwn` for a dot path. */
const keepDeviceValue = (
  own: Loose,
  out: Loose,
  path: string,
  kind: LeftOut,
  leftOut: Set<LeftOut>,
) => {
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
  keepOwn(to, isObject(from) ? from : undefined, last, kind, leftOut);
};

/** Web searches open in the browser, so only web addresses. */
const keepWebSearches = (dictionary: unknown) => {
  if (!isObject(dictionary) || !Array.isArray(dictionary['webSearches'])) return;
  dictionary['webSearches'] = dictionary['webSearches'].filter(
    (entry) => isObject(entry) && /^https?:\/\//i.test(String(entry['urlTemplate']).trim()),
  );
};

/** Changes `restored`, the settings about to be written. */
export function keepSafeSettings(
  current: SystemSettings,
  restored: SystemSettings,
  leftOut: Set<LeftOut>,
): void {
  const out = restored as unknown as Loose;
  const own = current as unknown as Loose;

  for (const [path, kind] of DEVICE_ONLY) keepDeviceValue(own, out, path, kind, leftOut);
  // A sync compares it for every book without one of its own. The app dates only
  // a book's own stylesheets, so nothing is lost and nothing is named.
  keepDeviceValue(own, out, 'globalViewSettings.userStylesheetsUpdatedAt', 'bookStyles', new Set());

  // Only a provider the app knows.
  const ai = out['aiSettings'];
  if (isObject(ai) && !Object.hasOwn(AI_PROVIDERS, String(ai['provider']))) {
    keepDeviceValue(own, out, 'aiSettings.provider', 'sending', leftOut);
  }

  const view = out['globalViewSettings'];
  if (isObject(view) && view['proofreadRules'] !== undefined) {
    const mine = isObject(own['globalViewSettings']) ? own['globalViewSettings'] : {};
    view['proofreadRules'] = keepPlainRules(
      view['proofreadRules'],
      mine['proofreadRules'],
      leftOut,
    );
  }
  keepWebSearches(out['dictionarySettings']);

  for (const { key, needed } of FILE_LISTS) {
    const isValid = key === 'customFonts' ? isPlainFont : () => true;
    if (out[key] !== undefined) out[key] = safeFiles(own[key], out[key], needed, isValid);
  }
  keepPlainCss(current, restored);
}
