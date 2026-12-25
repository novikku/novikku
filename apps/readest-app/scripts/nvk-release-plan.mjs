#!/usr/bin/env node
/**
 * Decides what a run of release.yml does, before anything is built:
 *
 *   EVENT=… TAG=… PRERELEASE=… \
 *     node scripts/nvk-release-plan.mjs <package.json> <overlay.json> <notes.json>
 *
 * Prints `version=`, `publish=` and `profile=` for $GITHUB_OUTPUT. A run started
 * by hand builds for debug and publishes nothing. A release stops here, before a
 * build, unless its tag is `v<version>`, it is no pre-release (the release index
 * offers what it lists to everyone), the updater key is set and there are notes.
 */
import { readFileSync } from 'node:fs';
import { notesOf } from './nvk-release-notes.mjs';

const [manifest, overlay, notes] = process.argv.slice(2);
const { EVENT, TAG, PRERELEASE } = process.env;
try {
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('package.json has no plain version');
  const publish = EVENT === 'release';
  if (publish) {
    if (TAG !== `v${version}`) {
      throw new Error(`the tag of the release is not v${version}, the version in package.json`);
    }
    if (PRERELEASE !== 'false') throw new Error('a pre-release is not published');
    const key = JSON.parse(readFileSync(overlay, 'utf8')).plugins?.updater?.pubkey;
    if (!key || key.startsWith('REPLACE_WITH')) {
      throw new Error('the updater key in tauri.novikku.conf.json is still the placeholder');
    }
    notesOf(notes, version);
  }
  console.log(`version=${version}`);
  console.log(`publish=${publish}`);
  console.log(`profile=${publish ? 'release' : 'debug'}`);
} catch (error) {
  console.error(`nvk-release-plan: ${error.message.replace(/[\r\n]+/g, ' ')}`);
  process.exitCode = 1;
}
