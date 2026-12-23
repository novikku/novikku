// No imports, so that a worker, an API route or any module without React can
// mark its strings without starting i18next.
//
// Import it as `stubNvkTranslation as _nvk` and pass it a plain string literal:
// that is what puts the key in `novikku.json`. A component then translates the
// value with `_nvk(value)` from `useNvkTranslation()`. See `./i18n.ts`.
export const stubNvkTranslation = (key: string) => key;
