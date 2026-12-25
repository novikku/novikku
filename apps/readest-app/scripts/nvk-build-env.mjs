#!/usr/bin/env node
/**
 * Runs a command with every NEXT_PUBLIC_NVK_* flag of a channel:
 *
 *   node scripts/nvk-build-env.mjs <channel> -- <command> [args...]
 *   node scripts/nvk-build-env.mjs foss -- pnpm tauri android build
 *
 * The flags go into the command's environment, which wins over every .env file.
 * Any NEXT_PUBLIC_NVK_* variable already there is dropped first.
 *
 * src-tauri/src/novikku/build_config.rs reads two of them for the native side. For iOS
 * Xcode runs cargo, and the Tauri CLI hands it only variables that start with
 * TAURI (and a few others), so those two are repeated as TAURI_NVK_*.
 */
import { spawnSync } from 'node:child_process';
import { channelEnv } from './nvk-channels.mjs';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [channel, separator, command, ...args] = process.argv.slice(2);
if (separator !== '--' || !command) {
  fail('usage: node scripts/nvk-build-env.mjs <channel> -- <command> [args...]');
}

const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(NEXT_PUBLIC|TAURI)_NVK_/.test(name)),
);
try {
  Object.assign(env, channelEnv(channel));
  env.TAURI_NVK_UPDATER = env.NEXT_PUBLIC_NVK_UPDATER;
  if (env.NVK_RELEASE_SERIAL) env.TAURI_NVK_RELEASE_SERIAL = env.NVK_RELEASE_SERIAL;
} catch (error) {
  fail(error.message);
}

// Windows runs pnpm as a .cmd file, which needs a shell.
const result = spawnSync(command, args, {
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (result.error) fail(`NVK: could not run ${command}: ${result.error.message}`);
process.exit(result.status ?? 1);
