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
 * Every file is searched for the module's marker. Where there are source maps,
 * none may list a file of the module's folder: a second line only, since
 * `pnpm upload-sourcemaps` removes them.
 *
 * It also fails if the module of an enabled feature is not there: the marker
 * was then renamed or dropped, and its absence elsewhere would prove nothing.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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

const sourcesOf = (map) => [
  ...(map.sources ?? []).map((source) => `${map.sourceRoot ?? ''}${source}`),
  ...(map.sections ?? []).flatMap((section) => sourcesOf(section.map)),
];

const problems = [];
let maps = 0;
try {
  const flags = channelEnv(channel);
  const isOff = ({ flag, enabled }) => !enabled.includes(flags[flag]);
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
      if (!/\.(js|mjs|cjs|css)\.map$/.test(file)) continue;
      maps += 1;
      let sources;
      try {
        sources = sourcesOf(JSON.parse(readFileSync(file, 'utf8')));
      } catch (error) {
        problems.push(`${file}: not a source map that can be read: ${error.message}`);
        continue;
      }
      for (const module of MODULES.filter(isOff)) {
        const folder = moduleFolder(module).toLowerCase();
        const source = sources.find((name) => name.toLowerCase().includes(folder));
        if (source) {
          problems.push(
            `${file}: the source map lists ${JSON.stringify(source)}, but ${module.flag} is off`,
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
console.log(`NVK: channel ${channel}: the modules in ${dirs.join(', ')} match its flags`);
