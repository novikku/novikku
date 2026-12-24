// @vitest-environment node
import { rmSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanEnv, commit, gitIn, newRepo, removeRepos, runScript } from './scratchRepo';

// scripts/nvk-upstream-tags.mjs: Readest's tags stay out of refs/tags/.

const SCRIPT = 'nvk-upstream-tags.mjs';
const REFSPEC = '+refs/tags/*:refs/upstream-tags/*';
const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid'];
const refs = (cwd: string, under: string) =>
  gitIn(cwd, 'for-each-ref', '--format=%(refname)', under).split('\n').filter(Boolean);

let upstream = '';
let repo = '';
beforeEach(() => {
  upstream = newRepo();
  commit(upstream, 'one');
  gitIn(upstream, 'tag', 'v0.7.9');
  gitIn(upstream, ...identity, 'tag', '-a', '-m', 'preview', 'preview/one');
  commit(upstream, 'two');
  gitIn(upstream, 'tag', 'v0.8.0');
  repo = newRepo();
  commit(repo, 'ours');
  gitIn(repo, 'remote', 'add', 'upstream', upstream);
});
afterAll(removeRepos);

describe('setting up the upstream remote', () => {
  it('makes a fetch put its tags in refs/upstream-tags/', () => {
    expect(runScript(SCRIPT, repo).status).toBe(0);
    expect(runScript(SCRIPT, repo).status).toBe(0);
    gitIn(repo, 'fetch', '--quiet', 'upstream');
    expect(refs(repo, 'refs/tags')).toEqual([]);
    expect(refs(repo, 'refs/upstream-tags')).toEqual([
      'refs/upstream-tags/preview/one',
      'refs/upstream-tags/v0.7.9',
      'refs/upstream-tags/v0.8.0',
    ]);
    expect(refs(repo, 'refs/remotes/upstream')).toContain('refs/remotes/upstream/main');
    const fetch = gitIn(repo, 'config', '--get-all', 'remote.upstream.fetch').split('\n');
    expect(fetch.filter((spec) => spec === REFSPEC)).toHaveLength(1);
  });

  it('does nothing in a checkout without that remote', () => {
    gitIn(repo, 'remote', 'remove', 'upstream');
    const { status, stdout } = runScript(SCRIPT, repo, ['--move']);
    expect(status).toBe(0);
    expect(stdout).toContain('no `upstream` remote');
  });
});

describe('--move', () => {
  beforeEach(() => {
    // As a plain `git fetch upstream` left them, plus two that are ours.
    gitIn(repo, 'fetch', '--quiet', 'upstream', 'refs/tags/*:refs/tags/*');
    gitIn(repo, 'tag', 'backup/before', 'HEAD');
    gitIn(repo, 'tag', '--force', 'v0.8.0', 'HEAD');
  });

  it("moves the tags that are upstream's, and no other", () => {
    const annotated = gitIn(repo, 'rev-parse', 'refs/tags/preview/one');
    const { status, stdout } = runScript(SCRIPT, repo, ['--move']);
    expect(status).toBe(0);
    expect(refs(repo, 'refs/tags')).toEqual(['refs/tags/backup/before', 'refs/tags/v0.8.0']);
    expect(refs(repo, 'refs/upstream-tags')).toEqual([
      'refs/upstream-tags/preview/one',
      'refs/upstream-tags/v0.7.9',
    ]);
    expect(gitIn(repo, 'rev-parse', 'refs/upstream-tags/preview/one')).toBe(annotated);
    expect(stdout).toContain('moved 2 tag(s), left 2');
    expect(stdout).toContain('refs/tags/v0.8.0 has another object');
  });

  it('moves nothing when upstream cannot be asked', () => {
    const before = refs(repo, 'refs/tags');
    rmSync(upstream, { recursive: true, force: true });
    expect(runScript(SCRIPT, repo, ['--move']).status).not.toBe(0);
    expect(refs(repo, 'refs/tags')).toEqual(before);
  });

  it('keeps to the folder it is run in under a git hook', () => {
    const other = newRepo(); // stands in for the real one
    commit(other, 'other');
    gitIn(other, 'tag', 'v0.7.9');
    const state = () => [gitIn(other, 'for-each-ref'), gitIn(other, 'config', '--local', '--list')];
    const before = state();
    const env = { ...cleanEnv(), GIT_DIR: `${other}/.git`, GIT_WORK_TREE: other };
    expect(runScript(SCRIPT, repo, ['--move'], env).status).toBe(0);
    expect(refs(repo, 'refs/upstream-tags')).toContain('refs/upstream-tags/v0.7.9');
    expect(state()).toEqual(before);
  });
});
