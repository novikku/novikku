// @vitest-environment node
import { mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { commit, gitIn, newRepo, removeRepos, runScript, write } from './scratchRepo';

// The fingerprints of `pnpm nvk:markers`: a file listed in section 6 of
// upstream-services.md passes the marker rules whatever it holds, so what the
// fork changed in it is recorded, and a later change fails until recorded too.

const LIST = 'docs/novikku/upstream-services.md';
const PRINTS = 'apps/readest-app/src/novikku/listed-fingerprints.json';
const list = (...rows: string[]) =>
  `## 6. Edits\n\n| File | Edit |\n|---|---|\n${rows.map((row) => `| \`${row}\` | x |`).join('\n')}\n\n## 7. More\n`;

const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `  "k${from + i}": ${from + i},`).join('\n');
/** A JSON-like file of Readest's: `top`, twenty keys, then two lists. */
const config = ({ top = '"top": 0', name = 'Readest', allow = [''], deny = [''] } = {}) =>
  [
    '{',
    `  ${top},`,
    numbered(1, 10),
    `  "name": "${name}",`,
    numbered(11, 20),
    '  "allow": [',
    ...allow.filter(Boolean),
    '    "a"',
    '  ],',
    '  "deny": [',
    ...deny.filter(Boolean),
    '    "b"',
    '  ]',
    '}',
    '',
  ].join('\n');

const OURS = { name: 'Mine' };

let repo = '';
let base = '';
const lint = (...args: string[]) => {
  const { status, stdout, stderr } = runScript('nvk-markers.mjs', repo, ['--base', base, ...args]);
  const problems = stderr.split('\n').filter((line) => line && !line.startsWith('nvk:'));
  return { status, stdout, problems };
};
const record = () => expect(lint('--write')).toMatchObject({ status: 0, problems: [] });
const prints = () => JSON.parse(readFileSync(join(repo, PRINTS), 'utf8')) as Record<string, string>;
const pass = () => expect(lint()).toMatchObject({ status: 0, problems: [] });
const fail = (...problems: unknown[]) => expect(lint()).toMatchObject({ status: 1, problems });

const changed = (file: string) =>
  expect.stringMatching(
    new RegExp(`^${file} .*changed since its fingerprint.*pnpm nvk:markers --write`),
  );
const unrecorded = (file: string) =>
  expect.stringMatching(new RegExp(`^${file} .*no fingerprint.*pnpm nvk:markers --write`));
const stale = (file: string) =>
  expect.stringMatching(new RegExp(`^${file} .*has a fingerprint.*pnpm nvk:markers --write`));

beforeEach(() => {
  repo = newRepo();
  base = commit(repo, 'readest', {
    'config.json': config(),
    'other.json': '{ "size": 1 }\n',
    'gone.txt': 'Ask us.\n',
    'listed/a.txt': 'Ask us.\nAnd them.\nAnd more.\n',
    'free.ts': 'const size = 1;\n',
  });
  // Only the fork has it, as in the real tree.
  write(repo, LIST, list('/config.json', '/other.json', '/gone.txt', '/listed/*', '/sub'));
});
afterAll(removeRepos);

describe('a listed file', () => {
  beforeEach(() => {
    write(repo, 'config.json', config(OURS));
    record();
  });

  it('passes as recorded', () => {
    expect(Object.keys(prints())).toEqual(['config.json']);
    pass();
  });

  it('fails once it is edited further, and names the file', () => {
    write(repo, 'config.json', config({ ...OURS, top: '"top": 1' }));
    fail(changed('config.json'));
  });

  it('passes again once the fingerprints are rewritten, which changes them', () => {
    const before = prints();
    write(repo, 'config.json', config({ ...OURS, top: '"top": 1' }));
    record();
    expect(prints()).not.toEqual(before);
    pass();
  });

  it('fails when a line we added is moved to another list', () => {
    write(repo, 'config.json', config({ ...OURS, deny: ['    "x",'] }));
    record();
    write(repo, 'config.json', config({ ...OURS, allow: ['    "x",'] }));
    fail(changed('config.json'));
  });

  it("passes as recorded whatever git's diff.suppressBlankEmpty says", () => {
    // A blank line next to our change: git writes it another way with the setting.
    const file = 'listed/a.txt';
    write(repo, file, 'Ask us.\n\nAnd them.\nAnd more, please.\n');
    gitIn(repo, 'commit', '--quiet', '-m', 'blank', '--only', file);
    base = gitIn(repo, 'rev-parse', 'HEAD');
    write(repo, file, 'Ask us.\n\nAnd them.\nAnd less.\n');
    record();
    gitIn(repo, 'config', 'diff.suppressBlankEmpty', 'true');
    pass();
  });

  it('fails when it is put back to what Readest has', () => {
    write(repo, 'config.json', config());
    fail(stale('config.json'));
  });

  it('fails when its row is taken off the list', () => {
    write(repo, LIST, list('/other.json'));
    // It is JSON, so the marker lint asks for the row as well.
    fail(expect.stringContaining('config.json is JSON'), stale('config.json'));
  });
});

describe('the list', () => {
  it('fails for a listed file that differs and has no fingerprint', () => {
    write(repo, 'config.json', config(OURS));
    fail(unrecorded('config.json'));
  });

  it('asks for no fingerprint of a file that is not listed', () => {
    write(repo, 'free.ts', '// NVK -->\n// const size = 1;\nconst size = 2;\n// NVK <--\n');
    write(repo, 'new.json', '{}\n');
    pass();
    record();
    expect(prints()).toEqual({});
  });

  it('covers a deleted file, which is not the same as an emptied one', () => {
    write(repo, 'gone.txt', '');
    record();
    rmSync(join(repo, 'gone.txt'));
    fail(changed('gone.txt'));
  });

  it('covers a moved file under its new name', () => {
    rmSync(join(repo, 'listed/a.txt'));
    write(repo, 'listed/b.txt', 'Ask us.\nAnd them.\nAnd more.\n');
    gitIn(repo, 'add', '--all');
    fail(unrecorded('listed/b.txt'));
    record();
    write(repo, 'listed/b.txt', 'Ask us.\nAnd them.\nAnd less.\n');
    fail(changed('listed/b.txt'));
  });

  it('covers a file replaced by a link', () => {
    const link = (to: string) => {
      rmSync(join(repo, 'other.json'), { force: true });
      symlinkSync(to, join(repo, 'other.json'));
      gitIn(repo, 'add', '--all');
    };
    // Targets that don't exist: what counts is where it points.
    link('nowhere');
    record();
    link('elsewhere');
    fail(changed('other.json'));
  });

  it('covers the commit of a submodule', () => {
    const pointAt = (digit: string) =>
      gitIn(repo, 'update-index', '--add', '--cacheinfo', `160000,${digit.repeat(40)},sub`);
    pointAt('1');
    gitIn(repo, 'commit', '--quiet', '-m', 'sub');
    base = gitIn(repo, 'rev-parse', 'HEAD');
    mkdirSync(join(repo, 'sub'));
    pointAt('2');
    record();
    pointAt('3');
    fail(changed('sub'));
  });
});

describe('the same lines in two places', () => {
  /** Two permissions whose lines around the end of the list are the same. */
  const grants = (reads: string[] = [], writes: string[] = []) => {
    const permission = (name: string, ours: string[]) => [
      `  "${name}": {`,
      '    "allow": [',
      '      "a",',
      '      "b",',
      '      "c",',
      ...ours,
      '      "z"',
      '    ]',
      '  },',
    ];
    return ['{', ...permission('read', reads), ...permission('write', writes), '}', ''].join('\n');
  };

  it('fails when an entry we added is moved from one to the other', () => {
    write(repo, 'other.json', grants());
    gitIn(repo, 'add', 'other.json');
    gitIn(repo, 'commit', '--quiet', '-m', 'grants');
    base = gitIn(repo, 'rev-parse', 'HEAD');
    write(repo, 'other.json', grants(['      "x",']));
    record();
    write(repo, 'other.json', grants([], ['      "x",']));
    fail(changed('other.json'));
  });
});

describe('a fingerprint file that cannot be read', () => {
  it.each([
    ['merge conflict markers', '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n'],
    ['nothing in it', ''],
    ['null', 'null\n'],
  ])('stops with one line: %s', (_name, text) => {
    write(repo, PRINTS, text);
    const { status, stderr } = runScript('nvk-markers.mjs', repo, ['--base', base]);
    expect(stderr.trim().split('\n')).toEqual([
      `nvk:markers: ${PRINTS} cannot be read; resolve it and run \`pnpm nvk:markers --write\``,
    ]);
    expect(status).toBe(1);
    record();
    pass();
  });
});

describe('the version in package.json', () => {
  const manifest = (version: string, name = 'a') =>
    `{\n  "name": "${name}",\n  "version": "${version}",\n  "private": true\n}\n`;
  beforeEach(() => {
    write(repo, 'listed/package.json', manifest('1.0.0'));
    gitIn(repo, 'add', 'listed/package.json');
    gitIn(repo, 'commit', '--quiet', '-m', 'package');
    base = gitIn(repo, 'rev-parse', 'HEAD');
  });

  it("is no part of the fingerprint, ours or Readest's", () => {
    write(repo, 'listed/package.json', manifest('0.1.0', 'b'));
    record();
    write(repo, 'listed/package.json', manifest('0.2.0', 'b'));
    pass();
    write(repo, 'listed/package.json', manifest('1.1.0'));
    gitIn(repo, 'commit', '--quiet', '-m', 'readest release', '--only', 'listed/package.json');
    base = gitIn(repo, 'rev-parse', 'HEAD');
    write(repo, 'listed/package.json', manifest('0.2.0', 'b'));
    pass();
    write(repo, 'listed/package.json', manifest('0.2.0', 'c'));
    fail(changed('listed/package.json'));
  });

  it('alone is no difference', () => {
    write(repo, 'listed/package.json', manifest('0.1.0'));
    pass();
  });
});

describe('after a merge of Readest', () => {
  beforeEach(() => {
    write(repo, 'config.json', config(OURS));
    record();
  });
  /** A new base with Readest's `theirs`, and our edit on top of it. */
  const merge = (theirs: Parameters<typeof config>[0], ours = OURS) => {
    write(repo, 'config.json', config(theirs));
    gitIn(repo, 'add', 'config.json');
    gitIn(repo, 'commit', '--quiet', '-m', 'readest again');
    base = gitIn(repo, 'rev-parse', 'HEAD');
    write(repo, 'config.json', config({ ...theirs, ...ours }));
  };

  it('keeps the fingerprint when Readest changed another part of the file', () => {
    // Above our line, and a line more, so that the line numbers move too.
    merge({ top: '"top": 1,\n  "added": 1' });
    pass();
  });

  it('wants a new one when Readest changed a line next to ours', () => {
    const theirs = config().replace('"k11": 11', '"k11": 0');
    write(repo, 'config.json', theirs);
    gitIn(repo, 'add', 'config.json');
    gitIn(repo, 'commit', '--quiet', '-m', 'readest again');
    base = gitIn(repo, 'rev-parse', 'HEAD');
    write(repo, 'config.json', theirs.replace('"Readest"', '"Mine"'));
    fail(changed('config.json'));
  });
});
