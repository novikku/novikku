// Reading a built app, for the nvk-check-*.mjs scripts.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The files at `path`: itself, or all below it. Links are not followed. */
export const filesAt = (path) =>
  statSync(path).isFile()
    ? [path]
    : readdirSync(path, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name));

/** A file's bytes as text, one character a byte, so binaries can be searched. */
export const readBytes = (file) => readFileSync(file, 'latin1');

const RECORD = /nvk-build-record;([A-Za-z0-9_.!~*'()%=;-]*?);end/g;

/** The build records (see buildRecord in nvk-channels.mjs) found in `text`. */
export const recordsIn = (text) =>
  [...text.matchAll(RECORD)].map(([, pairs]) =>
    Object.fromEntries(pairs.split(';').map((pair) => pair.split('=').map(decodeURIComponent))),
  );
