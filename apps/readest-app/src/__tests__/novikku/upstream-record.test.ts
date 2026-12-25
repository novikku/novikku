// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { commit, gitIn, newRepo, removeRepos, runScript } from './scratchRepo';

// scripts/nvk-upstream-record.mjs writes src/novikku/upstream.json after a merge.

const SCRIPT = 'nvk-upstream-record.mjs';
const RECORD = 'apps/readest-app/src/novikku/upstream.json';
const PACKAGE = 'apps/readest-app/package.json';
const CONFIG = 'apps/readest-app/src-tauri/tauri.conf.json';
const OLD = `{ "readest": "1.0.0", "commit": "${'1'.repeat(40)}" }\n`;

let repo = '';
let release = '';
let ours = '';
const git = (...args: string[]) => gitIn(repo, ...args);
const record = () => readFileSync(join(repo, RECORD), 'utf8');
const recorded = (version: string, hash: string) =>
  `{\n  "readest": "${version}",\n  "commit": "${hash}"\n}\n`;

beforeEach(() => {
  repo = newRepo();
  const base = commit(repo, 'readest', { [PACKAGE]: '{ "version": "1.0.0" }\n' });
  release = commit(repo, 'readest release', { [PACKAGE]: '{ "version": "1.1.0" }\n' });
  git('update-ref', 'refs/upstream-tags/v1.1.0', release);
  git('checkout', '--quiet', '-B', 'novikku', base);
  ours = commit(repo, 'novikku', { [RECORD]: OLD, [CONFIG]: '{ "identifier": "app.novikku" }\n' });
});
afterAll(removeRepos);

describe('the upstream record', () => {
  it("holds Readest's version and commit of the open merge", () => {
    git('merge', '--quiet', '--no-ff', '--no-commit', release);
    expect(runScript(SCRIPT, repo).status).toBe(0);
    expect(record()).toBe(recorded('1.1.0', release));
  });

  it('takes a commit by name once the merge is committed', () => {
    git('merge', '--quiet', '--no-ff', '--no-commit', release);
    commit(repo, 'merge');
    expect(runScript(SCRIPT, repo, ['refs/upstream-tags/v1.1.0']).status).toBe(0);
    expect(record()).toBe(recorded('1.1.0', release));
  });

  // `git merge` asks for an identity, which a CI machine has only from the repository.
  it('runs in a repository that has its own identity', () => {
    expect(git('config', '--local', 'user.name')).toBe('t');
    expect(git('config', '--local', 'user.email')).toBe('t@t.invalid');
  });

  it('is not written for a commit of Readest that was never merged', () => {
    const { status, stderr } = runScript(SCRIPT, repo, ['refs/upstream-tags/v1.1.0']);
    expect(stderr).toContain('was not merged here');
    expect(status).toBe(1);
    expect(record()).toBe(OLD);
  });

  it('is not written for a merged commit that upstream does not have, without our app ID', () => {
    git('checkout', '--quiet', '-b', 'other', `${release}~1`);
    const other = commit(repo, 'from elsewhere', { 'other.txt': 'x\n' });
    git('checkout', '--quiet', 'novikku');
    git('merge', '--quiet', '--no-ff', '--no-commit', other);
    const { status, stderr } = runScript(SCRIPT, repo);
    expect(stderr).toContain('is not a commit of Readest');
    expect(status).toBe(1);
    expect(record()).toBe(OLD);
  });

  it.each([
    ['a commit of ours', () => ours],
    ['a commit that upstream has on no branch or tag', () => commit(repo, 'x')],
    [
      'a commit with our app ID, even under an upstream ref',
      () => {
        git('update-ref', 'refs/remotes/upstream/main', ours);
        return ours;
      },
    ],
  ])('is not written for %s', (_what, named) => {
    const { status, stderr } = runScript(SCRIPT, repo, [named()]);
    expect(stderr).toContain('is not a commit of Readest');
    expect(status).toBe(1);
    expect(record()).toBe(OLD);
  });

  it('wants a commit when no merge is open', () => {
    const { status, stderr } = runScript(SCRIPT, repo);
    expect(stderr).toContain('no commit MERGE_HEAD');
    expect(status).toBe(1);
  });
});
