// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// `pnpm nvk:markers` against a small repository: `readest` is what upstream
// has, and each case is what Novikku makes of one of its files.

const SCRIPT = join(import.meta.dirname, '../../../scripts/nvk-markers.mjs');
const LIST = 'docs/novikku/upstream-services.md';
const readest: Record<string, string> = {
  'a.ts': [
    "import { a } from './a';",
    '',
    "const app = 'Readest';",
    "const id = 'com.bilingify.readest';",
    'const size = 1;',
    'run(app, id, size);',
    '',
  ].join('\n'),
  'a.tsx': 'const A = () => (\n  <p>\n    {on && (\n      <b>one</b>\n    )}\n  </p>\n);\n',
  'a.yml': 'on:\n  schedule: daily\n  push: main\n',
  'a.json': '{ "size": 1 }\n',
  'a.txt': 'Readest reads. Ask readest.com\n',
  [LIST]: '## 6. Edits\n\n| File | Edit |\n|---|---|\n| `/listed/*.json` | size |\n\n## 7. More\n',
  'listed/a.json': '{ "size": 1 }\n',
};

let repo = '';
let base = '';
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};
/** What the script prints about Readest's files with these changes, and its exit code. */
const check = (changes: Record<string, string | null>) => {
  git('checkout', '--quiet', '--force', base);
  for (const [file, text] of Object.entries(changes)) {
    if (text === null) rmSync(join(repo, file));
    else write(file, text);
  }
  const { status, stderr } = spawnSync('node', [SCRIPT, '--repo', repo, '--base', base], {
    encoding: 'utf8',
  });
  return { status, problems: stderr.split('\n').filter((line) => line && !/^nvk:/.test(line)) };
};
const edit = (file: string, from: string, to: string) => {
  const text = readest[file]!;
  expect(text).toContain(from);
  return { [file]: text.replace(from, to) };
};

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'nvk-markers-test-'));
  git('init', '--quiet');
  for (const [file, text] of Object.entries(readest)) write(file, text);
  git('add', '--all');
  git(
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t.invalid',
    'commit',
    '--quiet',
    '--message=readest',
  );
  base = git('rev-parse', 'HEAD');
});
afterAll(() => rmSync(repo, { recursive: true, force: true }));

const MARKED = '// NVK -->\n// const size = 1;\nconst size = 2;\n// NVK <--';

describe('nvk:markers accepts', () => {
  it.each<[string, () => Record<string, string | null>]>([
    ['no change', () => ({})],
    ['a marked change', () => edit('a.ts', 'const size = 1;', MARKED)],
    ['the app name', () => edit('a.ts', "'Readest'", "'Novikku'")],
    ['the app ID', () => edit('a.ts', 'com.bilingify.readest', 'app.novikku')],
    [
      'a line rewrapped for the name',
      () => edit('a.ts', "const app = 'Readest';", "const app =\n  'Novikku';"),
    ],
    [
      'an import, also over several lines',
      () => edit('a.ts', "from './a';", "from './a';\nimport {\n  b,\n  c,\n} from './b';"),
    ],
    [
      'JSX markers, the second inside the braces',
      () =>
        edit(
          'a.tsx',
          '    {on && (',
          '    {/* NVK --> */}\n    {/* {on && ( */}\n    {off && (\n      // NVK <--',
        ),
    ],
    [
      'a marked YAML change',
      () => edit('a.yml', '  schedule: daily', '  # NVK -->\n  # schedule: daily\n  # NVK <--'),
    ],
    ['a JSON file on the list', () => ({ 'listed/a.json': '{ "size": 2 }\n' })],
    ['a file that only this fork has', () => ({ 'new.ts': 'const size = 2;\n' })],
  ])('%s', (_name, changes) => {
    expect(check(changes())).toEqual({ status: 0, problems: [] });
  });
});

describe('nvk:markers refuses', () => {
  it.each<[string, () => Record<string, string | null>, string]>([
    [
      'an unmarked change',
      () => edit('a.ts', 'size = 1', 'size = 2'),
      'a.ts:5 is changed outside an NVK marker.',
    ],
    [
      'a deleted line',
      () => edit('a.ts', 'const size = 1;\n', ''),
      'a.ts:5 is changed outside an NVK marker.',
    ],
    [
      'an unmarked change next to a marked one',
      () => edit('a.ts', 'const size = 1;', `${MARKED}\nconst more = 3;`),
      'a.ts:9 is changed outside an NVK marker.',
    ],
    [
      'a name change with something else on the line',
      () => edit('a.ts', "'Readest'", "'Novikku 2'"),
      'a.ts:3 is changed outside an NVK marker.',
    ],
    [
      'an address that is not only a name',
      () => edit('a.txt', 'readest.com', 'novikku.invalid'),
      'a.txt:1 is changed outside an NVK marker.',
    ],
    [
      'a JSON file that is not on the list',
      () => ({ 'a.json': '{ "size": 2 }\n' }),
      `a.json is JSON: list the change in ${LIST} section 6.`,
    ],
    [
      'a deleted file that is not on the list',
      () => ({ 'a.yml': null }),
      `a.yml is deleted. Keep it, or list it in ${LIST} section 6.`,
    ],
    [
      'a marker that is never closed',
      () => edit('a.ts', 'const size = 1;', MARKED.replace('\n// NVK <--', '')),
      'a.ts:5 opens a marker that is never closed',
    ],
    [
      'a marker that is never opened',
      () => edit('a.ts', 'const size = 1;', MARKED.replace('// NVK -->\n', '')),
      'a.ts:7 closes a marker that was never opened',
    ],
    [
      'a pair in two styles',
      () => edit('a.ts', 'const size = 1;', MARKED.replace('// NVK <--', '# NVK <--')),
      'a.ts:8 closes the marker from line 5 in another style',
    ],
  ])('%s', (_name, changes, problem) => {
    const result = check(changes());
    expect(result.problems).toContain(problem);
    expect(result.status).toBe(1);
  });
});
