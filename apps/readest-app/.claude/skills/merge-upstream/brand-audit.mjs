// Finds what a merge from Readest left to rebrand. See SKILL.md beside this file.
//
//   node brand-audit.mjs                what the current or last merge brought in
//   node brand-audit.mjs <ours> <theirs>  the same for any merge, against the working tree
//   node brand-audit.mjs --all          every tracked line, for a full check
//
// Read-only. Exits 1 when a "Must fix" group has entries. "Look at" groups need
// a decision: the rule is "Novikku or Readest" in apps/readest-app/AGENTS.md.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = 'apps/readest-app/';

// Companion projects, vendored code, notes and history keep Readest's name.
// brand-name.test.ts checks the locale files, string by string.
const SKIP =
  /^(apps\/(?!readest-app\/|readest-lite\/)|packages\/|apps\/readest-app\/(\.claude\/(memory|plans|skills\/gstack|skills\/merge-upstream)\/|extensions\/send-to-readest\/|release-notes\.json|public\/locales\/|src\/__tests__\/i18n\/brand-name)|.*(\.lock|pnpm-lock\.yaml)$)/;
const TEST = /__tests__|\.test\.|\/tests?\/|\/e2e\/|src\/test[A-Z/]/;
const NOTES = /^apps\/[^/]+\/(docs\/|([A-Z]+|README)\.md$)|\/(extensions|plugins|data|scripts)\/.*\.md$/;
const PROSE = /\.(md|txt)$/; // where a leading # or * is not a comment
const COMMENT = /^\s*(\/\/|\/\*|\*|#(?!\[)|<!--|--|;|\{\/\*)/;

// Names that stay: what Readest runs, stored data, and code symbols.
const KEEP = new RegExp(
  [
    // Services Readest runs
    String.raw`Readest(?:['’]s)? (?:cloud|Cloud|Voice|accounts?|servers?|Premium|Plus|Pro\b|plans?|browser extension|library, reading)`,
    String.raw`Readest \{\{plan\}\}|Readest['’]s premium`,
    String.raw`(?:Send|[Ss]ign(?:ed)?[ -]in|[Cc]onnect) to Readest`,
    String.raw`private Readest address|trust Readest with|[Ff]ork(?:ed)? (?:of|from) Readest`,
    String.raw`(?:web|node|storage|assets|api|send|tts)\.readest\.com|cdn\.readest\.com/wordlens`,
    String.raw`readest\.com/(?:terms|privacy)[\w-]*`,
    String.raw`readest://auth-callback|readest-(?:onedrive|dropbox|cloud)`,
    // In-app purchase and Apple Services IDs
    String.raw`com\.bilingify\.readest\.(?:monthly|yearly|storage|lifetime|customization|giftcard|signin)[\w.]*`,
    // Stored data
    String.raw`Readest/(?:Books|Images|Fonts)|Readest Lite/`,
    // Code symbols, folders and packages
    String.raw`@readest/|(?<![\w.])com[./]readest[./]\w+|Readest\.xcodeproj|Readest_iOS|ReadestWidget|Theme[._][Rr]eadest|readestlib`,
    String.raw`apps/readest-(?:app|lite)|readest\.koplugin|-p Readest\b|github\.com/readest/(?!readest\b)[\w-]+`,
  ].join('|'),
  'g',
);

const RULES = [
  ['Must fix: merge conflict markers', (s) => /^(<<<<<<<|>>>>>>>) /.test(s)],
  [
    "Must fix: Readest's app ID (Novikku's is app.novikku)",
    (s) => /com[._/]bilingify[._/]readest|bilingify\.readest/.test(s),
  ],
  ["Must fix: Readest's App Store ID", (s) => s.includes('6738622779')],
  [
    "Look at: links to Readest's site, repository or community",
    (s) => /(?<![\w.-])(?:www\.|download\.|cdn\.)?readest\.com|github\.com\/(?:sponsors\/readest|readest\/readest)|ghcr\.io\/readest|(?:reddit\.com\/r|x\.com|discord\.gg)\/\w*readest/i.test(s),
  ],
  ['Look at: readest:// links (the app creates novikku://)', (s) => /readest:\/\//.test(s)],
  ['Look at: the app called Readest', (s) => /(?<![A-Za-z0-9_])Readest(?![A-Za-z0-9])/.test(s)],
  [
    'Look at: lowercase "readest" used as a name',
    (s) => /(?<=['"`\s=:/>|\\]|^)readest(?=['"`\s/.,:;@_<|-]|$)|readestapp|(?<=['"`])Readest(?=[A-Z])/.test(s),
  ],
];
const QUIET = 'Low: comments, tests and developer docs';

/** The group a line belongs to, or null when nothing in it needs a look. */
export function classify(file, text) {
  if (SKIP.test(file)) return null;
  const rest = text.replace(KEEP, '');
  const rule = RULES.find(([, matches]) => matches(rest));
  if (!rule) return null;
  const quiet = TEST.test(file) || NOTES.test(file) || (!PROSE.test(file) && COMMENT.test(text));
  return quiet && !rule[0].includes('markers') ? QUIET : rule[0];
}

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
const tryGit = (...args) => {
  try {
    return git(...args).trim();
  } catch {
    return '';
  }
};

/** Added lines of a -U0 diff as [file, line, text]. */
export function addedLines(diff) {
  const out = [];
  let file = '';
  let line = 0;
  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) file = row.slice(4).replace(/^b\//, '').replace(/\t$/, '');
    else if (row.startsWith('@@')) line = Number(/\+(\d+)/.exec(row)[1]);
    else if (row.startsWith('+')) out.push([file, line++, row.slice(1)]);
  }
  return out;
}

const diff = (...args) =>
  git('-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-color', '-U0', '--ignore-submodules', ...args);

function localeProblems(before) {
  const dir = join(APP, 'public/locales');
  const locales = readdirSync(dir)
    .filter((lang) => lang !== 'en')
    .map((lang) => [lang, JSON.parse(readFileSync(join(dir, lang, 'translation.json'), 'utf8'))]);
  const found = [];
  const all = new Set(locales.flatMap(([, strings]) => Object.keys(strings)));
  // Plural and context forms exist only in the languages that need them.
  const common = (key) =>
    !/_(zero|one|two|few|many|other)$/.test(key) &&
    locales.filter(([, strings]) => key in strings).length > locales.length / 2;
  for (const [lang, strings] of locales) {
    for (const key of all) {
      const value = strings[key];
      if (value === undefined && common(key)) found.push([lang, 'missing', key]);
      else if (value === '__STRING_NOT_TRANSLATED__') found.push([lang, 'untranslated', key]);
      // A name spelled in the language's own script escapes a search for "Readest".
      else if (value && key.includes('Novikku') && !value.includes('Novikku') && before(lang)[key] !== value)
        found.push([lang, `no "Novikku" in "${value}"`, key]);
    }
  }
  // A key renamed in the code but not in the locale files silently shows English.
  for (const file of git('ls-files', `${APP}src`).split('\n')) {
    if (!/\.tsx?$/.test(file) || TEST.test(file) || !existsSync(file)) continue;
    const code = readFileSync(file, 'utf8');
    for (const [, , key] of code.matchAll(/\b_\(\s*(['"`])((?:\\.|(?!\1)[^\\])*?(?:Novikku|Readest)(?:\\.|(?!\1)[^\\])*)\1/g)) {
      const plain = key.replace(/\\(.)/g, '$1');
      if (!all.has(plain) && !all.has(`${plain}_other`)) found.push([file, 'not in the locale files', plain]);
    }
  }
  return found.map(([where, what, key]) => `${where}: ${what}: ${key.slice(0, 90)}`);
}

function main() {
  process.chdir(git('rev-parse', '--show-toplevel').trim());
  const args = process.argv.slice(2);
  const all = args[0] === '--all';
  const merging = tryGit('rev-parse', '-q', '--verify', 'MERGE_HEAD');
  const lastMerge = tryGit('rev-list', '--merges', '-1', 'HEAD');
  const ours = args[1] ? args[0] : merging ? 'HEAD' : `${lastMerge}^1`;
  const theirs = args[1] ?? (merging || `${lastMerge}^2`);

  const groups = new Map([...RULES.map(([name]) => [name, []]), [QUIET, []]]);
  const add = (name, entry) => groups.set(name, [...(groups.get(name) ?? []), entry]);

  const lines = all
    ? tryGit('grep', '-nIiE', 'readest|bilingify|^(<<<<<<<|>>>>>>>) ')
        .split('\n')
        .map((row) => /^(.*?):(\d+):(.*)$/.exec(row)?.slice(1))
        .filter(Boolean)
    : addedLines(diff(ours));
  for (const [file, line, text] of lines) {
    const name = classify(file, text);
    if (name) add(name, `${file}:${line}: ${text.trim().slice(0, 170)}`);
  }

  for (const file of git('ls-files').split('\n').filter((f) => /\/com\/bilingify\//.test(f)))
    add('Must fix: files in the old Android package folder', file);
  const cache = new Map();
  const before = (lang) => {
    if (all) return {};
    if (!cache.has(lang))
      cache.set(lang, JSON.parse(tryGit('show', `${ours}:${APP}public/locales/${lang}/translation.json`) || '{}'));
    return cache.get(lang);
  };
  for (const problem of localeProblems(before)) add('Look at: translations', problem);

  if (!all) {
    const base = git('merge-base', ours, theirs).trim();
    console.log(`Merge of ${git('log', '-1', '--format=%h %s', theirs).trim()}\ninto ${git('log', '-1', '--format=%h %s', ours).trim()}`);

    // Lines Novikku had renamed that the merge took back or removed.
    const now = new Map();
    for (const [file, , text] of addedLines(diff(base, ours))) {
      if (!/novikku/i.test(text) || SKIP.test(file) || file === '/dev/null') continue;
      if (!now.has(file))
        now.set(file, existsSync(file) && statSync(file).isFile() ? new Set(readFileSync(file, 'utf8').split('\n')) : new Set());
      if (!now.get(file).has(text)) add('Look at: Novikku lines the merge removed or changed', `${file}: ${text.trim().slice(0, 170)}`);
    }

    const changed = git('-c', 'core.quotePath=false', 'diff', '--name-status', '--no-renames', '--ignore-submodules', base, theirs)
      .trim()
      .split('\n')
      .map((row) => row.split('\t'))
      .filter(([status, file]) => status !== 'D' && file && !SKIP.test(file) && !TEST.test(file));
    for (const [status, file] of changed) {
      if (/\.(png|svg|ico|icns|webp|jpe?g|gif|icon)$|\/res\/(drawable|mipmap)|\.(xcassets|icon)\//.test(file))
        add('Look at: artwork Readest added or changed (open each one)', `${status} ${file}`);
      else if (/^\.github\/|^(Dockerfile|docker\/|nix\/|flake\.nix|data\/|fastlane\/)|tauri[\w.]*\.conf\.json|\.entitlements$|Info[\w.-]*\.plist$|AndroidManifest\.xml$|project\.yml$|\.gradle(\.kts)?$|\.nsh$|wrangler|\.env/.test(file))
        add('Look at: build, release and app identity files Readest changed', `${status} ${file}`);
    }
  }

  let failed = false;
  for (const [name, entries] of groups) {
    if (!entries.length) continue;
    if (name.startsWith('Must fix')) failed = true;
    console.log(`\n## ${name} (${entries.length})`);
    const shown = name === QUIET && !process.env.VERBOSE ? 0 : entries.length;
    for (const entry of entries.slice(0, shown)) console.log(entry);
    if (!shown) console.log('Not listed. Set VERBOSE=1 to see them.');
  }
  if (failed) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
