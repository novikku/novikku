#!/usr/bin/env node
// `pnpm nvk:markers`: every change Novikku makes inside a file that exists in
// Readest is marked (root AGENTS.md, "Changes inside Readest's files").
//
// Compares the working tree with the Readest commit it is based on, and fails on:
// - a marker without its pair, or a pair in two styles;
// - a changed line outside a marker, unless only the app's name differs or it is
//   an import that brings in names;
// - a line of Readest that a marker replaced without keeping it as a comment
//   (prose files aside);
// - a changed file that can't hold a marker (JSON always, plain text when more
//   than the name differs), a deleted or moved file, and a submodule at another
//   commit.
// docs/novikku/upstream-services.md section 6 lists the exceptions to the last two.
//
// It can't tell whether a marker is as narrow as it could be, or whether a listed
// JSON file changed again since it was listed. Images, other binaries, empty
// lines and, where braces give the structure, indentation are not checked.
//
// Options: `--repo <dir>` and `--base <commit>`, both for the tests.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP = 'apps/readest-app';
const LIST = 'docs/novikku/upstream-services.md';
const RECORD = `${APP}/src/novikku/upstream.json`;

const option = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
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

// A CI checkout has no Readest remote and no history: it fetches the recorded commit.
const findBase = () => {
  const recorded = JSON.parse(fs.readFileSync(path.join(repo, RECORD), 'utf8')).commit;
  const base = tryGit('merge-base', 'HEAD', 'refs/remotes/upstream/main') || recorded;
  if (base !== recorded) {
    stop(
      `the last Readest commit merged here is ${base}, but the record says ${recorded}. ` +
        `Update ${RECORD}: CI compares with the commit it names.`,
    );
  }
  if (!tryGit('rev-parse', '--verify', '--quiet', `${base}^{commit}`)) {
    stop(`Readest's commit ${base} is not here. Run: git fetch --depth=1 origin ${base}`);
  }
  return base;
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
  { style: '//', open: /^\{?\/\* NVK --> \*\/\}?$/, close: /^\{?\/\* NVK <-- \*\/\}?$/ },
  { style: '#', open: /^# NVK -->$/, close: /^# NVK <--$/ },
  { style: '--', open: /^-- NVK -->$/, close: /^-- NVK <--$/ },
  { style: '<!-- -->', open: /^<!-- NVK -->$/, close: /^<!-- \/NVK -->$/ },
];

/** The line numbers (from 1) inside markers, the marker lines included, and what is unbalanced. */
const readMarkers = (lines) => {
  const inside = new Set();
  const errors = [];
  let open;
  lines.forEach((raw, index) => {
    const line = raw.trim();
    const number = index + 1;
    const opens = MARKERS.find((marker) => marker.open.test(line));
    const closes = MARKERS.find((marker) => marker.close.test(line));
    if (opens) {
      if (open) errors.push([number, `opens a marker inside the one from line ${open.number}`]);
      open = { style: opens.style, number };
    } else if (closes) {
      if (!open) errors.push([number, 'closes a marker that was never opened']);
      else if (open.style !== closes.style)
        errors.push([number, `closes the marker from line ${open.number} in another style`]);
      else for (let i = open.number; i <= number; i++) inside.add(i);
      open = undefined;
    }
  });
  if (open) errors.push([open.number, 'opens a marker that is never closed']);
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
  }
  return found;
};

// The app IDs (readest-lite's too), as a folder or D-Bus path, then the bare name.
// Not a host of Readest's: another address is another server.
const NAME =
  /com([._-])bilingify\1readest(-lite(?![a-z]))?|app[._-]novikku(\.lite(?![a-z]))?|(?<=[/"'])(com\/bilingify\/readest|app\/novikku)|(readest|novikku)(?!\.com\b)/gi;
const withoutName = (text) => text.replace(NAME, '\u00a7');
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

const NO_COMMENTS = /\.(txt|sha256)$/;
const PROSE = /\.(md|txt)$/;
/** A line without its comment signs, to find one that is kept as a comment. */
const uncommented = (text) =>
  withoutName(text)
    .replace(/^(\s*(\{?\/\*+|\/\/+|#+|--|<!--|\*(?!\/)))*/, '')
    .replace(/(\*\/\}?|-->)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
/**
 * Whether a line of Readest's is still in the marked lines that replace it: on a
 * line of its own or, in code, as part of one, such as behind a guard of ours.
 */
const isKept = (text, marked, file) => {
  const old = uncommented(text);
  const lines = marked.map(uncommented);
  if (lines.includes(old)) return true;
  if (!BRACES.test(file)) return false;
  const all = lines.join(' ');
  // Not `size = 1` in `size = 12`.
  for (let at = all.indexOf(old); at >= 0; at = all.indexOf(old, at + 1)) {
    const cut = (edge) => /^\w\w$/.test(all.slice(edge - 1, edge + 1));
    if (!cut(at) && !cut(at + old.length)) return true;
  }
  return false;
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

/** The hunks between two `readLines` results, as `{ removed, added, at }` with entries. */
const diffLines = (before, current) => {
  const text = (entries) => entries.map(({ key }) => `${key}\n`).join('');
  if (text(before) === text(current)) return [];
  const files = ['before', 'current'].map((name) => path.join(scratch, name));
  fs.writeFileSync(files[0], text(before));
  fs.writeFileSync(files[1], text(current));
  // `--text`: one NUL would make git say no more than that the files differ.
  const args = ['diff', '--no-index', '--text', '--no-color', '--no-ext-diff', '-U0', ...files];
  const { stdout } = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  const headers = [...(stdout ?? '').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)];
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

/** What is wrong with a hunk, as `[line, message]`, if anything. */
const checkHunk = ({ removed, added, at }, file) => {
  const regions = added.filter(({ key }) => key === REGION);
  const outside = added.filter(({ key }) => key !== REGION);
  if (!regions.length) {
    const rewrapped =
      BRACES.test(file) &&
      removed.length !== outside.length &&
      hasName(removed) &&
      hasName(outside) &&
      unwrapped(removed) === unwrapped(outside);
    return rewrapped ? undefined : [outside[0]?.number ?? at, 'is changed outside an NVK marker.'];
  }
  if (outside.length) return [outside[0].number, 'is changed outside an NVK marker.'];
  if (PROSE.test(file) || isListed(file)) return undefined;
  const marked = regions.flatMap(({ text }) => text);
  const dropped = removed.find(({ text }) => !isKept(text, marked, file));
  if (!dropped) return undefined;
  const line = dropped.text.trim();
  return [regions[0].number, `has a marker that drops "${line}". Keep that line as a comment.`];
};

/** Files listed in section 6, as patterns from the repository root. */
const readList = () => {
  const file = path.join(repo, LIST);
  if (!fs.existsSync(file)) return [];
  const sections = fs.readFileSync(file, 'utf8').split(/^(?=## )/m);
  const section = sections.find((text) => text.startsWith('## 6.'));
  return [...(section ?? '').matchAll(/^\| `([^`]+)`/gm)].map(([, name]) => {
    const pattern = name.startsWith('/') ? name.slice(1) : `${APP}/${name}`;
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*');
    return new RegExp(`^${escaped}$`);
  });
};

const base = option('--base') ?? findBase();
const listed = readList();
const isListed = (file) => listed.some((pattern) => pattern.test(file));
const problems = [];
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
for (const [, file] of pointers.matchAll(/^:160000 160000 .*\t(.*)$/gm)) {
  if (!isListed(file))
    report(file, 0, `is a submodule at another commit. List it in ${LIST} section 6.`);
}

const raw = git('diff', '--raw', '-z', '--abbrev=40', '-M', '--ignore-submodules', base).split('\0');
const changes = [];
for (let i = 0; i < raw.length - 1; ) {
  const [, , id, , status] = raw[i++].split(' ');
  const oldFile = raw[i++];
  const file = /^[RC]/.test(status) ? raw[i++] : oldFile;
  if (status !== 'A') changes.push({ id, status, file, oldFile });
}
const objects = changes.length ? readObjects(changes.map(({ id }) => id)) : new Map();

for (const { id, status, file, oldFile } of changes) {
  const old = objects.get(id);
  if (old.includes('\0')) continue; // binary
  checked++;
  if (status === 'D') {
    if (!isListed(file)) report(file, 0, `is deleted. Keep it, or list it in ${LIST} section 6.`);
    continue;
  }
  if (withoutName(file) !== withoutName(oldFile) && !isListed(file) && !isListed(oldFile))
    report(file, 0, `is moved from ${oldFile}. Move it back, or list it in ${LIST} section 6.`);
  const before = old.split('\n');
  const current = fs.readFileSync(path.join(repo, file), 'utf8').split('\n');
  const { inside, errors } = readMarkers(current);
  for (const [line, message] of errors) report(file, line, message);

  if (file.endsWith('.json')) {
    if (!isListed(file)) report(file, 0, `is JSON: list the change in ${LIST} section 6.`);
    continue;
  }
  if (NO_COMMENTS.test(file) && isListed(file)) continue;
  const theirs = readLines(before, file);
  for (const hunk of diffLines(theirs, readLines(current, file, inside, theirs))) {
    const problem = checkHunk(hunk, file);
    if (problem) report(file, ...problem);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  stop(`${problems.length} problem(s). The rules are in AGENTS.md, "Changes inside Readest's files".`);
}
console.log(`nvk:markers: ${checked} changed Readest files checked against ${base.slice(0, 9)}, all marked.`);
