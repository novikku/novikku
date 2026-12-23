/**
 * Novikku's own UI strings. They live in `public/locales/<lang>/novikku.json`,
 * never in `translation.json`, because upstream's extraction removes the keys
 * it doesn't know. As upstream does, the English text is the key and is shown
 * when a language has no entry.
 *
 * In a component, name the function `_nvk` so the extraction finds its calls:
 *
 *   const _nvk = useNvkTranslation();
 *   // then call it with a string literal, plus values for {{placeholders}}
 *
 * In a module without React, mark the string with the stub and translate the
 * value later in a component:
 *
 *   import { stubNvkTranslation as _nvk } from '@/novikku/i18n';
 *
 * After adding or removing a string, run `pnpm i18n:extract:nvk` and translate
 * every `__STRING_NOT_TRANSLATED__`. The extraction skips `en/novikku.json`:
 * add English plural forms (`_one`, `_other`) there by hand.
 */
import i18n from 'i18next';
import { useTranslation } from '@/hooks/useTranslation';

const NAMESPACE = 'novikku';

// Added here, not in `src/i18n/i18n.ts`, to leave upstream's file alone. Once
// added, i18next loads it on every language change too. It has to wait for
// `init`, which would replace the namespace list.
const loadStrings = () => void i18n.loadNamespaces(NAMESPACE);
if (i18n.isInitialized) loadStrings();
else i18n.on('initialized', loadStrings);

export const useNvkTranslation = () => useTranslation(NAMESPACE);

export const stubNvkTranslation = (key: string) => key;
