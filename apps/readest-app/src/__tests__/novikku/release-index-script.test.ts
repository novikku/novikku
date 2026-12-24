// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_INDEX_BYTES, parseReleaseIndex } from '@/novikku/updater';

const APP = join(import.meta.dirname, '../../..');
const SCRIPT = join(APP, 'scripts/nvk-release-index.mjs');
const RUST = join(APP, 'src-tauri/src/novikku');
const FILE = 'updates/index.json';

// Each run of the script starts Node, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

let root = '';
let work = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nvk-index-'));
  work = join(root, 'work');
  mkdirSync(join(work, 'updates'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = (...args: string[]) => {
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: work,
    encoding: 'utf8',
  });
  return { status, stderr };
};
const ok = (...args: string[]) => expect(run(...args)).toEqual({ status: 0, stderr: '' });
const read = () => readFileSync(join(work, FILE), 'utf8');
const add = (version: string, ...more: string[]) => [
  'add',
  FILE,
  `--version=${version}`,
  '--date=2026-12-24',
  ...more,
];
/** The script refuses, says why, and leaves the file as it was. */
const refuses = (args: string[], why: string | RegExp) => {
  const before = existsSync(join(work, FILE)) ? read() : null;
  const { status, stderr } = run(...args);
  expect(stderr).toMatch(why);
  expect(status).toBe(1);
  expect(existsSync(join(work, FILE)) ? read() : null).toBe(before);
};

describe('nvk-release-index.mjs', () => {
  it('writes the same bytes whatever the order of its arguments', () => {
    const one = [
      '--platform=darwin-aarch64',
      '--platform=android-arm64',
      '--note=One',
      '--note=二',
    ];
    ok('init', FILE);
    ok(...add('0.1.0', ...one));
    const first = read();
    expect(first).toBe(`{
  "format": 1,
  "releases": [
    {
      "version": "0.1.0",
      "date": "2026-12-24",
      "status": "normal",
      "notes": [
        "One",
        "二"
      ],
      "platforms": {
        "android-arm64": "https://github.com/novikku/novikku/releases/download/v0.1.0/latest.json",
        "darwin-aarch64": "https://github.com/novikku/novikku/releases/download/v0.1.0/latest.json"
      }
    }
  ]
}
`);
    rmSync(join(work, FILE));
    ok('init', FILE);
    ok(...add('0.1.0', ...one.slice(2), one[1]!, one[0]!));
    expect(read()).toBe(first);
  });

  it('marks a release by changing one line', () => {
    ok('init', FILE);
    ok(...add('0.1.0', '--platform=android-arm64'));
    ok(...add('0.1.1', '--platform=android-arm64'));
    const before = read().split('\n');
    for (const status of ['withdrawn', 'urgent', 'normal']) {
      ok('mark', FILE, '--version=0.1.1', `--status=${status}`);
      expect(parseReleaseIndex(read()).releases.map((r) => r.status)).toEqual(['normal', status]);
      const changed = read()
        .split('\n')
        .filter((line, i) => line !== before[i]);
      expect(changed).toHaveLength(status === 'normal' ? 0 : 1);
    }
  });

  it('adds only versions above every other, withdrawn ones included', () => {
    ok('init', FILE);
    ok(...add('0.1.9', '--platform=android-arm64'));
    ok(...add('0.1.10', '--platform=android-arm64', '--status=urgent'));
    ok('mark', FILE, '--version=0.1.10', '--status=withdrawn');
    refuses(add('0.1.10', '--platform=android-arm64'), 'not above 0.1.10');
    refuses(add('0.1.9', '--platform=android-arm64'), 'not above 0.1.10');
    refuses(add('0.1.10-rc.1', '--platform=android-arm64'), 'version');
  });

  it('refuses what the app would refuse', () => {
    ok('init', FILE);
    refuses(add('0.1.0'), 'platforms');
    refuses(add('latest', '--platform=android-arm64'), 'version');
    refuses(add('0.1.0/../../x', '--platform=android-arm64'), 'version');
    refuses(add('0.1.0', '--platform=../x'), 'platform');
    refuses(add('0.1.0', '--platform=a-b', '--status=recalled'), 'status');
    refuses(add('0.1.0', '--platform=a-b', '--date=today'), 'date');
  });

  it('does not grow an index past what the app reads', () => {
    ok('init', FILE);
    ok(...add('0.1.0', '--platform=a-b', '--note=x'));
    const room = MAX_INDEX_BYTES - read().length;
    writeFileSync(join(work, FILE), read().replace('"x"', `"${'x'.repeat(room)}"`));
    refuses(add('0.1.1', '--platform=a-b'), 'too large');
  });

  it('refuses a missing, repeated or unknown argument', () => {
    ok('init', FILE);
    refuses(['add', FILE, '--platform=a-b', '--date=2026-12-24'], '--version');
    refuses(['add', FILE, '--platform=a-b', '--version=0.1.0'], '--date');
    refuses(add('0.1.0', '--platform=a-b', '--version=0.2.0'), '--version');
    refuses(add('0.1.0', '--platform=a-b', '--url=https://updates.invalid'), '--url');
    refuses(['mark', FILE, '--version=0.1.0', '--status=urgent'], 'no release 0.1.0');
    refuses(['mark', FILE, '--version=0.1.0', '--status=urgent', '--note=a'], '--note');
    refuses(['remove', FILE], 'usage');
    refuses(['init', FILE, 'other.json'], 'usage');
    refuses([], 'usage');
  });

  it('starts an index only on request, and never over another', () => {
    refuses(add('0.1.0', '--platform=a-b'), 'ENOENT');
    ok('init', FILE);
    refuses(['init', FILE], 'EEXIST');
  });

  it('refuses an index that is broken or that it did not write', () => {
    const file = join(work, FILE);
    const args = add('0.1.0', '--platform=a-b');
    writeFileSync(file, '{"format":1,');
    refuses(args, 'JSON');
    writeFileSync(file, '{"format":1,"releases":[]}\n');
    refuses(args, 'format of this script');
    writeFileSync(file, '{\n  "format": 1,\n  "releases": [],\n  "more": 1\n}\n');
    refuses(args, 'format of this script');
  });

  it('stays inside the working folder', () => {
    const outside = join(root, 'index.json');
    for (const command of [['init'], ['add', '--version=0.1.0', '--date=2026-12-24']]) {
      const [name, ...rest] = command;
      refuses([name!, '../index.json', ...rest], 'working folder');
      refuses([name!, outside, ...rest], 'working folder');
      refuses([name!, 'updates/../../index.json', ...rest], 'working folder');
    }
    symlinkSync(root, join(work, 'link'));
    refuses(['init', 'link/index.json'], 'working folder');
    writeFileSync(outside, '{\n  "format": 1,\n  "releases": []\n}\n');
    symlinkSync(outside, join(work, FILE));
    refuses(add('0.1.0', '--platform=a-b'), 'link');
    expect(readFileSync(outside, 'utf8')).toBe('{\n  "format": 1,\n  "releases": []\n}\n');
    refuses(['init', 'updates/index.yml'], '.json');
  });

  it('treats arguments as text, in the file and in the log', () => {
    ok('init', FILE);
    const note = '$(touch pwned) `touch pwned` "; touch pwned\n::error::x';
    ok(...add('0.1.0', '--platform=a-b', `--note=${note}`));
    expect(parseReleaseIndex(read()).releases[0]!.notes).toEqual([note]);
    expect(existsSync(join(work, 'pwned'))).toBe(false);
    // A line of its own that starts with `::` is a command to GitHub Actions.
    for (const args of [
      add('1\n::error::x', '--platform=a-b'),
      ['mark', FILE, '--version=9.0.0', '--status=\r\n::error::x'],
      ['init', `${FILE}\n::error::x/a.json`],
      [...add('0.2.0'), '--a\n::error::x'],
    ]) {
      const { status, stderr } = run(...args);
      expect(status).toBe(1);
      expect(stderr.trimEnd()).not.toMatch(/[\r\n]/);
    }
  });
});

describe('the signed test index', () => {
  const fixture = readFileSync(join(RUST, 'fixtures/release-index/index.json.txt'), 'utf8');

  it('is what the script writes today, byte for byte', () => {
    ok('init', FILE);
    const platforms = ['--platform=android-arm64', '--platform=darwin-aarch64'];
    ok(...add('0.1.0', ...platforms, '--note=First release'));
    ok(...add('0.1.1', ...platforms, '--note=Withdrawn: thử nghiệm'));
    ok(...add('0.1.2', ...platforms, '--note=Third release'));
    ok('mark', FILE, '--version=0.1.1', '--status=withdrawn');
    expect(read()).toBe(fixture);
  });
});

describe('the Rust side', () => {
  it('has the same size limit', () => {
    const [, limit] = /MAX_INDEX_BYTES: usize = ([\d_]+);/.exec(
      readFileSync(join(RUST, 'release_index.rs'), 'utf8'),
    )!;
    expect(Number(limit!.replaceAll('_', ''))).toBe(MAX_INDEX_BYTES);
  });
});
