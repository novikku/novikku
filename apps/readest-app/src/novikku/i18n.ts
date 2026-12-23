/**
 * Novikku's own UI strings. They live in `public/locales/<lang>/novikku.json`,
 * never in `translation.json`, because upstream's extraction removes the keys
 * it doesn't know. As upstream does, the English text is the key and is shown
 * when a language has no entry.
 *
 * In a component, name the function `_nvk` so the extraction finds its calls:
 *
 *   const _nvk = useNvkTranslation();
 *   // then call it, plus values for {{placeholders}}
 *
 * In a module without React, mark the string with the stub and translate the
 * value later in a component:
 *
 *   // the module
 *   import { stubNvkTranslation as _nvk } from '@/novikku/i18nStub';
 *   export const LABEL = _nvk(englishText); // written as a string literal
 *
 *   // the component
 *   const _nvk = useNvkTranslation();
 *   _nvk(LABEL);
 *
 * The first argument of `_nvk` is either a plain string literal (no `${}`), or
 * an expression with no string or template literal anywhere in it, such as
 * `LABEL`, `item.label` or `getLabel()`, whose text was marked with the stub.
 * `src/__tests__/novikku/i18n-keys.test.ts` fails on anything else (a
 * conditional between literals, concatenation, a comment before the literal), on
 * generic and optional calls, and on any other name for either function:
 * extraction would miss the string, or put it in upstream's `translation.json`.
 * The test can't tell whether a value was marked.
 *
 * After adding or removing a string, run `pnpm i18n:extract:nvk` and translate
 * every `__STRING_NOT_TRANSLATED__`. The extraction skips `en/novikku.json`:
 * add English plural forms (`_one`, `_other`) there by hand.
 */
import i18n from 'i18next';
import { useTranslation } from '@/hooks/useTranslation';

const NAMESPACE = 'novikku';

// Added here, not in `src/i18n/i18n.ts`, to leave upstream's file alone. It has
// to wait for `init`, which would replace the namespace list. A language change
// made while the first load runs queues only the namespaces known by then, so
// ask again after every change; a file already loaded isn't fetched twice.
const loadStrings = () => void i18n.loadNamespaces(NAMESPACE);
i18n.on('languageChanged', loadStrings);
if (i18n.isInitialized) loadStrings();
else i18n.on('initialized', loadStrings);

export const useNvkTranslation = () => useTranslation(NAMESPACE);
