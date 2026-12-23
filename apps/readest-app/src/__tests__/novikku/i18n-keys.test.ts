import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import translatableLngs from '../../../i18n-langs.json';

// Run after every upstream merge. It fails when a `_nvk('...')` literal in src/
// has no good entry in a language (run `pnpm i18n:extract:nvk` and translate),
// and on code that the extraction would miss.

const SRC = join(process.cwd(), 'src');
// The two modules that define the functions.
const DEFINITIONS = ['novikku/i18n.ts', 'novikku/i18nStub.ts'];
// A call of `_nvk`, including the optional and generic forms.
const CALL = /(?<![\w$])_nvk\s*(?:\?\.\s*)?(?:<[^()]*>\s*)?\(/g;
// A plain string literal that is the whole first argument.
const LITERAL =
  /^\s*(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\[\s\S]|(?!\$\{)[^`\\])*)`)\s*[,)]/;

// Comments and string literals are matched whole, so that a bracket or a comma
// inside one doesn't end an argument.
const TOKEN =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`|[()[\]{},]/g;

/** The source of a call's first argument, from the text after its `(`. */
const firstArgument = (after: string) => {
  let depth = 0;
  for (const { 0: token, index } of after.matchAll(TOKEN)) {
    if (depth === 0 && /^[)\]},]$/.test(token)) return after.slice(0, index);
    if (/^[([{]$/.test(token)) depth++;
    else if (/^[)\]}]$/.test(token)) depth--;
  }
  return after;
};

/** Reads one source file: the `_nvk` keys it declares, and what is wrong in it. */
const scan = (source: string) => {
  const keys: string[] = [];
  const problems: { line: number; message: string }[] = [];
  const lines = source.split('\n');
  // Matches outside comment lines, with the text around them.
  const matches = (pattern: RegExp) =>
    [...source.matchAll(pattern)].flatMap((match) => {
      const before = source.slice(0, match.index);
      const line = before.split('\n').length;
      if (/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(lines[line - 1]!)) return [];
      return [{ line, before, after: source.slice(match.index + match[0].length) }];
    });
  const report = (line: number, message: string) => problems.push({ line, message });

  for (const { line, before, after } of matches(/(?<![\w$])useNvkTranslation(?![\w$])/g)) {
    const assigned = /(?<![\w$])const\s+_nvk\s*=\s*$/.test(before) && /^\(\)/.test(after);
    const imported = /(?:\{|,)\s*$/.test(before) && /^\s*(?:\}|,)/.test(after);
    if (!assigned && !imported) {
      report(line, 'write `const _nvk = useNvkTranslation()`, with no other name');
    }
  }
  for (const { line, after } of matches(/(?<![\w$])stubNvkTranslation(?![\w$])/g)) {
    if (!/^\s+as\s+_nvk(?![\w$])/.test(after)) {
      report(line, 'import the stub as `stubNvkTranslation as _nvk` and call `_nvk`');
    }
  }
  for (const { line, before, after } of matches(CALL)) {
    const literal = LITERAL.exec(after);
    const called = source.slice(before.length, source.length - after.length);
    // A value with no literal in it was marked where its text is written.
    const argument = firstArgument(after).trim();
    const marked = argument !== '' && !/['"`]/.test(argument);
    if (!/^_nvk\s*\($/.test(called) || !(literal || marked)) {
      report(
        line,
        'call `_nvk` with a plain string literal, or with a value that holds none, as the first argument',
      );
      continue;
    }
    if (!literal) continue;
    const text = literal[1] ?? literal[2] ?? literal[3]!;
    keys.push(text.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c)));
  }
  return { keys, problems };
};

const scans = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter(
    (file) =>
      /\.(js|jsx|ts|tsx)$/.test(file) &&
      !/\.test\.(js|jsx|ts|tsx)$/.test(file) &&
      !DEFINITIONS.includes(file) &&
      statSync(join(SRC, file)).isFile(),
  )
  .map((file) => ({ file, ...scan(readFileSync(join(SRC, file), 'utf8')) }));

const keys = new Set(scans.flatMap((scanned) => scanned.keys));

const placeholders = (text: string) => text.match(/\{\{[^}]*\}\}/g) ?? [];

/**
 * The keys whose value is empty, untranslated or drops a placeholder. The
 * `_zero`, `_one` and `_two` plural forms may word the number instead of
 * showing `{{count}}`.
 */
const badEntries = (strings: Record<string, string>) =>
  Object.entries(strings)
    .filter(([key, value]) => {
      const countOptional = /_(zero|one|two)$/.test(key);
      return (
        !value.trim() ||
        value === '__STRING_NOT_TRANSLATED__' ||
        placeholders(key).some(
          (placeholder) =>
            !(countOptional && placeholder === '{{count}}') && !value.includes(placeholder),
        )
      );
    })
    .map(([key]) => key);

const load = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(join(process.cwd(), 'public/locales', lang, 'novikku.json'), 'utf8'));

describe('_nvk in source code', () => {
  it.each([
    "const _nvk = useNvkTranslation();\n_nvk('Text');",
    "import {\n  useNvkTranslation,\n} from '@/novikku/i18n';",
    "import { stubNvkTranslation as _nvk } from '@/novikku/i18nStub';\n_nvk('Text');",
    '_nvk(\n  "It\'s {{name}}",\n  { name },\n);',
    '_nvk(`Text`);',
    '// _nvk(text) and useNvkTranslation() in a comment',
    '_nvk(LABEL);',
    '_nvk(LABEL, { version });',
    "_nvk(LABEL, { unit: 'page' });",
    '_nvk(item.label);',
    '_nvk(getLabel());',
    '_nvk(getLabel(a, b), { n });',
    '_nvk(labels[index]);',
  ])('accepts %j', (source) => {
    expect(scan(source).problems).toEqual([]);
  });

  it.each([
    'const _ = useNvkTranslation();',
    'const t = useNvkTranslation();',
    "useNvkTranslation()('Text');",
    "import { useNvkTranslation as useT } from '@/novikku/i18n';",
    "import { stubNvkTranslation as _ } from '@/novikku/i18nStub';",
    "import { stubNvkTranslation } from '@/novikku/i18nStub';",
    "stubNvkTranslation('a');",
    "_nvk(done ? DONE : 'Open');",
    "_nvk(getLabel(a, 'b'));",
    "_nvk(label || 'Open');",
    "_nvk(/* a, b */ 'Text');",
    "_nvk(\n  // first, second\n  'Text',\n);",
    '_nvk<string>(LABEL);',
    '_nvk?.(LABEL);',
    '_nvk();',
    "_nvk(done ? 'Done' : 'Open');",
    "_nvk(/* title */ 'Text');",
    "_nvk(\n  // title\n  'Text',\n);",
    "_nvk<string>('Text');",
    "_nvk?.('Text');",
    "_nvk('Te' + 'xt');",
    '_nvk(`Hello \x24{name}`);',
  ])('rejects %j', (source) => {
    expect(scan(source).problems).not.toEqual([]);
  });

  it('has no call that the extraction would miss', () => {
    const problems = scans.flatMap(({ file, problems }) =>
      problems.map(({ line, message }) => `src/${file}:${line}: ${message}`),
    );
    expect(problems, problems.join('\n')).toEqual([]);
  });
});

describe('novikku.json', () => {
  it.each([
    ['{{count}} chapters_zero', 'Keine Kapitel'],
    ['{{count}} chapters_one', '1 Kapitel'],
    ['{{count}} chapters_two', 'Zwei Kapitel'],
    ['{{count}} chapters in {{book}}_one', '1 Kapitel in {{book}}'],
  ])('accepts %j as %j', (key, value) => {
    expect(badEntries({ [key]: value })).toEqual([]);
  });

  it.each([
    ['{{count}} chapters in {{book}}_one', '1 Kapitel'],
    ['{{count}} chapters_few', 'Kapitel'],
    ['{{count}} chapters_many', 'Kapitel'],
    ['{{count}} chapters_other', 'Kapitel'],
    ['{{count}} chapters', 'Kapitel'],
  ])('rejects %j as %j', (key, value) => {
    expect(badEntries({ [key]: value })).toEqual([key]);
  });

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

    const bad = badEntries(strings);
    expect(
      bad,
      `${lang}/novikku.json is empty, untranslated or drops a placeholder: ${JSON.stringify(bad)}`,
    ).toEqual([]);
  });
});
