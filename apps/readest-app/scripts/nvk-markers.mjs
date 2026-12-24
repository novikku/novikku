#!/usr/bin/env node
// `pnpm nvk:markers`: every change Novikku makes inside a file that exists in
// Readest is marked (root AGENTS.md, "Changes inside Readest's files").
//
// Compares the working tree with the Readest commit it is based on, and fails on:
// - a marker without its pair, or a pair in two styles;
// - a changed line outside a marker, unless only the app's name differs or it is
//   an import;
// - a changed file that can't hold a marker (JSON always, plain text when more
//   than the name differs), and a deleted text file, unless
//   docs/novikku/upstream-services.md lists it in section 6.
//
// It can't tell whether a marker is as narrow as it could be, whether a listed
// JSON file changed again since it was listed, or whether the code a marker
// replaced was kept as a comment. Images and other binaries are not checked.
//
// Options: `--repo <dir>` and `--base <commit>`, both for the tests.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = 'apps/readest-app';
const LIST = 'docs/novikku/upstream-services.md';
const RECORD = `${APP}/src/novikku/upstream.json`;

const option = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const repo = path.resolve(
  option('--repo') ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'),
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
    console.warn(
      `nvk:markers: comparing with ${base}, but ${RECORD} records ${recorded}, which CI compares with.`,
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
const MARKERS = [
  { style: '//', open: /^[()?: ]*\/\/ NVK -->$/, close: /^\/\/ NVK <--$/ },
  { style: '//', open: /^\{?\/\* NVK --> \*\/\}?$/, close: /^\{?\/\* NVK <-- \*\/\}?$/ },
  { style: '#', open: /^# NVK -->$/, close: /^# NVK <--$/ },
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

const IMPORT = /^(\/\/ )?(import\b(?!\s*\()|(pub )?use [\w:]+|#import |@import )/;
/** The line numbers (from 1) of import statements, which need no marker, switched off or not. */
const readImports = (lines) => {
  const found = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (!IMPORT.test(lines[i])) continue;
    found.add(i + 1);
    // A list of names over several lines ends at the line with the closing brace.
    if (!/\{[^}]*$/.test(lines[i])) continue;
    const end = lines.findIndex((line, index) => index > i && /^\}/.test(line));
    while (i < end) found.add(++i + 1);
  }
  return found;
};

// The app IDs (readest-lite's too), as a folder or D-Bus path, then the bare name.
const NAME =
  /com([._-])bilingify\1readest(-lite(?![a-z]))?|app[._-]novikku(\.lite(?![a-z]))?|(?<=[/"'])(com\/bilingify\/readest|app\/novikku)|readest|novikku/gi;
// White space and trailing commas go too: a formatter rewraps a line when the name changes length.
const withoutName = (text) =>
  text.replace(NAME, '\u00a7').replace(/\s+/g, '').replace(/,(?=[)\]}])/g, '');

const REGION = 'NVK region';
/**
 * What a check for markers compares: `[text, line number][]` without import
 * statements and empty lines, each marker and what is inside it as one entry.
 */
const readLines = (lines, inside = new Set()) => {
  const imports = readImports(lines);
  const entries = [];
  lines.forEach((text, index) => {
    const number = index + 1;
    if (inside.has(number)) {
      if (entries.at(-1)?.[0] !== REGION || !inside.has(number - 1)) entries.push([REGION, number]);
    } else if (text.trim() && !imports.has(number)) entries.push([withoutName(text), number]);
  });
  return entries;
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nvk-markers-'));
process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));

/** The hunks between two `readLines` results, as `{ removed, added, at }` with entries. */
const diffLines = (before, current) => {
  const text = (entries) => entries.map(([line]) => `${line}\n`).join('');
  if (text(before) === text(current)) return [];
  const files = ['before', 'current'].map((name) => path.join(scratch, name));
  fs.writeFileSync(files[0], text(before));
  fs.writeFileSync(files[1], text(current));
  const args = ['diff', '--no-index', '--no-color', '--no-ext-diff', '-U0', ...files];
  const { status, stdout } = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (status !== 1) stop(`git diff failed (${status}).`); // 1 is "they differ"
  return [...stdout.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((header) => {
    const [oldStart, oldCount, newStart, newCount] = header.slice(1).map((n) => Number(n ?? 1));
    // An empty side is given as the line before it.
    const from = (start, count) => (count ? start - 1 : start);
    return {
      removed: before.slice(from(oldStart, oldCount), from(oldStart, oldCount) + oldCount),
      added: current.slice(from(newStart, newCount), from(newStart, newCount) + newCount),
      at: (current[from(newStart, newCount)] ?? current.at(-1))?.[1] ?? 1,
    };
  });
};

/** The line of the hunk that needs a marker and has none, if any. */
const unmarkedLine = ({ removed, added, at }) => {
  const outside = added.filter(([text]) => text !== REGION);
  // The formatter may have rewrapped a line: compare without the line breaks.
  const joined = (entries) => withoutName(entries.map(([text]) => text).join(''));
  const old = joined(removed);
  if (added.length === outside.length)
    return joined(outside) === old ? undefined : (outside[0]?.[1] ?? at);
  // Beside a marker: what is left of the old lines, in their order.
  let from = 0;
  for (const [text, number] of outside) {
    const found = old.indexOf(text, from);
    if (found < 0) return number;
    from = found + text.length;
  }
  return undefined;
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

const raw = git('diff', '--raw', '-z', '--abbrev=40', '-M', '--ignore-submodules', base).split('\0');
const changes = [];
for (let i = 0; i < raw.length - 1; ) {
  const [, , id, , status] = raw[i++].split(' ');
  const oldFile = raw[i++];
  const file = /^[RC]/.test(status) ? raw[i++] : oldFile;
  if (status !== 'A') changes.push({ id, status, file });
}
const objects = changes.length ? readObjects(changes.map(({ id }) => id)) : new Map();

for (const { id, status, file } of changes) {
  const old = objects.get(id);
  if (old.includes('\0')) continue; // binary
  checked++;
  if (status === 'D') {
    if (!isListed(file)) report(file, 0, `is deleted. Keep it, or list it in ${LIST} section 6.`);
    continue;
  }
  const before = old.split('\n');
  const current = fs.readFileSync(path.join(repo, file), 'utf8').split('\n');
  const { inside, errors } = readMarkers(current);
  for (const [line, message] of errors) report(file, line, message);

  if (file.endsWith('.json')) {
    if (!isListed(file)) report(file, 0, `is JSON: list the change in ${LIST} section 6.`);
    continue;
  }
  if (isListed(file)) continue;
  for (const hunk of diffLines(readLines(before), readLines(current, inside))) {
    const line = unmarkedLine(hunk);
    if (line) report(file, line, 'is changed outside an NVK marker.');
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  stop(`${problems.length} problem(s). The rules are in AGENTS.md, "Changes inside Readest's files".`);
}
console.log(`nvk:markers: ${checked} changed Readest files checked against ${base.slice(0, 9)}, all marked.`);
