#!/usr/bin/env node
// `pnpm nvk:markers` only knows that a file listed in docs/novikku/upstream-services.md
// section 6 changed, by its fingerprint. After a merge, this compares what the fork changed
// in each of them before and after: an edit of ours that the merge lost, one it
// added, or a line of ours that Readest has changed since. A pair of lines that
// differs only by the app's name is left out, and the version in package.json.
//
// So it cannot show a lost name: Readest's app ID, binary name or opener address
// back in a listed file reports no difference. brand-audit.mjs lists those.
//
//   node scripts/nvk-listed-diff.mjs            the merge that brought the recorded commit
//   node scripts/nvk-listed-diff.mjs <before>   our side before the merge
//
// Exits 1 when something differs. `--repo <dir>` is for the tests.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIST, listedPatterns, openRepo, positional, RECORD, withoutName } from './nvk-fork.mjs';

const { repo, git, tryGit } = openRepo();
const newBase = JSON.parse(readFileSync(join(repo, RECORD), 'utf8')).commit;

/** Our side of the merge that brought `newBase`, open or committed. */
const ourSide = () => {
  if (tryGit('rev-parse', '--verify', '--quiet', 'MERGE_HEAD^{commit}') === newBase) return 'HEAD';
  // Not the newest merge: one of our own main may have followed.
  const merge = git('rev-list', '--merges', '--parents', 'HEAD')
    .split('\n')
    .map((line) => line.split(' '))
    .find(([, , ...others]) => others.includes(newBase));
  if (merge) return merge[1];
  console.error(
    `nvk-listed-diff: no merge here has ${newBase} as a parent: name our commit from before the merge.`,
  );
  process.exit(1);
};
const before = positional()[0] ?? ourSide();
const record = tryGit('show', `${before}:${RECORD}`);
if (!record) {
  console.error(`nvk-listed-diff: ${before} has no upstream record to compare from.`);
  process.exit(1);
}
const oldBase = JSON.parse(record).commit;
const listed = listedPatterns(readFileSync(join(repo, LIST), 'utf8'));

/** The fork's changed lines in one file, without the pairs that only rename. */
const forkLines = (file, ...range) => {
  const patch = git('diff', '--no-ext-diff', '--no-color', '-U0', ...range, '--', file);
  const rows = patch
    .slice(patch.search(/^@@/m) >>> 0)
    .split('\n')
    .filter((row) => /^[+-]/.test(row))
    .filter((row) => !(file.endsWith('package.json') && /^.\s*"version":/.test(row)));
  const added = rows.filter((row) => row[0] === '+');
  const left = rows.filter((row) => {
    if (row[0] !== '-') return false;
    const at = added.findIndex((other) => withoutName(other.slice(1)) === withoutName(row.slice(1)));
    if (at < 0) return true;
    added.splice(at, 1);
    return false;
  });
  return [...left, ...added];
};
/** The lines of `a` that `b` does not have, counting repeats. */
const without = (a, b) => {
  const rest = [...b];
  return a.filter((line) => {
    const at = rest.indexOf(line);
    if (at < 0) return true;
    rest.splice(at, 1);
    return false;
  });
};

const changedIn = (...range) => git('diff', '--name-only', '--no-renames', ...range).split('\n');
const files = [...new Set([...changedIn(oldBase, before), ...changedIn(newBase)])]
  .filter((file) => file && listed.some((pattern) => pattern.test(file)))
  .sort();
let differing = 0;
for (const file of files) {
  const was = forkLines(file, oldBase, before);
  const is = forkLines(file, newBase);
  const gone = without(was, is);
  const came = without(is, was);
  if (!gone.length && !came.length) continue;
  differing++;
  console.log(`\n## ${file}`);
  for (const line of gone) console.log(`  no longer: ${line.slice(0, 200)}`);
  for (const line of came) console.log(`  now:       ${line.slice(0, 200)}`);
}
console.log(
  `\nnvk-listed-diff: ${differing} of ${files.length} listed files changed by the fork differ from before the merge.`,
);
if (differing) process.exitCode = 1;
