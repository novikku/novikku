// Reading a built app, for the nvk-check-*.mjs scripts.
import { closeSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

/** How much of a file is searched at once, and how much of it is searched again. */
const PIECE = 8 * 1024 * 1024;
const OVERLAP = 64 * 1024;

/**
 * The files at `path`: itself, or all below it. A symbolic link fails: Tauri
 * embeds what it points at, and the check would not read it. In an unpacked app
 * (`linksInside`) a link that stays in the folder is skipped, as its target is
 * read anyway.
 */
export const filesAt = (path, { linksInside = false } = {}) => {
  if (statSync(path).isFile()) return [path];
  const root = realpathSync(path);
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const child = join(dir, entry.name);
      if (entry.isDirectory()) return walk(child);
      if (entry.isFile()) return [child];
      if (!entry.isSymbolicLink()) return [];
      if (!linksInside) throw new Error(`${child}: a symbolic link, which Tauri would follow`);
      const target = realpathSync(child);
      if (target !== root && !target.startsWith(`${root}${sep}`)) {
        throw new Error(`${child}: a symbolic link that leaves ${path}`);
      }
      return [];
    });
  return walk(path);
};

/** As searchFile, for bytes already in memory. */
export const searchBytes = (bytes, search) => {
  for (let start = 0; ; start += PIECE - OVERLAP) {
    search(bytes.toString('latin1', start, start + PIECE), start === 0);
    if (start + PIECE >= bytes.length) return;
  }
};

/**
 * Calls `search` with a file's bytes as text, one character a byte, so binaries
 * can be searched. A large file comes in pieces that overlap, so that a match
 * across the edge of one is whole in the next.
 */
export const searchFile = (file, search) => {
  let handle;
  try {
    handle = openSync(file, 'r');
    const buffer = Buffer.alloc(PIECE);
    let kept = 0;
    let first = true;
    for (;;) {
      const read = readSync(handle, buffer, kept, PIECE - kept, null);
      if (!read) return;
      const end = kept + read;
      search(buffer.toString('latin1', 0, end), first);
      first = false;
      kept = Math.min(OVERLAP, end);
      buffer.copy(buffer, 0, end - kept, end);
    }
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
};

const RECORD = /nvk-build-record;([A-Za-z0-9_.!~*'()%=;-]*?);end/g;

/** The build records (see buildRecord in nvk-channels.mjs) found in `text`. */
export const recordsIn = (text) =>
  [...text.matchAll(RECORD)].map(([, pairs]) =>
    Object.fromEntries(pairs.split(';').map((pair) => pair.split('=').map(decodeURIComponent))),
  );

/**
 * A line of a failed check. It starts with `NVK:` and has no line break or other
 * control character, so that nothing read from a build is a command to the CI
 * log or the terminal.
 */
export const problemLine = (text) =>
  `NVK: ${String(text)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .replaceAll('##[', '## [')}`;
