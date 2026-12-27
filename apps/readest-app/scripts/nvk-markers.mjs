#!/usr/bin/env node
// `pnpm nvk:markers`: every change Novikku makes inside a file that exists in
// Readest is marked (root AGENTS.md, "Changes inside Readest's files").
//
// Compares the working tree with the Readest commit it is based on, and fails on:
// - a marker without its pair, a pair in two styles, or a style that is no comment
//   in that type of file, and a comment inside one that ends in `--!>`;
// - a changed line outside a marker, unless only the app's name differs or it is
//   an import that brings in names;
// - a line of Readest that a marker replaced without keeping it as a comment
//   (prose files aside);
// - a changed file that can't hold a marker (JSON always, plain text and lock files
//   when more than the name differs), a deleted or moved file, a link in place of
//   a file, and a submodule that is gone or at another commit.
// docs/novikku/upstream-services.md section 6 lists the exceptions to the last two.
//
// A listed file passes those checks, so src/novikku/listed-fingerprints.json holds
// a fingerprint of what the fork changed in each one. It fails on a listed file
// that differs from Readest's with no fingerprint or another one, and on a
// fingerprint without such a file. `--write` rewrites them: run it on purpose,
// after an edit to a listed file, and commit the result with that edit. The
// "version" of a package.json is left out: version.test.ts guards the number.
// Of branches that edit listed files, whoever merges one after another runs
// `--write` on the merged tree.
//
// It can't tell whether a marker is as narrow as it could be. Images, other
// binaries (in listed files too), empty lines and, where braces give the
// structure, indentation are not checked.
//
// Options: `--write`, and `--repo <dir>` and `--base <commit>` for the tests.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP, LIST, listedPatterns, PRINTS, RECORD, withoutName } from './nvk-fork.mjs';

const option = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
// A git hook exports GIT_DIR and friends. In a linked worktree they make git take
// the current folder for the root of the repository.
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];

// The checkout it is run in, which need not be the one this script is from.
const repo = path.resolve(
  option('--repo') ??
    execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(),
);
const git = (...args) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const tryGit = (...args) => {
  try {
    return git(...args).trim();
  } catch {
    return '';
  }
};
const stop = (message) => {
  console.error(`nvk:markers: ${message}`);
  process.exit(1);
};

// The Readest commit merged last. A CI checkout has no Readest remote and no
// history: it fetches the recorded commit.
const findBase = () => {
  const recorded = JSON.parse(fs.readFileSync(path.join(repo, RECORD), 'utf8')).commit;
  if (!tryGit('rev-parse', '--verify', '--quiet', `${recorded}^{commit}`)) {
    stop(`Readest's commit ${recorded} is not here. Run: git fetch --depth=1 origin ${recorded}`);
  }
  const upstream = 'refs/remotes/upstream/main';
  const merged = tryGit('merge-base', 'HEAD', upstream);
  const isAncestor = (commit, of) =>
    spawnSync('git', ['merge-base', '--is-ancestor', commit, of], { cwd: repo }).status === 0;
  // The local upstream/main may be from before the last merge, and so older.
  // Some of Readest's releases are tagged on a branch that main never gets.
  const isKnown = () =>
    isAncestor(recorded, upstream) ||
    isAncestor(upstream, recorded) ||
    tryGit('for-each-ref', '--contains', recorded, 'refs/upstream-tags') !== '';
  // Ours from before the record existed have our app ID.
  const isOurs =
    tryGit('ls-tree', recorded, RECORD) ||
    tryGit('show', `${recorded}:${APP}/src-tauri/tauri.conf.json`).includes('app.novikku');
  if (isOurs || (merged && !isKnown())) {
    stop(`${recorded} is not a commit of Readest. Correct ${RECORD}.`);
  }
  const isStale = () => isAncestor(recorded, 'HEAD') && isAncestor(merged, recorded);
  if (merged && merged !== recorded && !isStale()) {
    stop(
      `the last Readest commit merged here is ${merged}, but the record says ${recorded}. ` +
        `Update ${RECORD}: CI compares with the commit it names.`,
    );
  }
  return recorded;
};

// Alone on its line, except for the punctuation that the formatter leaves before a
// `//` in the middle of an expression. `//` and `/* */` may pair up: JSX needs the
// second, and the first where the expression inside its braces has begun.
const EXPRESSION = '[()?: ]*';
const MARKERS = [
  {
    style: '//',
    open: new RegExp(`^${EXPRESSION}// NVK -->$`),
    close: new RegExp(`^${EXPRESSION}// NVK <--$`),
  },
  { style: '/* */', open: /^\{?\/\* NVK --> \*\/\}?$/, close: /^\{?\/\* NVK <-- \*\/\}?$/ },
  { style: '#', open: /^# NVK -->$/, close: /^# NVK <--$/ },
  { style: '--', open: /^-- NVK -->$/, close: /^-- NVK <--$/ },
  { style: '<!-- -->', open: /^<!-- NVK -->$/, close: /^<!-- \/NVK -->$/ },
];
const CODE = ['//', '/* */'];
// The table in AGENTS.md. Any style goes in a type that isn't here.
const STYLES = [
  [/\.([cm]?[jt]sx?|rs|kt|kts|java|swift)$/, CODE],
  [/\.css$/, ['/* */']],
  [/(\.(ya?ml|toml|sh|py|nix|nsh)|(^|\/)\.(env|gitignore)[^/]*)$/, ['#']],
  [/\.(lua|sql)$/, ['--']],
  [/\.(xml|html|plist|entitlements)$/, ['<!-- -->']],
  [/\.md$/, ['<!-- -->']],
];

/** The line numbers (from 1) inside markers, the marker lines included, and what is unbalanced. */
const readMarkers = (lines, file) => {
  const allowed = STYLES.find(([type]) => type.test(file))?.[1];
  const inside = new Set();
  const errors = [];
  let open;
  let fenced = false; // in a code block of a Markdown file, with that code's comments
  lines.forEach((raw, index) => {
    const line = raw.trim();
    const number = index + 1;
    const opens = MARKERS.find((marker) => marker.open.test(line));
    const closes = MARKERS.find((marker) => marker.close.test(line));
    if (file.endsWith('.md') && line.startsWith('```')) fenced = !fenced;
    const style = (opens ?? closes)?.style;
    if (style && allowed && !allowed.includes(style) && !fenced)
      errors.push([number, `has a ${style} marker, which is no comment in this file.`]);
    if (opens) {
      if (open) errors.push([number, `opens a marker inside the one from line ${open.number}`]);
      open = { style: opens.style, number };
    } else if (closes) {
      if (!open) errors.push([number, 'closes a marker that was never opened']);
      else if (open.style !== closes.style && ![open, closes].every((m) => CODE.includes(m.style)))
        errors.push([number, `closes the marker from line ${open.number} in another style`]);
      else for (let i = open.number; i <= number; i++) inside.add(i);
      open = undefined;
    }
  });
  if (open) errors.push([open.number, 'opens a marker that is never closed']);
  // What follows is live in a browser, and still in the comment for XML and Markdown.
  if ((allowed ?? ['<!-- -->']).includes('<!-- -->'))
    for (const number of inside)
      if (lines[number - 1].includes('--!>'))
        errors.push([
          number,
          'ends a comment with "--!>", which only browsers read as an end. Use "-->".',
        ]);
  return { inside, errors };
};

// By file type. An import without names (`import './a'`) runs something: it is a
// change like any other, and so is `import.meta`.
const JS_IMPORT =
  /^import\b(?!\s*[(.'"])[^;]*;?$|^\/\/ import [^;]* from (['"])[^'"]+\1;$/;
const IMPORTS = [
  [/\.[cm]?[jt]sx?$/, JS_IMPORT],
  [/\.rs$/, /^(\/\/ )?(pub )?use [\w:]+[^;]*;?$/],
  [/\.(kt|kts|java|swift)$/, /^import [\w.* ]+;?$/],
  [/\.(m|mm|h)$/, /^#import ["<]/],
];
/** The line numbers (from 1) of import statements, which need no marker, switched off or not. */
const readImports = (lines, file) => {
  const found = new Set();
  const statement = IMPORTS.find(([type]) => type.test(file))?.[1];
  if (!statement) return found;
  for (let i = 0; i < lines.length; i++) {
    if (!statement.test(lines[i])) continue;
    found.add(i + 1);
    // A list of names over several lines ends at the line with the closing brace.
    if (!/\{[^}]*$/.test(lines[i])) continue;
    const end = lines.findIndex((line, index) => index > i && /^\}/.test(line));
    while (i < end) found.add(++i + 1);
    // Only the end of the import: a statement after it is not part of it.
    if (end > 0 && !/^\}( from (['"])[^'"]+\2)?;?$/.test(lines[end])) found.delete(end + 1);
  }
  return found;
};

const hasName = (lines) => lines.some(({ key }) => key.includes('\u00a7'));

// Indentation means nothing in these, and a formatter may wrap a line elsewhere
// when the name changes length.
const BRACES = /\.([cm]?[jt]sx?|rs|kt|kts|java|swift|css)$/;
/** Lines as one text without the breaks, for a comparison of two ways to wrap them. */
const unwrapped = (lines) =>
  lines
    // A line comment ends with its line, so that break stays.
    .map(({ key }) => (/(^|[^:])\/\//.test(key) ? `${key}\0` : key))
    .join('\n')
    .replace(/(['"`])(?:\\.|(?!\1).)*\1|\s+/g, (match) => (match.trim() ? match : ''))
    .replace(/,(?=[)\]}])/g, '');

// Plain text, and what a tool writes again without the comments.
const NO_COMMENTS = /(\.(txt|sha256|lock)|(^|\/)pnpm-lock\.yaml)$/;
const PROSE = /\.(md|txt)$/;
/** A line without its comment signs, to find one that is kept as a comment. */
const uncommented = (text) =>
  withoutName(text)
    .replace(/^(\s*(\{?\/\*+|\/\/+|#+|--|<!--|\*(?!\/)))*/, '')
    .replace(/(\*\/\}?|--!?>)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
/** Whether `part` is in `text`, but not as `size = 1` is in `size = 12`. */
const contains = (text, part) => {
  const cut = (edge) => /^\w\w$/.test(text.slice(edge - 1, edge + 1));
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1))
    if (!cut(at) && !cut(at + part.length)) return true;
  return false;
};
/**
 * The lines of Readest's that are no longer in the marked lines that replace
 * them. In code, one may be part of a longer line, such as behind a guard of
 * ours, and wrapped in another way.
 */
const findDropped = (removed, marked, file) => {
  const old = removed.map(({ text }) => uncommented(text));
  const lines = marked.map(uncommented);
  // GitHub fills in an expression in a comment of a `run:` script too, so there a
  // kept line may have a placeholder for it.
  const withoutSecrets = (line) => line.replace(/\$\{\{.*?\}\}/g, '<secret>');
  if (!BRACES.test(file))
    return removed.filter(
      (_, i) => !lines.includes(old[i]) && !lines.includes(withoutSecrets(old[i])),
    );
  const asOne = (texts) => unwrapped(texts.map((key) => ({ key })));
  const wrapped = asOne(lines);
  if (contains(wrapped, asOne(old))) return [];
  const all = lines.join(' ');
  return removed.filter((_, i) => !contains(all, old[i]) && !contains(wrapped, asOne([old[i]])));
};

const REGION = 'NVK region';
/**
 * What a check for markers compares: `{ key, number, text }[]` without import
 * statements and empty lines, each marker and what is inside it as one entry.
 * `before` has the lines of Readest's version when `lines` are ours.
 */
const readLines = (lines, file, inside = new Set(), before = []) => {
  const imports = readImports(lines, file);
  const known = new Set(before.map(({ key }) => key));
  const entries = [];
  lines.forEach((text, index) => {
    const number = index + 1;
    if (inside.has(number)) {
      if (entries.at(-1)?.key !== REGION || !inside.has(number - 1))
        entries.push({ key: REGION, number, text: [] });
      entries.at(-1).text.push(text);
    } else if (text.trim() && !imports.has(number)) {
      const key = withoutName(BRACES.test(file) ? text.trimStart() : text);
      // The formatter turns `: rest` after a marker into `: // NVK <--` and `rest`.
      const prefix = inside.has(number - 1) ? /^\s*([()?: ]+)\/\//.exec(lines[index - 1])?.[1] : '';
      const whole = `${prefix?.trim()} ${key}`;
      entries.push({ key: prefix && known.has(whole) ? whole : key, number, text });
    }
  });
  return entries;
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nvk-markers-'));
process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));

/** `git diff` of two texts, with `context` lines around each change. */
const diffTexts = (before, current, context) => {
  const files = ['before', 'current'].map((name) => path.join(scratch, name));
  fs.writeFileSync(files[0], before);
  fs.writeFileSync(files[1], current);
  // `--text`: one NUL would make git say no more than that the files differ. The
  // rest overrides settings of a developer's that would give another diff.
  const args = ['diff', '--no-index', '--text', '--no-color', '--no-ext-diff', '--no-textconv'];
  args.push('--diff-algorithm=myers', '--no-indent-heuristic', '--inter-hunk-context=0');
  const pinned = ['-c', 'diff.suppressBlankEmpty=false'];
  const { stdout } = spawnSync('git', [...pinned, ...args, `-U${context}`, ...files], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  return stdout ?? '';
};

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
/**
 * What the fork changed in a listed file: the unified diff from Readest's text,
 * without the line numbers, so that Readest's changes further than three lines
 * from ours leave it as it is. The same lines can be in two places, so each hunk
 * also says which occurrence of its old lines in Readest's text it is at.
 */
const fingerprint = (kind, before, current) => {
  const diff = diffTexts(before, current, 3);
  const lines = before.split('\n');
  const hunks = diff
    .slice(diff.search(/^@@/m) >>> 0)
    .replace(/^@@ -(\d+)(?:,(\d+))? .*$/gm, (_, start, count = '1') => {
      const length = Number(count);
      // An empty side is given as the line before it.
      const at = length ? start - 1 : Number(start);
      const old = lines.slice(at, at + length).join('\n');
      let earlier = 0;
      for (let i = 0; i < at; i++) if (lines.slice(i, i + length).join('\n') === old) earlier++;
      return `@@ ${earlier}`;
    });
  return hash(`${kind}\n${hunks}`);
};

/** A listed file's text as its fingerprint sees it. */
const comparable = (file, text) => {
  const unix = text.replaceAll('\r\n', '\n');
  if (path.basename(file) !== 'package.json') return unix;
  return unix.replace(/^(\s*"version":\s*)"[^"]*"/gm, '$1""');
};

/** The hunks between two `readLines` results, as `{ removed, added, at }` with entries. */
const diffLines = (before, current) => {
  const text = (entries) => entries.map(({ key }) => `${key}\n`).join('');
  if (text(before) === text(current)) return [];
  const stdout = diffTexts(text(before), text(current), 0);
  const headers = [...stdout.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)];
  if (!headers.length) stop('git diff printed no changes for two texts that differ.');
  return headers.map((header) => {
    const [oldStart, oldCount, newStart, newCount] = header.slice(1).map((n) => Number(n ?? 1));
    // An empty side is given as the line before it.
    const from = (start, count) => (count ? start - 1 : start);
    return {
      removed: before.slice(from(oldStart, oldCount), from(oldStart, oldCount) + oldCount),
      added: current.slice(from(newStart, newCount), from(newStart, newCount) + newCount),
      at: (current[from(newStart, newCount)] ?? current.at(-1))?.number ?? 1,
    };
  });
};

/** What is wrong with a hunk, as `[line, message][]`. */
const checkHunk = ({ removed, added, at }, file) => {
  const regions = added.filter(({ key }) => key === REGION);
  const outside = added.filter(({ key }) => key !== REGION);
  if (!regions.length) {
    const rewrapped =
      BRACES.test(file) &&
      removed.length !== outside.length &&
      hasName(removed) &&
      unwrapped(removed) === unwrapped(outside);
    return rewrapped ? [] : [[outside[0]?.number ?? at, 'is changed outside an NVK marker.']];
  }
  if (outside.length) return [[outside[0].number, 'is changed outside an NVK marker.']];
  if (PROSE.test(file) || isListed(file)) return [];
  const marked = regions.flatMap(({ text }) => text);
  return findDropped(removed, marked, file).map(({ text }) => [
    regions[0].number,
    `has a marker that drops "${text.trim()}". Keep that line as a comment.`,
  ]);
};

/** Files listed in section 6, as patterns from the repository root. */
const readList = () => {
  const file = path.join(repo, LIST);
  return fs.existsSync(file) ? listedPatterns(fs.readFileSync(file, 'utf8')) : [];
};

const base = option('--base') ?? findBase();
const listed = readList();
const isListed = (file) => listed.some((pattern) => pattern.test(file));
const problems = [];
const prints = {}; // the fingerprint of each listed file that differs
const report = (file, line, message) => problems.push(`${file}${line ? `:${line}` : ''} ${message}`);
let checked = 0;

// The files as Readest has them, by the object ids in `git diff --raw`, in one call.
const readObjects = (ids) => {
  const out = execFileSync('git', ['cat-file', '--batch'], {
    cwd: repo,
    input: ids.join('\n'),
    maxBuffer: 1 << 30,
  });
  const texts = new Map();
  for (let at = 0; at < out.length; ) {
    const end = out.indexOf('\n', at);
    const [id, , size] = out.toString('utf8', at, end).split(' ');
    texts.set(id, out.toString('utf8', end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  return texts;
};

// The commits in the index, not those checked out: an old checkout is no change of ours.
const pointers = git('diff', '--cached', '--raw', '--abbrev=40', '--ignore-submodules=dirty', base);
for (const [, id, status, file] of pointers.matchAll(
  /^:(?:160000 \d+|\d+ 160000) \w+ (\w+) ([A-Z])\d*\t(.*)$/gm,
)) {
  if (status === 'A') continue; // one that only this fork has
  if (isListed(file)) {
    prints[file] = hash(`submodule ${id}`);
    continue;
  }
  if (status === 'M')
    report(file, 0, `is a submodule at another commit. List it in ${LIST} section 6.`);
  else
    report(file, 0, `is a submodule that is gone. Put it back, or list it in ${LIST} section 6.`);
}

const raw = git('diff', '--raw', '-z', '--abbrev=40', '-M', '--ignore-submodules', base).split('\0');
const changes = [];
for (let i = 0; i < raw.length - 1; ) {
  const [oldMode, mode, id, , status] = raw[i++].split(' ');
  const oldFile = raw[i++];
  const file = /^[RC]/.test(status) ? raw[i++] : oldFile;
  if (status === 'A' || oldMode === ':160000' || mode === '160000') continue;
  const isLink = oldMode === ':120000' || mode === '120000';
  changes.push({ id, status, file, oldFile, isLink, isLinkNow: mode === '120000' });
}
const objects = changes.length ? readObjects(changes.map(({ id }) => id)) : new Map();

for (const { id, status, file, oldFile, isLink, isLinkNow } of changes) {
  const old = objects.get(id);
  if (old.includes('\0')) continue; // binary
  checked++;
  if (isListed(file) || isListed(oldFile)) {
    const at = path.join(repo, file);
    let current = '';
    if (status !== 'D') current = isLinkNow ? fs.readlinkSync(at) : fs.readFileSync(at, 'utf8');
    const theirs = comparable(oldFile, old);
    current = comparable(file, current);
    // A change of the file mode or of a version alone is no difference.
    const moved = file === oldFile ? '' : `from ${oldFile}`;
    if (status === 'D' || moved || isLink || current !== theirs)
      prints[file] = fingerprint(`${status === 'D' ? 'deleted' : isLinkNow ? 'link' : ''} ${moved}`, theirs, current);
  }
  if (status === 'D') {
    if (!isListed(file)) report(file, 0, `is deleted. Keep it, or list it in ${LIST} section 6.`);
    continue;
  }
  if (withoutName(file) !== withoutName(oldFile) && !isListed(file) && !isListed(oldFile))
    report(file, 0, `is moved from ${oldFile}. Move it back, or list it in ${LIST} section 6.`);
  if (isLink) {
    if (!status.startsWith('R') && !isListed(file))
      report(file, 0, `is a link now, or no longer the same one. List it in ${LIST} section 6.`);
    continue;
  }
  const before = old.split('\n');
  const current = fs.readFileSync(path.join(repo, file), 'utf8').split('\n');
  const { inside, errors } = readMarkers(current, file);
  for (const [line, message] of errors) report(file, line, message);

  if (file.endsWith('.json')) {
    if (!isListed(file)) report(file, 0, `is JSON: list the change in ${LIST} section 6.`);
    continue;
  }
  if (NO_COMMENTS.test(file) && isListed(file)) continue;
  const theirs = readLines(before, file);
  for (const hunk of diffLines(theirs, readLines(current, file, inside, theirs))) {
    for (const problem of checkHunk(hunk, file)) report(file, ...problem);
  }
}

const printsFile = path.join(repo, PRINTS);
const readPrints = () => {
  if (!fs.existsSync(printsFile)) return {};
  try {
    const recorded = JSON.parse(fs.readFileSync(printsFile, 'utf8'));
    if (recorded && typeof recorded === 'object') return recorded;
  } catch {
    // Said below. Most likely the markers of a merge conflict are in it.
  }
  return stop(`${PRINTS} cannot be read; resolve it and run \`pnpm nvk:markers --write\``);
};
if (process.argv.includes('--write')) {
  const sorted = Object.fromEntries(Object.keys(prints).sort().map((file) => [file, prints[file]]));
  fs.mkdirSync(path.dirname(printsFile), { recursive: true });
  fs.writeFileSync(printsFile, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`nvk:markers: wrote ${Object.keys(sorted).length} fingerprints to ${PRINTS}.`);
} else {
  const recorded = readPrints();
  const then = `run \`pnpm nvk:markers --write\` and commit ${PRINTS} with your change.`;
  for (const file of [...new Set([...Object.keys(prints), ...Object.keys(recorded)])].sort()) {
    if (!(file in recorded))
      report(file, 0, `is listed in ${LIST} section 6 and has no fingerprint. Check our change and its row, then ${then}`);
    else if (!(file in prints))
      report(file, 0, `has a fingerprint, but is not a listed file that differs from Readest's. If that is meant, ${then}`);
    else if (prints[file] !== recorded[file])
      report(file, 0, `has changed since its fingerprint was recorded. If that is meant, check its row in ${LIST} section 6, then ${then}`);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  stop(`${problems.length} problem(s). The rules are in AGENTS.md, "Changes inside Readest's files".`);
}
console.log(`nvk:markers: ${checked} changed Readest files checked against ${base.slice(0, 9)}, all marked.`);
