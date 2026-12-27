// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { type ReleaseIndex, selectNextRelease } from '@/novikku/updater/releaseIndex';

// The server and the lists of docs/novikku/update-proof.md. The key is made here,
// for this test, and removed with its folder.
vi.setConfig({ testTimeout: 60_000 });

const APP = join(import.meta.dirname, '../../..');
const PROOF = join(APP, 'scripts/nvk-update-proof.mjs');
const CLI = join(APP, 'node_modules/@tauri-apps/cli/tauri.js');
const root = mkdtempSync(join(tmpdir(), 'nvk-proof-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const env = {
  ...process.env,
  TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, 'key'),
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'test',
};
const run = (script: string, ...args: string[]) => {
  const { status } = spawnSync(process.execPath, [script, ...args], { env, stdio: 'ignore' });
  expect(status).toBe(0);
};
const folder = join(root, 'served');
const proof = (command: string, ...args: string[]) => run(PROOF, command, folder, ...args);
const served = () => readFileSync(join(folder, 'index.signed'), 'utf8');
const KEY = 'darwin-aarch64';
/** What the served list offers, with the address that the proof build allows. */
const offer = (installed: string) => {
  const text = served().slice(served().indexOf('\n') + 1);
  const next = selectNextRelease(installed, JSON.parse(text) as ReleaseIndex, KEY);
  return next.kind === 'up-to-date' ? next.kind : `${next.kind} ${next.release.version}`;
};

describe('nvk-update-proof.mjs', () => {
  it('makes the lists of the procedure from signed files', () => {
    run(CLI, 'signer', 'generate', '--ci', '-w', join(root, 'key'), '-p', 'test');
    for (const version of ['0.1.0', '0.1.1', '0.1.2']) {
      const file = join(root, `${version}.tar.gz`);
      writeFileSync(file, `build ${version}`);
      run(CLI, 'signer', 'sign', file);
      proof('release', version, `${KEY}=${file}`);
    }
    proof('index', 'none');
    const first = served();
    expect(offer('0.1.0')).toBe('up-to-date');
    proof('index', 'steps');
    expect([offer('0.1.0'), offer('0.1.1'), offer('0.1.2')]).toEqual([
      'step 0.1.1',
      'step 0.1.2',
      'up-to-date',
    ]);
    proof('index', 'withdrawn');
    expect(offer('0.1.0')).toBe('step 0.1.2');
    proof('index', 'urgent');
    expect(offer('0.1.0')).toBe('urgent 0.1.2');
    proof('replay');
    expect(served()).toBe(first);

    const manifest = JSON.parse(
      readFileSync(join(folder, 'releases/download/v0.1.1/latest.json'), 'utf8'),
    );
    const { url, signature } = manifest.platforms[KEY];
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:8799\/releases\/download\/v0\.1\.1\/[\w.-]+$/);
    expect(signature).toMatch(/^[A-Za-z0-9+/]+=*$/);
    const update = () =>
      readFileSync(join(folder, new URL(url).pathname.replace(/^\//, '')), 'utf8');
    expect(update()).toBe('build 0.1.1');
    proof('tamper');
    expect(update()).not.toBe('build 0.1.1');
    proof('restore');
    expect(update()).toBe('build 0.1.1');
  });

  // Beside the real key, a mistaken variable would sign a list of tests with it.
  it('does not sign with the key of the build, unless the build is the local one', () => {
    const app = join(root, 'app');
    const files: Record<string, string> = {
      'scripts/nvk-update-proof.mjs': readFileSync(PROOF, 'utf8'),
      'src-tauri/tauri.novikku.conf.json': JSON.stringify({
        plugins: { updater: { pubkey: readFileSync(join(root, 'key.pub'), 'utf8') } },
      }),
    };
    const sign = (releases: string, key = join(root, 'key')) => {
      files['src/novikku/updater/releaseIndex.ts'] = `const RELEASES = '${releases}';`;
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(app, file)), { recursive: true });
        writeFileSync(join(app, file), text);
      }
      const script = join(app, 'scripts/nvk-update-proof.mjs');
      return spawnSync(process.execPath, [script, 'index', folder, 'steps'], {
        env: { ...env, TAURI_SIGNING_PRIVATE_KEY_PATH: key },
        encoding: 'utf8',
      }).stderr;
    };
    mkdirSync(app, { recursive: true });
    symlinkSync(join(APP, 'node_modules'), join(app, 'node_modules'));
    const before = served();
    const refused = "this is the build's own key";
    const real = 'https://github.com/novikku/novikku/releases/download';
    expect(sign(real)).toContain(refused);
    writeFileSync(join(root, 'bare'), 'a key without its public half');
    expect(sign(real, join(root, 'bare'))).toContain('has no public half');
    expect(served()).toBe(before);
    // Past the check, it only lacks the script that writes the list.
    expect(sign('http://127.0.0.1:8799/releases/download')).not.toContain(refused);
  });
});
