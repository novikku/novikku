import { create } from 'zustand';
import { INSECURE_LINK, PRIVATE_LINK } from './clipErrors';
import { translateNvk } from './i18nNamespace';
import { parseUrl } from './parseUrl';
import { isPrivateAddress } from './privateAddress';

/**
 * Why a page that a link from outside the app names is not loaded, to say so before
 * asking. A name that resolves to a private address, or a redirect to one or to http,
 * is refused where the page is loaded.
 */
export const outsideLinkRefusal = (url: string): Error | null => {
  if (isPrivateAddress(url)) return new Error(translateNvk(PRIVATE_LINK));
  if (!/^https:/i.test(url)) return new Error(translateNvk(INSECURE_LINK));
  return null;
};

interface OutsideClip {
  id: number;
  url: string;
  host: string;
  answer: (save: boolean) => void;
}

// More than this waiting is a flood of links, not a user sharing pages.
const MAX_WAITING = 10;
let lastId = 0;

/**
 * The questions about links that came from outside the app, answered one at a time
 * by `OutsideClipQuestion`. They wait here, not in the component, because the first
 * link of a cold start can arrive before the page that shows them is ready.
 */
export const useOutsideClips = create<{ waiting: OutsideClip[] }>(() => ({ waiting: [] }));

const sameLink = (url: string) => parseUrl(url)?.href ?? url;

/** Asks whether to load a page that a link from outside the app names. */
const confirmOutsideClip = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    const { waiting } = useOutsideClips.getState();
    if (waiting.length >= MAX_WAITING || waiting.some((other) => other.url === url)) {
      resolve(false);
      return;
    }
    const question: OutsideClip = {
      id: ++lastId,
      url,
      host: new URL(url).host,
      answer: (save) => {
        useOutsideClips.setState((state) => ({
          waiting: state.waiting.filter((other) => other !== question),
        }));
        resolve(save);
      },
    };
    useOutsideClips.setState({ waiting: [...waiting, question] });
  });

// The iOS share extension queues a page the user saved in it, and opens a
// `novikku://clip` link to it as well, which can arrive on either side of the queue.
const LINK_FOLLOWS_MS = 30_000;
const saved = new Map<string, number>();
let lastSave: Promise<unknown> = Promise.resolve();

/**
 * Clips a page of the share extension's queue. Only our extension can write there, and
 * the user pressed Save in it, so there is no question, and one that waits about the
 * same page is withdrawn. One page after another: iOS shows one clip at a time.
 */
export const clipSavedPage = (url: string, clip: () => Promise<void>): void => {
  const link = sameLink(url);
  saved.set(link, Date.now());
  for (const question of useOutsideClips.getState().waiting) {
    if (question.url === link) question.answer(false);
  }
  lastSave = lastSave.then(clip, clip);
};

/** Whether to load the page of a link from another app, a web page or an intent. */
export const mayClipLink = async (url: string): Promise<boolean> => {
  const link = sameLink(url);
  if (Date.now() - (saved.get(link) ?? 0) < LINK_FOLLOWS_MS) return false;
  return confirmOutsideClip(link);
};
