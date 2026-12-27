#!/usr/bin/env node
// Readest's tags go to `refs/upstream-tags/*`, so that `refs/tags/*` holds our own.
// Ours start below the first of theirs, and would clash from v0.7.9 on.
//
//   node scripts/nvk-upstream-tags.mjs          set up how `upstream` is fetched
//   node scripts/nvk-upstream-tags.mjs --move   also move theirs out of refs/tags/
//
// A tag is moved only when `upstream` has one of that name on the same object.
// Every other tag stays. `git fetch --tags` writes to refs/tags/ all the same:
// running `--move` again puts that right. `--repo <dir>` is for the tests.
//
// Fails, changing nothing, when `upstream` is not Readest's repository: in a
// contributor's clone it may be ours, and `--move` would take our release tags.
import { openRepo } from './nvk-fork.mjs';

const REFSPEC = '+refs/tags/*:refs/upstream-tags/*';
const { git, tryGit, gitWithInput } = openRepo();

const stop = (message) => {
  console.error(`nvk-upstream-tags: ${message}`);
  process.exit(1);
};

const url = tryGit('config', 'remote.upstream.url');
if (!url) {
  console.log('nvk-upstream-tags: there is no `upstream` remote, so nothing to set up.');
  process.exit(0);
}
if (!/[/:]readest\/readest(\.git)?\/?$/i.test(url))
  stop(`\`upstream\` is not Readest's repository (${url}), so nothing was changed.`);

// Written only when it differs: another session may hold the lock on the config.
const write = (...args) => {
  try {
    git('config', ...args);
  } catch (error) {
    stop(`could not write the git config: ${String(error.stderr).trim().split('\n')[0]}`);
  }
};
if (tryGit('config', 'remote.upstream.tagOpt') !== '--no-tags')
  write('remote.upstream.tagOpt', '--no-tags');
if (!tryGit('config', '--get-all', 'remote.upstream.fetch').split('\n').includes(REFSPEC))
  write('--add', 'remote.upstream.fetch', REFSPEC);
console.log('nvk-upstream-tags: `git fetch upstream` puts its tags in refs/upstream-tags/.');

if (process.argv.includes('--move')) {
  const lines = (text) => text.split('\n').filter(Boolean);
  // Fails, before anything is moved, when upstream cannot be asked.
  const theirs = new Map(
    lines(git('ls-remote', '--tags', '--refs', 'upstream')).map((line) => {
      const [id, ref] = line.split('\t');
      return [ref, id];
    }),
  );
  const moves = [];
  const differ = [];
  let kept = 0;
  for (const line of lines(git('for-each-ref', '--format=%(objectname) %(refname)', 'refs/tags'))) {
    const [id, ref] = line.split(' ');
    if (theirs.get(ref) === id) moves.push([ref.slice('refs/tags/'.length), id]);
    else {
      kept++;
      if (theirs.has(ref)) differ.push(ref);
    }
  }
  // One transaction: all of it, or none.
  if (moves.length)
    gitWithInput(
      moves
        .map(
          ([name, id]) =>
            `update refs/upstream-tags/${name} ${id}\ndelete refs/tags/${name} ${id}\n`,
        )
        .join(''),
      'update-ref',
      '--stdin',
    );
  console.log(`nvk-upstream-tags: moved ${moves.length} tag(s), left ${kept} in refs/tags/.`);
  for (const ref of differ)
    console.log(`  ${ref} has another object on upstream: left as it is. Look at it.`);
}
