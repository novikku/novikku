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
 *
 * A release is also checked against what the repository says:
 *
 *   node scripts/nvk-release-plan.mjs protected <environment.json> <compare.json>
 *   node scripts/nvk-release-plan.mjs index <version> <index.json> <release-serial>
 *
 * `protected` takes GitHub's answers for the `release` environment and for
 * `compare/main...<the tag's commit>`: GitHub creates a missing environment with
 * no protection, and only what is on `main` was reviewed. `index` takes the
 * published index, already verified: its serial must be the one committed in
 * <release-serial>, and the version above every one it lists. Prints the serial.
 */
import { readFileSync } from 'node:fs';
import semver from 'semver';
import { notesOf } from './nvk-release-notes.mjs';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

const checkProtection = (environment, compare) => {
  const { protection_rules: rules = [], deployment_branch_policy: policy } = json(environment);
  if (!rules.some((rule) => rule.type === 'required_reviewers' && rule.reviewers?.length)) {
    throw new Error('the release environment has no required reviewer');
  }
  if (!policy) throw new Error('the release environment has no deployment branch or tag policy');
  if (!['identical', 'behind'].includes(json(compare).status)) {
    throw new Error('the commit of the tag is not on main');
  }
};

const checkIndex = (version, index, noted) => {
  const { serial, releases } = json(index);
  if (readFileSync(noted, 'utf8').trim() !== String(serial)) {
    throw new Error(
      `the published index has serial ${serial}, not the one in src/novikku/release-serial`,
    );
  }
  if (releases.some((release) => !semver.gt(version, release.version))) {
    throw new Error(`version ${version} is not above every version in the published index`);
  }
  console.log(serial);
};

const plan = (manifest, overlay, notes) => {
  const { EVENT, TAG, PRERELEASE } = process.env;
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
};

const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'protected') checkProtection(...args);
  else if (command === 'index') checkIndex(...args);
  else plan(command, ...args);
} catch (error) {
  console.error(`nvk-release-plan: ${error.message.replace(/[\r\n]+/g, ' ')}`);
  process.exitCode = 1;
}
