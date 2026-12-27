/**
 * The update check. It fetches the signed release index, has the native side verify
 * it, and chooses the release to offer. The rules are at the top of releaseIndex.ts;
 * the native side is in src-tauri/src/novikku/.
 *
 * Every failure throws. "Nothing newer" is the answer to a verified index only, and
 * holds for that index: it is shown with the index's date.
 */
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { fetch } from '@tauri-apps/plugin-http';
import semver from 'semver';
import { getAppVersion } from '@/utils/version';
import {
  MAX_INDEX_BYTES,
  MAX_SIGNATURE_BYTES,
  parseReleaseIndex,
  type Release,
  type ReleaseIndex,
  selectNextRelease,
} from './releaseIndex';

(globalThis as { __nvkUpdaterCheck?: string }).__nvkUpdaterCheck = 'NVK_MODULE:updater';

/**
 * One file with the signature in its first line and the index below it, as
 * `scripts/nvk-release-index.mjs join` writes it. As two files, a cache could give
 * one from before a change and one from after it.
 */
export const INDEX_ADDRESS =
  'https://raw.githubusercontent.com/novikku/novikku/updates/index.signed';
const MAX_FILE_BYTES = MAX_SIGNATURE_BYTES + 1 + MAX_INDEX_BYTES;
export const CHECK_TIMEOUT_MS = 10_000;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const TRIED_KEY = 'nvkUpdateCheckTried';
const DONE_KEY = 'nvkUpdateCheckDone';
const NOTES_KEY = 'nvkNotesShownFor';
const WITHDRAWN_KEY = 'nvkWithdrawnShownFor';

export type UpdateCheck = {
  /** The serial of the index, normally the time it was written. See `serialDate`. */
  serial: number;
  /** The entry of the installed version, if the index lists it. */
  installed: Release | null;
  /** The installed version was withdrawn. */
  withdrawn: boolean;
} & (
  | {
      kind: 'offer';
      urgent: boolean;
      release: Release;
      /** False where the app can't replace itself: it tells, and names the page. */
      canInstall: boolean;
    }
  | { kind: 'nothing-newer' }
  /** Nothing is released for this kind of installation. */
  | { kind: 'no-releases' }
);

const within = async <T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('The release index: timed out'));
      controller.abort();
    }, ms);
  });
  try {
    // The plugin need not notice the signal in the middle of a body.
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const fetchFile = async (signal: AbortSignal): Promise<Uint8Array> => {
  const response = await fetch(INDEX_ADDRESS, {
    signal,
    cache: 'no-store',
    maxRedirections: 0,
    connectTimeout: CHECK_TIMEOUT_MS,
  });
  if (response.status !== 200) {
    throw new Error(`The release index: the server answered ${response.status}`);
  }
  const tooLarge = () => new Error('The release index: too large');
  if (Number(response.headers.get('content-length')) > MAX_FILE_BYTES) throw tooLarge();
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MAX_FILE_BYTES) {
      void reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
};

/** The arguments of both native commands. */
interface SignedIndex {
  index: number[];
  signature: string;
}

const split = (file: Uint8Array): SignedIndex => {
  const end = file.indexOf(0x0a);
  const signature = String.fromCharCode(
    ...file.subarray(0, Math.min(end, MAX_SIGNATURE_BYTES + 1)),
  );
  const index = file.subarray(end + 1);
  if (end < 1 || !/^[A-Za-z0-9+/]+=*$/.test(signature) || !index.length) {
    throw new Error('The release index: not a signed index');
  }
  return { index: Array.from(index), signature };
};

declare const VERIFIED: unique symbol;
/** Text of an index whose signature is ours. Only `verify` makes one. */
type VerifiedText = string & { [VERIFIED]: true };

const verify = async (signed: SignedIndex) =>
  (await invoke<string>('verify_release_index', { ...signed })) as VerifiedText;

const read = (text: VerifiedText): ReleaseIndex => parseReleaseIndex(text);

/** Has the native side refuse an index older than the last one, and remember this one. */
const accept = (signed: SignedIndex) =>
  invoke<{ platform: string | null; canInstall: boolean }>('accept_release_index', { ...signed });

let latest: { check: UpdateCheck; at: number } | null = null;

export const checkForUpdate = async (): Promise<UpdateCheck> => {
  const signed = split(await within(CHECK_TIMEOUT_MS, fetchFile));
  const index = read(await verify(signed));
  const { platform, canInstall } = await accept(signed);

  const version = getAppVersion();
  const installed = index.releases.find((release) => release.version === version) ?? null;
  const about = { serial: index.serial, installed, withdrawn: installed?.status === 'withdrawn' };
  let check: UpdateCheck;
  if (platform === null) {
    check = { kind: 'no-releases', ...about };
  } else {
    const next = selectNextRelease(version, index, platform);
    check =
      next.kind === 'up-to-date'
        ? { kind: 'nothing-newer', ...about }
        : {
            kind: 'offer',
            urgent: next.kind === 'urgent',
            release: next.release,
            canInstall,
            ...about,
          };
  }
  latest = { check, at: Date.now() };
  localStorage.setItem(DONE_KEY, String(latest.at));
  return check;
};

/** The check that has just opened the window, or a new one. */
export const recentCheck = (): Promise<UpdateCheck> =>
  latest && Math.abs(Date.now() - latest.at) < 60_000
    ? Promise.resolve(latest.check)
    : checkForUpdate();

/** What the last check in this window found, if it succeeded. */
export const lastCheck = () => latest?.check ?? null;

export const lastSuccessfulCheck = (): Date | null => {
  const at = Number(localStorage.getItem(DONE_KEY));
  return at > 0 ? new Date(at) : null;
};

/** Whether `key` holds a time less than `ms` ago. One in the future was a wrong clock. */
const isRecent = (key: string, ms: number) => {
  const age = Date.now() - Number(localStorage.getItem(key));
  return age >= 0 && age < ms;
};

/** Whether `version` is newer than all whose notes were shown, with an offer or without. */
const hasNewNotes = (version: string) => {
  const shownFor = localStorage.getItem(NOTES_KEY);
  return !semver.valid(shownFor) || semver.gt(version, shownFor!);
};

export const rememberNotesShown = (version: string) => {
  if (hasNewNotes(version)) localStorage.setItem(NOTES_KEY, version);
};

/** `window`: the update window, which does its own check. */
export type OpenUpdater = (what: 'update' | 'notes' | 'window') => void;

/**
 * Checks, and opens the window if there is something to tell. Returns whether it did.
 * By itself the app checks once a day and says nothing of a failure; when someone
 * asked, a failure throws.
 */
export const checkForNvkUpdates = async (
  isAutoCheck: boolean,
  open: OpenUpdater,
): Promise<boolean> => {
  // Only the main and the update window may call the native side.
  if (!['main', 'updater'].includes(getCurrentWindow().label)) {
    if (!isAutoCheck) open('window');
    return !isAutoCheck;
  }
  if (isAutoCheck && (isRecent(DONE_KEY, DAY) || isRecent(TRIED_KEY, HOUR))) return false;
  localStorage.setItem(TRIED_KEY, String(Date.now()));

  let check: UpdateCheck;
  try {
    check = await checkForUpdate();
  } catch (error) {
    console.warn('Update check failed', error);
    if (!isAutoCheck) throw error;
    return false;
  }
  const version = getAppVersion();
  const newlyWithdrawn = check.withdrawn && localStorage.getItem(WITHDRAWN_KEY) !== version;
  if (check.kind === 'offer' || (check.withdrawn && !isAutoCheck) || newlyWithdrawn) {
    if (check.withdrawn) localStorage.setItem(WITHDRAWN_KEY, version);
    open('update');
    return true;
  }
  // On a first start there is nothing to compare with, and nothing was updated.
  const isUpdated = localStorage.getItem(NOTES_KEY) !== null && hasNewNotes(version);
  rememberNotesShown(version);
  if (isAutoCheck && isUpdated && check.installed?.notes.length) {
    open('notes');
    return true;
  }
  return false;
};
