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
const RECORD = 'apps/readest-app/src/novikku/upstream.json';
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
  'b.yml': 'permissions:\n  contents: read\njobs:\n  name: Readest\n',
  'a.py': 'if ready:\n    start()\n    stop()\n',
  'a.css': "[data-eink='true'] .x {\n  color: red;\n}\n",
  'a.lua': 'local size = 1\nprint(size)\n',
  'a.sql': 'select 1;\nselect 2;\n',
  'a.md': 'One line.\n\nTwo lines.\n',
  'comment.ts':
    "// Readest starts here.\nstart();\nstop('a b');\npick(\n  one,\n  one\n    ? 1\n    : two\n      ? 2\n      : 3,\n);\n",
  'hosts.ts': "const url = 'https://assets.readest.com';\n",
  'java/com/bilingify/readest/A.kt': `package com.bilingify.readest\n\n${'class A\n'.repeat(9)}`,
  'a.json': '{ "size": 1 }\n',
  'a.txt': 'Readest reads. Ask readest.com\n',
  [LIST]: '## 6. Edits\n\n| File | Edit |\n|---|---|\n| `/listed/*` | size |\n\n## 7. More\n',
  'listed/a.json': '{ "size": 1 }\n',
  'listed/a.ts': 'const size = 1;\nconst more = 1;\n',
};
const SUBMODULES = ['packages/a', 'listed/b'];
const pointAt = (path: string, commit: string) =>
  git('update-index', '--add', '--cacheinfo', `160000,${commit.repeat(40)},${path}`);

let repo = '';
let base = '';
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};
type Changes = Record<string, string | null>;
const run = (...args: string[]) => {
  const { status, stderr } = spawnSync('node', [SCRIPT, '--repo', repo, ...args], {
    encoding: 'utf8',
  });
  const lines = stderr.split('\n').filter(Boolean);
  return { status, stderr, problems: lines.filter((line) => !/^nvk:/.test(line)) };
};
/** What the script prints about Readest's files with these changes, and its exit code. */
const check = (changes: Changes, move: () => void = () => {}) => {
  git('checkout', '--quiet', '--force', base);
  for (const [file, text] of Object.entries(changes)) {
    if (text === null) rmSync(join(repo, file));
    else write(file, text);
  }
  git('add', '--all');
  move();
  const { status, problems } = run('--base', base);
  return { status, problems };
};
/** Readest's file under another path, with its text or another one. */
const move = (from: string, to: string, text = readest[from]!): Changes => ({
  [from]: null,
  [to]: text,
});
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
  for (const path of SUBMODULES) pointAt(path, '1');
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
  it.each<[string, () => Changes]>([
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
    [
      'a marker that closes after a colon',
      () =>
        edit('comment.ts', '  one,', '  // NVK -->\n  on\n    ? two\n    : // NVK <--\n      one,'),
    ],
    [
      'a colon of Readest that the formatter moved up to the closing marker',
      () =>
        edit(
          'comment.ts',
          '    ? 1\n    : two\n',
          '    ? // NVK -->\n      on\n      ? 1\n      : 4\n    : // NVK <--\n      two\n',
        ),
    ],
    [
      'a guard in front of a line of Readest',
      () =>
        edit('a.ts', 'run(app, id, size);', '// NVK -->\nif (on) run(app, id, size);\n// NVK <--'),
    ],
    ['indentation in a brace language', () => edit('a.ts', 'const size', '  const size')],
    [
      'marked Lua and SQL',
      () => ({
        'a.lua': '-- NVK -->\n-- local size = 1\nlocal size = 2\n-- NVK <--\nprint(size)\n',
        'a.sql': '-- NVK -->\n-- select 1;\n-- NVK <--\nselect 2;\n',
      }),
    ],
    [
      'marked Markdown without the old text',
      () => edit('a.md', 'One line.', '<!-- NVK -->\nA line.\n<!-- /NVK -->'),
    ],
    [
      'a file moved for the app ID',
      () =>
        move(
          'java/com/bilingify/readest/A.kt',
          'java/app/novikku/A.kt',
          `package app.novikku\n\n${'class A\n'.repeat(9)}`,
        ),
    ],
    ['a moved file on the list', () => move('listed/a.ts', 'listed/b.ts')],
    [
      'a marker without the old line, in a file on the list',
      () => edit('listed/a.ts', 'const size = 1;', '// NVK -->\nconst size = 2;\n// NVK <--'),
    ],
    ['a JSON file on the list', () => ({ 'listed/a.json': '{ "size": 2 }\n' })],
    ['a file that only this fork has', () => ({ 'new.ts': 'const size = 2;\n' })],
  ])('%s', (_name, changes) => {
    expect(check(changes())).toEqual({ status: 0, problems: [] });
  });
});

describe('nvk:markers refuses', () => {
  it.each<[string, () => Changes, string]>([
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
      'a YAML key moved to another level',
      () => edit('b.yml', '  contents: read', 'contents: read'),
      'b.yml:2 is changed outside an NVK marker.',
    ],
    [
      'the same on a line with the name',
      () => edit('b.yml', '  name: Readest', 'name: Novikku'),
      'b.yml:4 is changed outside an NVK marker.',
    ],
    [
      'a Python line moved out of its block',
      () => edit('a.py', '    stop()', 'stop()'),
      'a.py:3 is changed outside an NVK marker.',
    ],
    [
      'a CSS descendant made compound',
      () => edit('a.css', '] .x', '].x'),
      'a.css:1 is changed outside an NVK marker.',
    ],
    [
      'a statement joined onto the comment above, name and all',
      () => edit('comment.ts', 'Readest starts here.\n', 'Novikku starts here. '),
      'comment.ts:1 is changed outside an NVK marker.',
    ],
    [
      'a space added in a string',
      () => edit('comment.ts', "'a b'", "'a  b'"),
      'comment.ts:3 is changed outside an NVK marker.',
    ],
    [
      'a host of Readest renamed',
      () => edit('hosts.ts', 'assets.readest.com', 'assets.novikku.com'),
      'hosts.ts:1 is changed outside an NVK marker.',
    ],
    [
      'a moved file',
      () => move('a.py', 'b/a.py'),
      `b/a.py is moved from a.py. Move it back, or list it in ${LIST} section 6.`,
    ],
    [
      'a line of Readest that a marker dropped',
      () => edit('a.ts', 'const size = 1;', '// NVK -->\nconst size = 2;\n// NVK <--'),
      'a.ts:5 has a marker that drops "const size = 1;". Keep that line as a comment.',
    ],
    [
      'the same where only the end of the line is new',
      () => edit('a.yml', '  schedule: daily', '  # NVK -->\n  schedule: daily-off\n  # NVK <--'),
      'a.yml:2 has a marker that drops "schedule: daily". Keep that line as a comment.',
    ],
    [
      'a line of Readest deleted beside a marker',
      () =>
        edit(
          'a.ts',
          'const size = 1;\nrun(app, id, size);',
          '// NVK -->\n// const size = 1;\nconst size = 2;\n// NVK <--',
        ),
      'a.ts:5 has a marker that drops "run(app, id, size);". Keep that line as a comment.',
    ],
    [
      'an unmarked change in a listed file that can hold markers',
      () => edit('listed/a.ts', 'more = 1', 'more = 2'),
      'listed/a.ts:2 is changed outside an NVK marker.',
    ],
    [
      'an import for its side effect',
      () => edit('a.ts', "from './a';", "from './a';\nimport './b';"),
      'a.ts:2 is changed outside an NVK marker.',
    ],
    [
      'import.meta',
      () => edit('a.ts', "from './a';", "from './a';\nimport.meta.env.X = '1';"),
      'a.ts:2 is changed outside an NVK marker.',
    ],
    [
      'a change in a file with a NUL character',
      () => edit('a.ts', 'const size = 1;', "const size = '\0';"),
      'a.ts:5 is changed outside an NVK marker.',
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

  it('a submodule at another commit, unless it is on the list', () => {
    const moved = () => {
      for (const path of SUBMODULES) pointAt(path, '2');
    };
    expect(check({}, moved)).toEqual({
      status: 1,
      problems: [`packages/a is a submodule at another commit. List it in ${LIST} section 6.`],
    });
  });

  // `--base` stands in for the merge base in the tests above.
  it('a recorded commit that is not the merge base', () => {
    git('checkout', '--quiet', '--force', base);
    git('update-ref', 'refs/remotes/upstream/main', base);
    write(RECORD, `{ "commit": "${base}" }\n`);
    expect(run()).toMatchObject({ status: 0, problems: [] });
    write(RECORD, `{ "commit": "${'1'.repeat(40)}" }\n`);
    const { status, stderr } = run();
    expect(stderr).toContain(`Update ${RECORD}`);
    expect(status).toBe(1);
  });
});
