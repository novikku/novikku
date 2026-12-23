// Extracts Novikku's `_nvk()` strings into `public/locales/<lang>/novikku.json`.
// Same input and languages as upstream's config, which never sees these calls.
const base = require('./i18next-scanner.config.cjs');

module.exports = {
  ...base,
  options: {
    ...base.options,
    func: { ...base.options.func, list: ['_nvk'] },
    ns: ['novikku'],
    defaultNs: 'novikku',
  },
};
