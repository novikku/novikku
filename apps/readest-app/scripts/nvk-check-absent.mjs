#!/usr/bin/env node
/**
 * Fails if a build still holds a module its channel leaves out:
 *
 *   node scripts/nvk-check-absent.mjs <channel> <dir> [dir...]
 *
 * <dir> is a web export (`out/`) or an unpacked app that holds one as plain
 * files; for the web channel also the `.next` folder of `pnpm build-web`. Tauri
 * embeds `out/` compressed in the app's binary, so an unpacked APK, IPA or .app
 * cannot be searched this way, and is refused. Check `out/` right after the
 * build, in the same job.
 *
 * Every file is searched for the module's marker. No file may have the bytes of
 * one in the module's folder: a bundler can copy a source file into the output
 * as it stands (`new URL(...)`). That needs the source tree this script is in;
 * without one the script says that it did not compare. Where there are source
 * maps, in files or inline, none may list a file of the module's folder: a
 * second line only, since `pnpm upload-sourcemaps` removes them.
 *
 * It also fails if the module of an enabled feature is not there: the marker
 * was then renamed or dropped, and its absence elsewhere would prove nothing.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { channelEnv, MODULES, moduleFolder } from './nvk-channels.mjs';
import { filesAt, problemLine, recordsIn, searchFile } from './nvk-files.mjs';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [channel, ...dirs] = process.argv.slice(2);
if (!channel || !dirs.length) {
  fail('usage: node scripts/nvk-check-absent.mjs <channel> <dir> [dir...]');
}

const inWebExport = (file) => /[\\/]_next[\\/]static[\\/].*\.js$/.test(file);

/** The files to search in `dir`, or none if it holds no build of the app. */
const buildFiles = (dir) => {
  // `next build` for the web: `.next/static` and `.next/server`, beside caches.
  const parts = [join(dir, 'static'), join(dir, 'server')];
  if (channel === 'web' && parts.every((part) => existsSync(part))) {
    const files = parts.flatMap((part) => filesAt(part));
    return files.some((file) => file.startsWith(parts[0]) && file.endsWith('.js')) ? files : [];
  }
  const files = filesAt(dir);
  return files.some(inWebExport) ? files : [];
};

/** The source names a map lists. Throws on what is not a source map. */
const sourcesOf = (map) => {
  if (Array.isArray(map?.sections)) {
    return map.sections.flatMap((section) => sourcesOf(section.map));
  }
  if (!Array.isArray(map?.sources)) throw new Error('it has no list of sources');
  const root = map.sourceRoot ? `${map.sourceRoot}/` : '';
  return map.sources.map((source) => `${root}${source}`.replace(/[\\/]+/g, '/'));
};

// A comment that holds a map, not code that writes such a comment.
const INLINE_MAP =
  /\/[/*][#@] sourceMappingURL=data:application\/json([^,"'\s]*),([^\s"'*]+)/g;

/** The source maps in `file`, as text: itself, or the comments it carries. */
const mapsIn = (file) => {
  if (file.endsWith('.map')) return [readFileSync(file, 'utf8')];
  if (!/\.(js|mjs|cjs|css)$/.test(file)) return [];
  return [...readFileSync(file, 'utf8').matchAll(INLINE_MAP)].map(([, type, data]) =>
    type.endsWith(';base64')
      ? Buffer.from(data, 'base64').toString('utf8')
      : decodeURIComponent(data),
  );
};

// The source tree of this script, to compare the output with.
const APP = join(import.meta.dirname, '..');
const hasSource = existsSync(join(APP, 'src'));
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The files of the folder of each module left out, by size. */
const sourcesBySize = (modules) => {
  const bySize = new Map();
  for (const module of hasSource ? modules : []) {
    for (const file of filesAt(join(APP, moduleFolder(module)))) {
      const { size } = statSync(file);
      // An empty file holds no code, and every empty file is its copy.
      if (size) bySize.set(size, [...(bySize.get(size) ?? []), file]);
    }
  }
  return bySize;
};

const problems = [];
let maps = 0;
try {
  const flags = channelEnv(channel);
  const isOff = ({ flag, enabled }) => !enabled.includes(flags[flag]);
  const copies = sourcesBySize(MODULES.filter(isOff));
  for (const dir of dirs) {
    const files = buildFiles(dir);
    if (!files.length) {
      problems.push(`${dir}: no web export (_next/static/*.js) to search`);
      continue;
    }
    const found = new Map(MODULES.map((module) => [module, new Set()]));
    const channels = new Set();
    for (const file of files) {
      searchFile(file, (text) => {
        for (const record of recordsIn(text)) channels.add(record.channel);
        for (const module of MODULES) {
          if (text.includes(module.marker)) found.get(module).add(file);
        }
      });
      const sameSize = copies.get(statSync(file).size) ?? [];
      const source = sameSize.length && sameSize.find((candidate) => hash(candidate) === hash(file));
      if (source) {
        problems.push(`${file}: a copy of ${relative(APP, source)}, a module left out`);
      }
      let names;
      try {
        const found = mapsIn(file).map((text) => sourcesOf(JSON.parse(text)));
        maps += found.length;
        names = found.flat();
      } catch (error) {
        problems.push(`${file}: not a source map that can be read: ${error.message}`);
        continue;
      }
      for (const module of MODULES.filter(isOff)) {
        // The folder or a file of it, with or without `src/` in front.
        const folder = moduleFolder(module).replace(/^src\/|\/$/g, '');
        const inside = new RegExp(`(^|/)${folder}(/|$)`, 'i');
        const name = names.find((source) => inside.test(source));
        if (name) {
          problems.push(
            `${file}: the source map lists ${JSON.stringify(name)}, but ${module.flag} is off`,
          );
        }
      }
    }
    if (channels.size !== 1 || !channels.has(channel)) {
      const built = [...channels].map((name) => JSON.stringify(name)).join(', ');
      problems.push(`${dir}: built for ${built || 'no build record'}, not ${channel}`);
    }
    for (const [module, where] of found) {
      const { flag, marker } = module;
      if (isOff(module)) {
        problems.push(...[...where].map((file) => `${file}: holds ${marker}, but ${flag} is off`));
      } else if (!where.size) {
        problems.push(`${dir}: ${marker} is nowhere, though ${flag} is ${flags[flag]}`);
      }
    }
  }
} catch (error) {
  fail(problemLine(error.message));
}

if (problems.length) fail(problems.map(problemLine).join('\n'));
if (!maps) console.log('NVK: no source maps, so the map check did not run');
if (!hasSource) console.log('NVK: no source tree, so the copy check did not run');
console.log(`NVK: channel ${channel}: the modules in ${dirs.join(', ')} match its flags`);
