#!/usr/bin/env node
// Writes src/novikku/upstream.json after a merge from Readest: its version, from
// its package.json at the merged commit, and that commit. About shows the one,
// and `pnpm nvk:markers` compares Readest's files with the other.
//
//   node scripts/nvk-upstream-record.mjs              while the merge is open
//   node scripts/nvk-upstream-record.mjs <commit>     after it was committed
//
// `--repo <dir>` is for the tests.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, openRepo, positional, RECORD } from './nvk-fork.mjs';

const { repo, git, tryGit } = openRepo();
const stop = (message) => {
  console.error(`nvk-upstream-record: ${message}`);
  process.exit(1);
};

const [ref = 'MERGE_HEAD'] = positional();
const commit = tryGit('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
if (!commit)
  stop(`no commit ${ref}. Without a merge in progress, name the Readest commit that was merged.`);
// Ours are not on upstream's branches or tags, and have our app ID.
const config = tryGit('show', `${commit}:${APP}/src-tauri/tauri.conf.json`);
if (
  !tryGit('for-each-ref', '--contains', commit, 'refs/remotes/upstream', 'refs/upstream-tags') ||
  config.includes('app.novikku')
)
  stop(`${commit} is not a commit of Readest.`);
const isAncestorOfHead = tryGit('merge-base', commit, 'HEAD') === commit;
if (commit !== tryGit('rev-parse', '--verify', '--quiet', 'MERGE_HEAD^{commit}') && !isAncestorOfHead)
  stop(`${commit} was not merged here: it is not MERGE_HEAD and HEAD does not hold it.`);

const { version } = JSON.parse(git('show', `${commit}:${APP}/package.json`));
if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`${commit} has no release version: ${version}`);
writeFileSync(join(repo, RECORD), `${JSON.stringify({ readest: version, commit }, null, 2)}\n`);
console.log(`nvk-upstream-record: ${RECORD} says Readest ${version} at ${commit}.`);
