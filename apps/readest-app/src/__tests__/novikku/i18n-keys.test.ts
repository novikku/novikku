import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import translatableLngs from '../../../i18n-langs.json';

// Run after every upstream merge. It fails when a `_nvk('...')` literal in src/
// has no entry in a language: run `pnpm i18n:extract:nvk` and translate.

const SRC = join(process.cwd(), 'src');
const LITERAL = /(?<![\w$])_nvk\(\s*(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g;

const sourceFiles = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
  (file) =>
    /\.(js|jsx|ts|tsx)$/.test(file) &&
    !/\.test\.(js|jsx|ts|tsx)$/.test(file) &&
    statSync(join(SRC, file)).isFile(),
);

const keys = new Set(
  sourceFiles.flatMap((file) =>
    [...readFileSync(join(SRC, file), 'utf8').matchAll(LITERAL)].map((match) =>
      match[2]!.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c)),
    ),
  ),
);

const load = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(join(process.cwd(), 'public/locales', lang, 'novikku.json'), 'utf8'));

describe('novikku.json', () => {
  it('exists for English, which every language falls back to', () => {
    expect(() => load('en')).not.toThrow();
  });

  it('is used by at least one string in src/', () => {
    expect(keys.size).toBeGreaterThan(0);
  });

  it.each(translatableLngs)('%s has every _nvk string translated', (lang) => {
    const strings = load(lang);
    // A counted string is stored as `<key>_one`, `<key>_other` and so on.
    const missing = [...keys].filter((key) => !(key in strings) && !(`${key}_other` in strings));
    expect(missing, `${lang}/novikku.json is missing: ${JSON.stringify(missing)}`).toEqual([]);

    const untranslated = Object.keys(strings).filter(
      (key) => strings[key] === '__STRING_NOT_TRANSLATED__',
    );
    expect(
      untranslated,
      `${lang}/novikku.json untranslated: ${JSON.stringify(untranslated)}`,
    ).toEqual([]);
  });
});
