// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import allowlist from './readest-hosts-allowlist.json';

/**
 * No Novikku build may contact a server run by Readest (root AGENTS.md). This
 * scans the app, its native project files, the web worker and /docker for
 * `readest.com` hosts, and fails on any that `readest-hosts-allowlist.json`
 * doesn't list with a reason.
 *
 * - Whole-line comments are ignored: upstream code we switch off is commented
 *   out, not deleted. A host in a comment after code on the same line counts.
 * - `__tests__` folders are ignored: they never ship, and upstream's tests use
 *   Readest's hosts as fixtures.
 * - Locale files are scanned like code. Their one address is on the list.
 * - An entry allows a number of uses, not a file, so one more use of a listed
 *   host in a listed file fails too. An entry that no longer matches fails as
 *   stale. `*` in `file` stands for one path segment; a leading `/` is the
 *   repository root.
 *
 * It guards against accidents, not against someone who hides a host. It misses:
 * - a host built from parts, or a part of one held in a variable;
 * - a host in base64, such as the Supabase address in .env (that one is checked
 *   in readest-services-off.test.tsx);
 * - code on the line that closes a block comment, HTML after `<!-- … -->`, and a
 *   CSS rule that starts with `* `, which all read as comments;
 * - anything in a commented-out line;
 * - Readest's hosts outside readest.com, except where the Playwright check
 *   (e2e/tests/novikku/no-readest-hosts.spec.ts) sees a request;
 * - files it doesn't read: the Cloudflare config and `workers/` (never deployed
 *   by us), the companion plugins, build scripts and workflows.
 */

interface HostUse {
  file: string;
  found: string;
  count: number;
}

const APP_ROOT = join(import.meta.dirname, '../../..');
const REPO_ROOT = join(APP_ROOT, '../..');
const SCANNED = [
  'src',
  'src-tauri/src',
  'src-tauri/tauri.conf.json',
  'src-tauri/gen/android/app/src/main/AndroidManifest.xml',
  'src-tauri/Info-ios.plist',
  'src-tauri/gen/apple/Readest_iOS/Info.plist',
  'src-tauri/gen/apple/Readest_iOS/Readest_iOS.entitlements',
  'public',
  'worker.ts',
  '/docker',
];
const HASH_COMMENTS = /(\.ya?ml|\.sh|\.env[^/]*|\.conf[^/]*)$/;
const HOST = /[\w.@-]*readest\.com(?![\w-])(?:[/?#:][\w\-./?%&=#~:+{}$]*)?/gi;

const isCommentLine = (line: string, file: string): boolean => {
  if (HASH_COMMENTS.test(file)) return line.startsWith('#');
  if (file.endsWith('.sql')) return line.startsWith('--');
  if (/^(\/\/|\*(\s|\/|$)|<!--)/.test(line)) return true;
  if (!/^\{?\/\*/.test(line)) return false;
  const end = line.indexOf('*/');
  return end < 0 || /^\}?$/.test(line.slice(end + 2)); // nothing follows the comment
};

const findHosts = (text: string, file = 'a.ts'): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !isCommentLine(line, file))
    .flatMap((line) => line.match(HOST) ?? []);

const scan = (): HostUse[] =>
  SCANNED.flatMap((name) => {
    const path = join(name.startsWith('/') ? REPO_ROOT : APP_ROOT, name);
    if (statSync(path).isFile()) return [path];
    return readdirSync(path, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.parentPath.includes('__tests__'))
      .map((entry) => join(entry.parentPath, entry.name));
  }).flatMap((path) => {
    const root = path.startsWith(`${APP_ROOT}${sep}`) ? `${APP_ROOT}${sep}` : REPO_ROOT;
    const file = path.slice(root.length).replaceAll('\\', '/');
    const text = readFileSync(path, 'utf8');
    if (text.includes('\0')) return []; // binary
    const counts = new Map<string, number>();
    for (const found of findHosts(text, file)) counts.set(found, (counts.get(found) ?? 0) + 1);
    return [...counts].map(([found, count]) => ({ file, found, count }));
  });

const matchesFile = (pattern: string, file: string): boolean => {
  const parts = pattern.split('/');
  const segments = file.split('/');
  return (
    parts.length === segments.length &&
    parts.every((part, i) => part === '*' || part === segments[i])
  );
};

describe('Readest hosts in shipped files', () => {
  const uses = scan();

  it('has none outside the allow-list', () => {
    const unlisted = uses.filter(
      (use) =>
        !allowlist.some(
          (entry) =>
            matchesFile(entry.file, use.file) &&
            entry.found === use.found &&
            entry.count >= use.count,
        ),
    );
    expect(unlisted).toEqual([]);
  });

  it('has no stale entry in the allow-list', () => {
    const stale = allowlist.filter(
      (entry) =>
        !uses.some(
          (use) =>
            matchesFile(entry.file, use.file) &&
            entry.found === use.found &&
            entry.count === use.count,
        ),
    );
    expect(stale).toEqual([]);
  });

  it('gives a reason for every entry', () => {
    expect(allowlist.filter((entry) => !entry.reason.trim())).toEqual([]);
  });

  it.each([
    [`const url = 'https://api.readest.com/v1';`, ['api.readest.com/v1']],
    [`const url = 'https://' + name + '.readest.com';`, ['.readest.com']],
    [`/* moved */ fetch('https://cdn.readest.com/a.json');`, ['cdn.readest.com/a.json']],
    [`{/* moved */} <img src='https://assets.readest.com/a.png' />`, ['assets.readest.com/a.png']],
    [`fetch(url); // https://web.readest.com`, ['web.readest.com']],
    [`  // const url = 'https://api.readest.com';`, []],
    ['   * served by https://api.readest.com', []],
    [`{/* <a href='https://readest.com'> */}`, []],
    [`const url = 'https://readest.community';`, []],
  ])('reads %s', (line, hosts) => {
    expect(findHosts(line)).toEqual(hosts);
  });

  it.each([
    ['/docker/.env.example', '# FONT_BASE_URL=https://cdn.readest.com', []],
    ['/docker/.env.example', 'FONT_BASE_URL=https://cdn.readest.com', ['cdn.readest.com']],
    ['/docker/a.sql', '-- <name>@send.readest.com', []],
    ['src/a.ts', "#url = 'https://cdn.readest.com';", ['cdn.readest.com']],
  ])('reads %s by its own comments: %s', (file, line, hosts) => {
    expect(findHosts(line, file)).toEqual(hosts);
  });
});
