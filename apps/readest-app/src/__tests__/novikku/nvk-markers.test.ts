// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// `pnpm nvk:markers` against a small repository: `readest` is what upstream
// has, and each case is what Novikku makes of one of its files.

// A git hook (pre-push runs this suite) exports GIT_DIR and friends, which point
// git at the real repository whatever folder it is run in. No command here gets
// them, and none writes before `newRepo` has seen that git is in its own folder.
// The settings a developer's environment gives git (GIT_CONFIG_COUNT and its
// keys and values, such as signed commits) point nowhere, and stay.
const hookEnv: Record<string, string | undefined> = {};
const isHookName = (name: string) =>
  name.startsWith('GIT_') && !/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(name);
const cleanEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !isHookName(name)),
  ) as NodeJS.ProcessEnv;
const gitIn = (cwd: string, ...args: string[]) => {
  if (!cwd) throw new Error('git needs a folder');
  return execFileSync('git', args, { cwd, env: cleanEnv(), encoding: 'utf8' }).trim();
};
const roots: string[] = [];
/** A new, empty repository in a temporary folder of its own. */
const newRepo = () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'nvk-markers-test-')));
  roots.push(cwd);
  gitIn(cwd, 'init', '--quiet');
  // Git prints the path with forward slashes on Windows.
  expect(resolve(gitIn(cwd, 'rev-parse', '--absolute-git-dir'))).toBe(join(cwd, '.git'));
  return cwd;
};
const commitIn = (cwd: string, message: string) => {
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid'];
  gitIn(cwd, ...identity, 'commit', '--quiet', '-m', message);
  return gitIn(cwd, 'rev-parse', 'HEAD');
};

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
  'a.html': '<p>One line.</p>\n<p>Two lines.</p>\n',
  'code.md': '```sh\nrun a\n```\n',
  'comment.ts':
    "// Readest starts here.\nstart();\nstop('a b');\npick(\n  one,\n  one\n    ? 1\n    : two\n      ? 2\n      : 3,\n);\n",
  'hosts.ts':
    "const url = 'https://assets.readest.com';\nconst db = 'https://readest.supabase.co';\n",
  'wrap.ts': [
    "say('Readest reads');",
    'setSupported(settled);',
    'choose(',
    '  one,',
    '  two,',
    ');',
    'const size = 1',
    '',
  ].join('\n'),
  'names.ts': "import {\n  a,\n} from './a';\nstart();\n",
  'c.yml': 'run: |\n  echo "A=${{ secrets.A }}" >> env\n  echo more\n',
  'folder/a.ts': 'const size = 1;\n',
  'java/com/bilingify/readest/A.kt': `package com.bilingify.readest\n\n${'class A\n'.repeat(9)}`,
  'a.json': '{ "size": 1 }\n',
  'a.txt': 'Readest reads. Ask readest.com\n',
  [LIST]: '## 6. Edits\n\n| File | Edit |\n|---|---|\n| `/listed/*` | size |\n\n## 7. More\n',
  'listed/a.json': '{ "size": 1 }\n',
  'listed/a.ts': 'const size = 1;\nconst more = 1;\n',
  'listed/a.txt': 'Ask us.\n',
  'listed/Cargo.lock': '[[package]]\nname = "a"\n',
  'listed/pnpm-lock.yaml': 'packages:\n  a: 1\n',
};
const SUBMODULES = ['packages/a', 'listed/b'];
const pointAt = (path: string, commit: string) =>
  git('update-index', '--add', '--cacheinfo', `160000,${commit.repeat(40)},${path}`);

let repo = '';
let base = '';
const git = (...args: string[]) => gitIn(repo, ...args);
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), text);
};
type Changes = Record<string, string | null>;
const run = (...args: string[]) => {
  const { status, stderr } = spawnSync('node', [SCRIPT, '--repo', repo, ...args], {
    encoding: 'utf8',
    env: cleanEnv(),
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
  // Listed files need a fingerprint too: listed-fingerprint.test.ts has those.
  run('--base', base, '--write');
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
  for (const name of Object.keys(process.env).filter(isHookName)) {
    hookEnv[name] = process.env[name];
    delete process.env[name];
  }
  repo = newRepo();
  for (const [file, text] of Object.entries(readest)) write(file, text);
  git('add', '--all');
  for (const path of SUBMODULES) pointAt(path, '1');
  base = commitIn(repo, 'readest');
});
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  Object.assign(process.env, hookEnv);
});

const OTHER_SECRET = '  # NVK -->\n  echo "A=${{ secrets.B }}" >> env\n  # NVK <--';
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
    ['a text file on the list', () => ({ 'listed/a.txt': 'Ask them.\n' })],
    [
      'a lock file on the list',
      () => ({
        'listed/Cargo.lock': '[[package]]\nname = "a"\n\n[[package]]\nname = "b"\n',
        'listed/pnpm-lock.yaml': 'packages:\n  a: 1\n  b: 1\n',
      }),
    ],
    [
      'a line of Readest that a guard makes the formatter wrap',
      () =>
        edit(
          'wrap.ts',
          'setSupported(settled);',
          '// NVK -->\nif (on)\n  setSupported(\n    settled,\n  );\n// NVK <--',
        ),
    ],
    [
      'lines of Readest that the formatter joins',
      () =>
        edit(
          'wrap.ts',
          'choose(\n  one,\n  two,\n);',
          '// NVK -->\nif (on) choose(one, two);\n// NVK <--',
        ),
    ],
    [
      'a workflow line kept without its expression',
      () =>
        edit(
          'c.yml',
          '  echo "A=${{ secrets.A }}" >> env',
          '  # NVK -->\n  # echo "A=<secret>" >> env\n  echo "A=$A" >> env\n  # NVK <--',
        ),
    ],
    [
      'a # marker in a code block of a Markdown file',
      () => edit('code.md', 'run a', '# NVK -->\nrun b\n# NVK <--'),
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
      "Readest's sign-in host renamed",
      () => edit('hosts.ts', 'readest.supabase.co', 'novikku.supabase.co'),
      'hosts.ts:2 is changed outside an NVK marker.',
    ],
    [
      'a line wrapped where the name is not',
      () => edit('wrap.ts', 'setSupported(settled);', 'setSupported(\n  settled,\n);'),
      'wrap.ts:2 is changed outside an NVK marker.',
    ],
    [
      'a string changed on a line wrapped for the name',
      () => edit('wrap.ts', "say('Readest reads');", "say(\n  'Novikkureads',\n);"),
      'wrap.ts:1 is changed outside an NVK marker.',
    ],
    [
      'a line that is only the start of ours',
      () => edit('wrap.ts', 'const size = 1', '// NVK -->\nconst size = 12\n// NVK <--'),
      'wrap.ts:7 has a marker that drops "const size = 1". Keep that line as a comment.',
    ],
    [
      'a guard added to a condition of Readest',
      () =>
        edit(
          'a.tsx',
          '    {on && (',
          '    {/* NVK --> */}\n    {ours && on && (\n      // NVK <--',
        ),
      'a.tsx:3 has a marker that drops "{on && (". Keep that line as a comment.',
    ],
    [
      'a statement after a list of imported names',
      () => edit('names.ts', "from './a';", "from './a'; evil();"),
      'names.ts:3 is changed outside an NVK marker.',
    ],
    [
      'a // marker in YAML',
      () => edit('a.yml', '  schedule: daily', '  // NVK -->\n  # schedule: daily\n  // NVK <--'),
      'a.yml:2 has a // marker, which is no comment in this file.',
    ],
    [
      'a // marker in CSS',
      () => edit('a.css', '  color: red;', '  // NVK -->\n  /* color: red; */\n  // NVK <--'),
      'a.css:2 has a // marker, which is no comment in this file.',
    ],
    [
      'a # marker in Markdown text',
      () => edit('a.md', 'One line.', '# NVK -->\nA line.\n# NVK <--'),
      'a.md:1 has a # marker, which is no comment in this file.',
    ],
    [
      'another expression in a marked workflow line',
      () => edit('c.yml', '  echo "A=${{ secrets.A }}" >> env', OTHER_SECRET),
      'c.yml:2 has a marker that drops "echo "A=${{ secrets.A }}" >> env". Keep that line as a comment.',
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

  // A browser ends a comment at `--!>`; XML and Markdown don't.
  describe('a comment that ends in --!>', () => {
    const marked = (text: string) => `<!-- NVK -->\n${text}\n<!-- /NVK -->`;
    const ending = (file: string) =>
      `${file}:2 ends a comment with "--!>", which only browsers read as an end. Use "-->".`;

    it.each([
      ['a.html', '<p>One line.</p>', ''],
      ['a.html', '<p>One line.</p>', ' <p>Live.</p>'],
      ['a.md', 'One line.', ''],
      ['a.md', 'One line.', ' Live.'],
    ])('in %s, around "%s" and before "%s"', (file, line, live) => {
      const { status, problems } = check(edit(file, line, marked(`<!-- ${line} --!>${live}`)));
      expect(problems).toContain(ending(file));
      expect(status).toBe(1);
    });

    it('is the only problem when the line is kept', () => {
      const line = '<p>One line.</p>';
      expect(check(edit('a.html', line, marked(`<!-- ${line} --!>`))).problems).toEqual([
        ending('a.html'),
      ]);
    });

    it.each(['--!>', '-->'])('and live text after %s is not the kept line', (end) => {
      const line = '<p>One line.</p>';
      const text = marked(`<!-- ${line} ${end} <p>Live.</p>`);
      expect(check(edit('a.html', line, text)).problems).toContain(
        `a.html:1 has a marker that drops "${line}". Keep that line as a comment.`,
      );
    });

    it('closes no marker', () => {
      const text = marked('A line.').replace('/NVK -->', '/NVK --!>');
      expect(check(edit('a.md', 'One line.', text)).problems).toContain(
        'a.md:1 opens a marker that is never closed',
      );
    });
  });

  it('a submodule that is gone', () => {
    expect(check({}, () => git('update-index', '--force-remove', 'packages/a')).problems).toEqual([
      `packages/a is a submodule that is gone. Put it back, or list it in ${LIST} section 6.`,
    ]);
  });

  it('every line that a marker drops, not only the first', () => {
    const both = edit('a.py', '    start()\n    stop()', '    # NVK -->\n    # NVK <--');
    expect(check(both).problems).toEqual([
      'a.py:2 has a marker that drops "start()". Keep that line as a comment.',
      'a.py:2 has a marker that drops "stop()". Keep that line as a comment.',
    ]);
  });

  it('only the lines that are gone, not one beside them that is wrapped', () => {
    const lines = 'setSupported(settled);\nchoose(\n  one,\n  two,\n);';
    const wrapped = '// NVK -->\nif (on)\n  setSupported(\n    settled,\n  );\n// NVK <--';
    expect(check(edit('wrap.ts', lines, wrapped)).problems).toEqual(
      ['choose(', 'one,', 'two,'].map(
        (line) => `wrap.ts:2 has a marker that drops "${line}". Keep that line as a comment.`,
      ),
    );
  });

  it.each([
    ['a folder', 'folder', /^folder\/a\.ts is deleted\./],
    ['a file', 'a.ts', /^a\.ts is a link now/],
  ])('%s replaced by a link to a folder', (_name, path, problem) => {
    const link = () => {
      rmSync(join(repo, path), { recursive: true });
      symlinkSync('listed', join(repo, path));
      git('add', '--all');
    };
    const { status, problems } = check({}, link);
    expect(problems).toEqual([expect.stringMatching(problem)]);
    expect(status).toBe(1);
  });
});

describe('the commit that nvk:markers compares with', () => {
  // `--base` stands in for it in the tests above.
  const record = (commit: string) => {
    write(RECORD, `{ "commit": "${commit}" }\n`);
    return run();
  };
  let ours = '';
  let merged = '';
  let next = '';
  beforeAll(() => {
    git('checkout', '--quiet', '--force', '-B', 'next', base);
    write('next.py', 'start()\n');
    git('add', '--all');
    next = commitIn(repo, 'readest, not merged');
    git('checkout', '--quiet', '--force', '-B', 'merged', base);
    write('new.py', 'start()\n');
    git('add', '--all');
    merged = commitIn(repo, 'readest again');
    write(RECORD, '{}\n');
    git('add', '--all');
    ours = commitIn(repo, 'novikku');
  });
  const upstreamAt = (commit: string) => git('update-ref', 'refs/remotes/upstream/main', commit);

  it('is the merge base with upstream/main, and the record has to name it', () => {
    upstreamAt(merged);
    expect(record(merged)).toMatchObject({ status: 0, problems: [] });
    const { status, stderr } = record(base);
    expect(stderr).toContain(`Update ${RECORD}`);
    expect(status).toBe(1);
  });

  it('is the recorded one when the local upstream/main is older', () => {
    upstreamAt(base);
    expect(record(merged)).toMatchObject({ status: 0, problems: [] });
  });

  it('is never one of ours', () => {
    upstreamAt(base);
    const { status, stderr } = record(ours);
    expect(stderr).toContain('is not a commit of Readest');
    expect(status).toBe(1);
  });

  it('is never one of ours from before the record existed', () => {
    git('checkout', '--quiet', '--force', '-B', 'early', base);
    write('apps/readest-app/src-tauri/tauri.conf.json', '{ "identifier": "app.novikku" }\n');
    git('add', '--all');
    const early = commitIn(repo, 'rebrand');
    upstreamAt(base);
    const { status, stderr } = record(early);
    expect(stderr).toContain(`${early} is not a commit of Readest`);
    expect(status).toBe(1);
  });

  it("may be a release tag of Readest's that upstream/main does not have", () => {
    git('checkout', '--quiet', '--force', '-B', 'release', base);
    write('release.py', 'start()\n');
    git('add', 'release.py'); // the record an earlier test wrote stays out
    const tagged = commitIn(repo, 'readest release branch');
    upstreamAt(next);
    git('update-ref', 'refs/upstream-tags/v1.0.1', tagged);
    try {
      expect(record(tagged)).toMatchObject({ status: 0, problems: [] });
    } finally {
      git('update-ref', '-d', 'refs/upstream-tags/v1.0.1');
    }
  });

  it('is not one that upstream/main does not know', () => {
    upstreamAt(next);
    const { status, stderr } = record(merged);
    expect(stderr).toContain(`${merged} is not a commit of Readest`);
    expect(status).toBe(1);
  });
});

describe('under a git hook', () => {
  it('nvk:markers checks the linked worktree it is run in', () => {
    const linked = join(newRepo(), 'linked');
    git('worktree', 'add', '--quiet', '--detach', linked, base);
    const app = join(linked, 'apps/readest-app');
    mkdirSync(join(app, 'src/novikku'), { recursive: true });
    writeFileSync(join(linked, RECORD), `{ "commit": "${base}" }\n`);
    writeFileSync(join(linked, 'a.py'), 'stop()\n');
    // What git gives a hook here: its folder in the main repository, no work tree.
    const gitDir = gitIn(linked, 'rev-parse', '--absolute-git-dir');
    expect(gitDir.startsWith(repo)).toBe(true);
    const { stderr } = spawnSync('node', [SCRIPT], {
      cwd: app,
      encoding: 'utf8',
      env: { ...cleanEnv(), GIT_DIR: gitDir },
    });
    expect(stderr).toMatch(/^a\.py:1 is changed outside an NVK marker\.\n/);
  });

  it('these tests write to their own repository only', () => {
    const other = newRepo(); // stands in for the real one
    writeFileSync(join(other, 'a.txt'), 'other\n');
    gitIn(other, 'add', '--all');
    commitIn(other, 'other');
    const state = () => [
      gitIn(other, 'for-each-ref'),
      gitIn(other, 'rev-parse', 'HEAD'),
      gitIn(other, 'symbolic-ref', 'HEAD'),
      gitIn(other, 'status', '--porcelain'),
      gitIn(other, 'config', '--local', '--list'),
    ];
    const before = state();
    process.env['GIT_DIR'] = join(other, '.git');
    process.env['GIT_WORK_TREE'] = other;
    try {
      const mine = newRepo();
      writeFileSync(join(mine, 'b.txt'), 'mine\n');
      gitIn(mine, 'add', '--all');
      const commit = commitIn(mine, 'mine');
      gitIn(mine, 'update-ref', 'refs/remotes/upstream/main', commit);
      expect(gitIn(mine, 'ls-files')).toBe('b.txt');
      expect(check(edit('a.py', 'stop()', 'go()')).problems).toEqual([
        'a.py:3 is changed outside an NVK marker.',
      ]);
    } finally {
      delete process.env['GIT_DIR'];
      delete process.env['GIT_WORK_TREE'];
    }
    expect(state()).toEqual(before);
    expect(existsSync(join(other, 'a.txt'))).toBe(true);
  });
});
