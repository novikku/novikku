#!/usr/bin/env node
/**
 * Serves test releases to a test build of the app, from this machine. The procedure
 * is in docs/novikku/update-proof.md. Nothing of this ships, and a normal build does
 * not take these releases: it has another key and another address.
 *
 *   node scripts/nvk-update-proof.mjs release <folder> <version> <platform-key>=<file> [...]
 *   node scripts/nvk-update-proof.mjs index <folder> <scenario>
 *   node scripts/nvk-update-proof.mjs replay|tamper|restore <folder>
 *   node scripts/nvk-update-proof.mjs serve <folder>
 *
 * `release` copies a signed update file (<file>.sig beside it) into the folder and
 * writes the release's latest.json. `index` lists all releases of the folder, as the
 * scenario says, and signs the list. It wants the throwaway key that signed the
 * files, in TAURI_SIGNING_PRIVATE_KEY_PATH and TAURI_SIGNING_PRIVATE_KEY_PASSWORD. It
 * does not sign with the key of a build that takes releases from anywhere but here:
 * the real key must never sign a test list.
 *
 *   steps      every release is normal
 *   withdrawn  0.1.1 is withdrawn
 *   urgent     0.1.2 is urgent
 *   none       only the lowest version is listed
 *
 * `replay` puts the first list back, with its good signature. `tamper` changes one
 * byte of every update file, and `restore` undoes that.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { basename, join, resolve, sep } from 'node:path';
import semver from 'semver';

const PORT = 8799;
const ADDRESS = `http://127.0.0.1:${PORT}/releases/download`;
const APP = join(import.meta.dirname, '..');

const STATUS = {
  steps: () => 'normal',
  withdrawn: (version) => (version === '0.1.1' ? 'withdrawn' : 'normal'),
  urgent: (version) => (version === '0.1.2' ? 'urgent' : 'normal'),
  none: () => 'normal',
};

const fail = (message) => {
  console.error(`nvk-update-proof: ${message}`);
  process.exit(1);
};

const [command, folder, ...rest] = process.argv.slice(2);
if (!folder) fail('usage: see the top of scripts/nvk-update-proof.mjs');
const root = resolve(folder);
const downloads = join(root, 'releases/download');
const versions = () =>
  readdirSync(downloads)
    .map((name) => name.slice(1))
    .sort(semver.compare);
const manifestOf = (version) =>
  JSON.parse(readFileSync(join(downloads, `v${version}`, 'latest.json'), 'utf8'));
/** The update files of a release, by platform key. */
const filesOf = (version) =>
  Object.entries(manifestOf(version).platforms).map(([key, { url }]) => [
    key,
    join(downloads, `v${version}`, basename(url)),
  ]);

const run = (script, args, options) => {
  const { status } = spawnSync(process.execPath, [script, ...args], {
    stdio: ['ignore', 'ignore', 'inherit'],
    ...options,
  });
  if (status !== 0) fail(`${basename(script)} failed`);
};

const release = (version, ...builds) => {
  if (!semver.valid(version) || !builds.length) fail('give a version and <platform-key>=<file>');
  const target = join(downloads, `v${version}`);
  mkdirSync(target, { recursive: true });
  const platforms = {};
  for (const build of builds) {
    const [key, file] = build.split('=');
    const name = `${key}-${basename(file)}`;
    copyFileSync(file, join(target, name));
    platforms[key] = {
      url: `${ADDRESS}/v${version}/${name}`,
      signature: readFileSync(`${file}.sig`, 'utf8').trim(),
    };
  }
  writeFileSync(join(target, 'latest.json'), JSON.stringify({ version, platforms }, null, 2));
};

const refuseRealKey = () => {
  const half = `${process.env['TAURI_SIGNING_PRIVATE_KEY_PATH']}.pub`;
  if (!existsSync(half)) fail(`the key has no public half beside it (${basename(half)})`);
  // The key itself, whatever the comment above it says.
  const keyOf = (pub) => Buffer.from(pub.trim(), 'base64').toString('utf8').split('\n')[1];
  const overlay = JSON.parse(
    readFileSync(join(APP, 'src-tauri/tauri.novikku.conf.json'), 'utf8'),
  );
  const isBuilds = keyOf(readFileSync(half, 'utf8')) === keyOf(overlay.plugins.updater.pubkey);
  const source = readFileSync(join(APP, 'src/novikku/updater/releaseIndex.ts'), 'utf8');
  if (isBuilds && !source.includes(`'${ADDRESS}'`)) {
    fail("this is the build's own key, and the build is not a local one");
  }
};

const index = (scenario) => {
  if (!Object.hasOwn(STATUS, scenario ?? '')) fail(`scenarios: ${Object.keys(STATUS).join(', ')}`);
  for (const name of ['PATH', 'PASSWORD']) {
    const variable = `TAURI_SIGNING_PRIVATE_KEY${name === 'PATH' ? '_PATH' : '_PASSWORD'}`;
    if (!process.env[variable]) fail(`${variable} is not set`);
  }
  refuseRealKey();
  const script = join(APP, 'scripts/nvk-release-index.mjs');
  const signed = join(root, 'index.signed');
  for (const name of ['index.json', 'index.json.sig']) rmSync(join(root, name), { force: true });
  run(script, ['init', 'index.json'], { cwd: root });
  const listed = scenario === 'none' ? versions().slice(0, 1) : versions();
  for (const version of listed) {
    const platforms = filesOf(version).map(([key, file]) => {
      const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
      return `--platform=${key}=${hash}`;
    });
    const date = new Date().toISOString().slice(0, 10);
    const status = STATUS[scenario](version);
    const entry = [`--version=${version}`, `--date=${date}`, `--status=${status}`];
    const note = `--note=Test notes of ${version}`;
    run(script, ['add', 'index.json', '--no-expect-serial', ...entry, note, ...platforms], {
      cwd: root,
    });
  }
  const cli = join(APP, 'node_modules/@tauri-apps/cli/tauri.js');
  run(cli, ['signer', 'sign', join(root, 'index.json')], { cwd: root });
  run(script, ['join', 'index.json'], { cwd: root });
  if (!existsSync(join(root, 'first.signed'))) copyFileSync(signed, join(root, 'first.signed'));
  const { serial } = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8'));
  console.log(`${scenario}: ${listed.join(', ')}, serial ${serial}`);
};

const flipLastByte = () => {
  for (const [, file] of versions().flatMap(filesOf)) {
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(file, bytes);
  }
};

const serve = () => {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, ADDRESS).pathname);
    const file = join(root, path);
    const found = file.startsWith(`${root}${sep}`) && existsSync(file) && statSync(file).isFile();
    console.log(`${found ? 200 : 404} ${path}`);
    response.writeHead(found ? 200 : 404, found ? { 'content-length': statSync(file).size } : {});
    if (found) createReadStream(file).pipe(response);
    else response.end();
  });
  server.listen(PORT, '127.0.0.1', () => console.log(`serving ${root} on 127.0.0.1:${PORT}`));
};

const commands = {
  release: () => release(...rest),
  index: () => index(...rest),
  replay: () => copyFileSync(join(root, 'first.signed'), join(root, 'index.signed')),
  tamper: flipLastByte,
  restore: flipLastByte,
  serve,
};
if (!Object.hasOwn(commands, command)) fail(`commands: ${Object.keys(commands).join(', ')}`);
commands[command]();
