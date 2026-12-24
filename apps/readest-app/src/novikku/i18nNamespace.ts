import i18n from 'i18next';

/** Where Novikku's own strings are: `public/locales/<lang>/novikku.json`. */
export const NAMESPACE = 'novikku';

// Added here, not in `src/i18n/i18n.ts`, to leave upstream's file alone. It has
// to wait for `init`, which would replace the namespace list. A language change
// made while the first load runs queues only the namespaces known by then, so
// ask again after every change; a file already loaded isn't fetched twice.
const loadStrings = () => void i18n.loadNamespaces(NAMESPACE);
i18n.on('languageChanged', loadStrings);
if (i18n.isInitialized) loadStrings();
else i18n.on('initialized', loadStrings);

/**
 * Translates a string marked with the stub, for a message made outside React
 * that something of upstream's shows as it is. Read it when it is needed, not
 * when a module loads. It is the English text until the file has arrived.
 */
export const translateNvk = (key: string): string =>
  i18n.t(key, { ns: NAMESPACE, defaultValue: key, lngs: i18n.languages }) || key;
