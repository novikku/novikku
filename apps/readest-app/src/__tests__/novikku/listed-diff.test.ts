// @vitest-environment node
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { commit, gitIn, newRepo, removeRepos, runScript, write } from './scratchRepo';

// scripts/nvk-listed-diff.mjs: the files that `pnpm nvk:markers` passes unread.

const SCRIPT = 'nvk-listed-diff.mjs';
const RECORD = 'apps/readest-app/src/novikku/upstream.json';
const LIST = 'docs/novikku/upstream-services.md';
const PACKAGE = 'apps/readest-app/package.json';
const NAMES = 'apps/readest-app/names.json';

const pkg = (version: string, scripts: string[]) =>
  `{\n"version": "${version}",\n${scripts.map((line) => `${line},\n`).join('')}"end": 1\n}\n`;

let repo = '';
const git = (...args: string[]) => gitIn(repo, ...args);
beforeEach(() => {
  repo = newRepo();
  const base = commit(repo, 'readest', {
    [PACKAGE]: pkg('1.0.0', ['"a": "theirs"']),
    [NAMES]: '"Open Readest"\n',
  });
  git('checkout', '--quiet', '-b', 'release');
  const release = commit(repo, 'readest release', {
    [PACKAGE]: pkg('1.1.0', ['"a": "theirs"', '"b": "new"']),
    [NAMES]: '"Open Readest"\n"Close Readest"\n',
  });
  git('checkout', '--quiet', 'main');
  commit(repo, 'novikku', {
    [PACKAGE]: pkg('0.1.0', ['"a": "ours"']),
    [NAMES]: '"Open Novikku"\n',
    [LIST]:
      '## 6. Edits\n\n| File | Edit |\n|---|---|\n| `package.json` | a |\n| `names.json` | name |\n',
    [RECORD]: `{ "commit": "${base}" }\n`,
  });
  // The merge, resolved by hand.
  git('merge', '--quiet', '--no-ff', '--no-commit', '-s', 'ours', release);
  write(repo, RECORD, `{ "commit": "${release}" }\n`);
});
afterAll(removeRepos);

const resolve = (scripts: string[], names: string) => {
  write(repo, PACKAGE, pkg('0.1.0', scripts));
  write(repo, NAMES, names);
  return runScript(SCRIPT, repo);
};
const RENAMED = '"Open Novikku"\n"Close Novikku"\n';

describe('listed files after a merge', () => {
  it('are the same when our edits are kept and new names renamed', () => {
    const { status, stdout } = resolve(['"a": "ours"', '"b": "new"'], RENAMED);
    expect(stdout).toContain('0 of 2 listed files');
    expect(status).toBe(0);
  });

  it('show an edit of ours that the merge lost', () => {
    const { status, stdout } = resolve(['"a": "theirs"', '"b": "new"'], RENAMED);
    expect(stdout).toContain('no longer: +"a": "ours",');
    expect(status).toBe(1);
  });

  it('show an edit that the resolution added', () => {
    const { status, stdout } = resolve(['"a": "ours"', '"b": "changed"'], RENAMED);
    expect(stdout).toContain('now:       +"b": "changed",');
    expect(status).toBe(1);
  });

  it('are still compared with that merge after a later merge of another branch', () => {
    write(repo, PACKAGE, pkg('0.1.0', ['"a": "theirs"', '"b": "new"']));
    write(repo, NAMES, RENAMED);
    commit(repo, 'merge');
    git('checkout', '--quiet', '-b', 'ours-too');
    commit(repo, 'more work', { 'more.txt': 'more\n' });
    git('checkout', '--quiet', 'main');
    git('merge', '--quiet', '--no-ff', '--no-commit', 'ours-too');
    commit(repo, 'merge our own branch');
    const { status, stdout } = runScript(SCRIPT, repo);
    expect(stdout).toContain('no longer: +"a": "ours",');
    expect(status).toBe(1);
  });

  it('asks for our side when no merge has the recorded commit', () => {
    commit(repo, 'merge');
    write(repo, RECORD, `{ "commit": "${git('rev-parse', 'HEAD')}" }\n`);
    const { status, stderr } = runScript(SCRIPT, repo);
    expect(stderr).toContain('name our commit from before the merge');
    expect(status).toBe(1);
  });

  // Readest's commit we are on now was merged before there was a record.
  it('says when our side has no record to compare from', () => {
    commit(repo, 'merge');
    git('rm', '--quiet', RECORD);
    const bare = commit(repo, 'no record');
    write(repo, RECORD, `{ "commit": "${git('rev-parse', 'release')}" }\n`);
    const { status, stderr } = runScript(SCRIPT, repo, [bare]);
    expect(stderr).toBe(`nvk-listed-diff: ${bare} has no upstream record to compare from.\n`);
    expect(status).toBe(1);
  });

  it('are compared with the first parent once the merge is committed', () => {
    write(repo, PACKAGE, pkg('0.1.0', ['"a": "theirs"', '"b": "new"']));
    write(repo, NAMES, RENAMED);
    commit(repo, 'merge');
    const { status, stdout } = runScript(SCRIPT, repo);
    expect(stdout).toContain('no longer: +"a": "ours",');
    expect(status).toBe(1);
  });
});
