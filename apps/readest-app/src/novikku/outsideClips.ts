import { create } from 'zustand';
import { assertNovelUrlAllowed } from '@/services/novel/renderNovelPage';
import { translateNvk } from './i18nNamespace';
import { stubNvkTranslation as _nvk } from './i18nStub';

/** What the native clipper answers for a private address (`novikku/public_address.rs`). */
const NATIVE_REFUSAL = 'Cannot import from a private network URL';
const REFUSED = _nvk('Novikku does not open addresses on a private network');

/** The clipper's error, translated when it is the refusal of a private address. */
export const clipError = (err: unknown): unknown => {
  const message = err instanceof Error ? err.message : err;
  return message === NATIVE_REFUSAL ? new Error(translateNvk(REFUSED)) : err;
};

/**
 * Whether the address itself names a private place, to say so before asking. A name
 * that resolves to one, or a redirect to one, is refused where the page is loaded.
 */
export const isPrivateLink = (url: string): boolean => {
  try {
    assertNovelUrlAllowed(url);
    return false;
  } catch {
    return true;
  }
};

export const privateLinkError = () => new Error(translateNvk(REFUSED));

interface OutsideClip {
  id: number;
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

/** Asks whether to load a page that a link from outside the app names. */
export const confirmOutsideClip = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    if (useOutsideClips.getState().waiting.length >= MAX_WAITING) {
      resolve(false);
      return;
    }
    const question: OutsideClip = {
      id: ++lastId,
      host: new URL(url).host,
      answer: (save) => {
        useOutsideClips.setState(({ waiting }) => ({
          waiting: waiting.filter((other) => other !== question),
        }));
        resolve(save);
      },
    };
    useOutsideClips.setState(({ waiting }) => ({ waiting: [...waiting, question] }));
  });
