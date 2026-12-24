#!/usr/bin/env node
/**
 * Fails if a build still holds a module its channel leaves out:
 *
 *   node scripts/nvk-check-absent.mjs <channel> <dir> [dir...]
 *
 * <dir> is a web export (`out/`) or an unpacked app that holds one as plain
 * files. Tauri embeds `out/` compressed in the app's binary, so an unpacked
 * APK, IPA or .app cannot be searched this way, and is refused. Check `out/`
 * right after the build, in the same job.
 *
 * It also fails if the module of an enabled feature is not there: the marker
 * was then renamed or dropped, and its absence elsewhere would prove nothing.
 */
import { channelEnv, MODULES } from './nvk-channels.mjs';
import { filesAt, readBytes, recordsIn } from './nvk-files.mjs';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [channel, ...dirs] = process.argv.slice(2);
if (!channel || !dirs.length) {
  fail('usage: node scripts/nvk-check-absent.mjs <channel> <dir> [dir...]');
}

const problems = [];
try {
  const flags = channelEnv(channel);
  for (const dir of dirs) {
    const files = filesAt(dir);
    if (!files.some((file) => /[\\/]_next[\\/]static[\\/].*\.js$/.test(file))) {
      problems.push(`${dir}: no web export (_next/static/*.js) to search`);
      continue;
    }
    const found = new Map(MODULES.map((module) => [module, []]));
    const channels = new Set();
    for (const file of files) {
      const text = readBytes(file);
      for (const record of recordsIn(text)) channels.add(record.channel);
      for (const module of MODULES) {
        if (text.includes(module.marker)) found.get(module).push(file);
      }
    }
    if (channels.size !== 1 || !channels.has(channel)) {
      const built = [...channels].join(', ') || 'no build record';
      problems.push(`${dir}: built for ${built}, not ${channel}`);
    }
    for (const [{ flag, marker }, where] of found) {
      if (flags[flag] === 'off') {
        problems.push(...where.map((file) => `${file}: holds ${marker}, but ${flag} is off`));
      } else if (!where.length) {
        problems.push(`${dir}: ${marker} is nowhere, though ${flag} is ${flags[flag]}`);
      }
    }
  }
} catch (error) {
  fail(error.message);
}

if (problems.length) fail(problems.join('\n'));
console.log(`NVK: channel ${channel}: the modules in ${dirs.join(', ')} match its flags`);
