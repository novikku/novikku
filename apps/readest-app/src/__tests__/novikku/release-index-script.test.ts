// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_INDEX_BYTES,
  manifestAddress,
  parseReleaseIndex,
} from '@/novikku/updater/releaseIndex';

const APP = join(import.meta.dirname, '../../..');
const SCRIPT = join(APP, 'scripts/nvk-release-index.mjs');
const RUST = join(APP, 'src-tauri/src/novikku');
const FILE = 'updates/index.json';
const HASH = '0123456789abcdef'.repeat(4);
const ANDROID = `--platform=android-arm64=${HASH}`;
const MAC = `--platform=darwin-aarch64=${'f'.repeat(64)}`;
const now = () => Math.floor(Date.now() / 1000);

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

// Most tests are not about the expected serial. `run` says so for them, unless they
// name one: the script wants one of the two from every command that changes an index.
const run = (...args: string[]) =>
  runExactly(
    ...args,
    ...(['add', 'mark', 'platforms'].includes(args[0]!) &&
    !args.some((arg) => arg.includes('-expect-serial'))
      ? ['--no-expect-serial']
      : []),
  );
const runExactly = (...args: string[]) => {
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: work,
    encoding: 'utf8',
  });
  return { status, stderr };
};
const ok = (...args: string[]) => expect(run(...args)).toEqual({ status: 0, stderr: '' });
const read = () => readFileSync(join(work, FILE), 'utf8');
const serial = () => parseReleaseIndex(read()).serial;
const setSerial = (value: number) =>
  writeFileSync(join(work, FILE), read().replace(/"serial": \d+/, `"serial": ${value}`));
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
    const notes = ['--note=One', '--note=二'];
    ok('init', FILE);
    ok(...add('0.1.0', MAC, ANDROID, ...notes));
    setSerial(1_766_563_200);
    const first = read();
    expect(first).toBe(`{
  "kind": "novikku-release-index",
  "format": 1,
  "serial": 1766563200,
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
        "android-arm64": {
          "manifest": "https://github.com/novikku/novikku/releases/download/v0.1.0/latest.json",
          "sha256": "${HASH}"
        },
        "darwin-aarch64": {
          "manifest": "https://github.com/novikku/novikku/releases/download/v0.1.0/latest.json",
          "sha256": "${'f'.repeat(64)}"
        }
      }
    }
  ]
}
`);
    rmSync(join(work, FILE));
    ok('init', FILE);
    ok(...add('0.1.0', ...notes, ANDROID, MAC));
    setSerial(1_766_563_200);
    expect(read()).toBe(first);
  });

  it('marks a release by changing its status and the serial', () => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID));
    ok(...add('0.1.1', ANDROID));
    const before = read().split('\n');
    for (const status of ['withdrawn', 'urgent', 'normal']) {
      ok('mark', FILE, '--version=0.1.1', `--status=${status}`);
      expect(parseReleaseIndex(read()).releases.map((r) => r.status)).toEqual(['normal', status]);
      const changed = read()
        .split('\n')
        .filter((line, i) => line !== before[i]);
      expect(changed).toHaveLength(status === 'normal' ? 1 : 2);
      expect(changed[0]).toContain('"serial"');
    }
  });

  it("corrects a release's platforms, and nothing else", () => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID));
    ok(...add('0.1.1', ANDROID, '--note=Kept', '--status=urgent'));
    const [first, second] = parseReleaseIndex(read()).releases;
    const last = serial();
    ok('platforms', FILE, '--version=0.1.1', MAC, '--allow-removing-platforms');
    const manifest = manifestAddress('0.1.1');
    expect(parseReleaseIndex(read()).releases).toEqual([
      first,
      { ...second, platforms: { 'darwin-aarch64': { manifest, sha256: 'f'.repeat(64) } } },
    ]);
    expect(serial()).toBeGreaterThan(last);
    refuses(['platforms', FILE, '--version=0.1.1'], 'platform');
    refuses(['platforms', FILE, '--version=0.1.2', MAC], 'no release');
  });

  it('removes a platform from a release only when told to', () => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID));
    const correct = ['platforms', FILE, '--version=0.1.0'];
    refuses([...correct, MAC], '--allow-removing-platforms');
    ok(...correct, MAC, ANDROID);
    refuses([...correct, MAC], '--allow-removing-platforms');
    ok(...correct, MAC, '--allow-removing-platforms');
    expect(Object.keys(parseReleaseIndex(read()).releases[0]!.platforms)).toEqual([
      'darwin-aarch64',
    ]);
  });

  it('adds only versions above every other, withdrawn ones included', () => {
    ok('init', FILE);
    ok(...add('0.1.9', ANDROID));
    ok(...add('0.1.10', ANDROID, '--status=urgent'));
    ok('mark', FILE, '--version=0.1.10', '--status=withdrawn');
    refuses(add('0.1.10', ANDROID), 'not above');
    refuses(add('0.1.9', ANDROID), 'not above');
    refuses(add('0.1.11-rc.1', ANDROID), 'version');
  });

  it('refuses what the app would refuse', () => {
    ok('init', FILE);
    refuses(add('0.1.0'), 'platforms');
    refuses(add('latest', ANDROID), 'version');
    refuses(add('v0.1.0', ANDROID), 'version');
    refuses(add('0.1.0/../../x', ANDROID), 'version');
    refuses(add('0.1.0', ANDROID, '--status=recalled'), 'status');
    refuses(add('0.1.0', ANDROID, '--date=today'), 'date');
  });

  it('refuses a mistaken version, which no later release could be above', () => {
    ok('init', FILE);
    refuses(add('9007199254740991.0.0', ANDROID), 'at most 9999.999.999');
    refuses(add('0.1.1500', ANDROID), 'at most 9999.999.999');
    refuses(add('1.0.0', ANDROID, '--expect-version=0.1.0'), 'not the expected one');
    // A variable that a workflow left empty.
    refuses(add('0.1.0', ANDROID, '--expect-version='), 'not the expected one');
    ok(...add('0.1.0', ANDROID, '--expect-version=0.1.0'));
  });

  it('knows every platform key that the app can ask for, and no other', () => {
    ok('init', FILE);
    // platform.rs has the function that names them, and a Rust test that it returns
    // every key of this list.
    const [, list] = /const KEYS: \[&str; \d+\] = \[([^\]]*)\]/.exec(
      readFileSync(join(RUST, 'platform.rs'), 'utf8'),
    )!;
    const keys = [...list!.matchAll(/"([^"]+)"/g)].map(([, key]) => key!);
    expect(keys.length).toBeGreaterThan(10);
    ok(...add('0.1.0', ...keys.map((key) => `--platform=${key}=${HASH}`)));
    const known = Object.keys(parseReleaseIndex(read()).releases[0]!.platforms);
    expect(known).toEqual([...keys].sort());
    // The refusal lists the keys that it does take.
    const { stderr } = run(...add('0.1.1', `--platform=x-y=${HASH}`));
    expect(stderr.trim().split(': ').at(-1)!.split(', ').sort()).toEqual(known);

    // One hash can't be that of an AppImage, a deb and an rpm.
    for (const key of ['linux-x86_64', 'windows-x86_64', 'darwin-arm64x', 'android-universal']) {
      refuses(add('0.1.1', ANDROID, `--platform=${key}=${HASH}`), 'not a known platform');
    }
    for (const key of ['constructor', '../x', '']) {
      refuses(add('0.1.1', ANDROID, `--platform=${key}=${HASH}`), 'not a known platform');
    }
  });

  it('takes one hash with each platform', () => {
    ok('init', FILE);
    refuses(add('0.1.0', '--platform=android-arm64'), '<key>=<sha256>');
    refuses(add('0.1.0', '--platform=android-arm64='), 'sha256');
    refuses(add('0.1.0', `--platform=android-arm64=${HASH.toUpperCase()}`), 'sha256');
    refuses(add('0.1.0', `${ANDROID}0`), 'sha256');
    refuses(add('0.1.0', `${ANDROID}=x`), '<key>=<sha256>');
    refuses(add('0.1.0', ANDROID, `--platform=android-arm64=${'0'.repeat(64)}`), 'given twice');
  });

  it('does not grow an index past what the app reads', () => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID, '--note=x'));
    const room = MAX_INDEX_BYTES - read().length;
    writeFileSync(join(work, FILE), read().replace('"x"', `"${'x'.repeat(room)}"`));
    refuses(add('0.1.1', ANDROID), 'too large');
  });

  it('refuses a missing, repeated or unknown argument', () => {
    ok('init', FILE);
    refuses(['add', FILE, ANDROID, '--date=2026-12-24'], '--version');
    refuses(['add', FILE, ANDROID, '--version=0.1.0'], '--date');
    refuses(add('0.1.0', ANDROID, '--version=0.2.0'), '--version');
    refuses(add('0.1.0', ANDROID, '--url=https://updates.invalid'), 'not one this command takes');
    refuses([...add('0.1.0', ANDROID), '--note', '-a'], '--name=value');
    refuses(['mark', FILE, '--version=0.1.0', '--status=urgent'], 'no release');
    refuses(['mark', FILE, '--version=0.1.0', '--status=urgent', '--note=a'], 'not one this');
    refuses(['remove', FILE], 'usage');
    refuses(['init', FILE, 'other.json'], 'usage');
    refuses([], 'usage');
  });

  it('starts an index only on request, and never over another', () => {
    const commands = [
      add('0.1.0', ANDROID),
      ['mark', FILE, '--version=0.1.0', '--status=urgent'],
      ['platforms', FILE, '--version=0.1.0', ANDROID],
    ];
    for (const args of commands) refuses(args, 'ENOENT');
    writeFileSync(join(work, FILE), '');
    for (const args of commands) refuses(args, 'not JSON');
    refuses(['init', FILE], 'EEXIST');
    rmSync(join(work, FILE));
    ok('init', FILE);
    refuses(['init', FILE], 'EEXIST');
  });

  it('refuses an index that is broken or that it did not write', () => {
    const file = join(work, FILE);
    const args = add('0.1.0', ANDROID);
    writeFileSync(file, '{"format":1,');
    refuses(args, 'JSON');
    ok('init', 'updates/other.json');
    const good = readFileSync(join(work, 'updates/other.json'), 'utf8');
    writeFileSync(file, `${JSON.stringify(JSON.parse(good))}\n`);
    refuses(args, 'format of this script');
    writeFileSync(file, good.replace('"releases": []', '"releases": [],\n  "more": 1'));
    refuses(args, 'format of this script');
  });

  // Read as text, a wrong byte turns into U+FFFD, and would be written back like that.
  it('refuses a file with a byte that is not UTF-8, and leaves it alone', () => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID, '--note=xyz'));
    const bytes = readFileSync(join(work, FILE));
    bytes[bytes.indexOf('xyz')] = 0xff;
    writeFileSync(join(work, FILE), bytes);
    const { status, stderr } = run(...add('0.1.1', ANDROID));
    expect(stderr).toBe('nvk-release-index: the index is not UTF-8\n');
    expect(status).toBe(1);
    expect(readFileSync(join(work, FILE)).equals(bytes)).toBe(true);
    // Nor a mark at its start, which a decoder drops.
    writeFileSync(join(work, FILE), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]));
    expect(run(...add('0.1.1', ANDROID)).status).toBe(1);
  });

  it('does not read a file of any size', () => {
    writeFileSync(join(work, FILE), '');
    // Takes no room on the disk, and is more than Node can hold as text.
    truncateSync(join(work, FILE), 600 * 1024 * 1024);
    const { status, stderr } = run(...add('0.1.0', ANDROID));
    expect(stderr).toBe('nvk-release-index: the index is too large\n');
    expect(status).toBe(1);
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
    writeFileSync(outside, 'outside');
    symlinkSync(outside, join(work, FILE));
    refuses(add('0.1.0', ANDROID), 'link');
    expect(readFileSync(outside, 'utf8')).toBe('outside');
    refuses(['init', 'updates/index.yml'], '.json');
  });

  it('treats arguments as text, in the file and in the log', () => {
    ok('init', FILE);
    const note = '$(touch pwned) `touch pwned` "; touch pwned\n::error::x';
    ok(...add('0.1.0', ANDROID, `--note=${note}`));
    expect(parseReleaseIndex(read()).releases[0]!.notes).toEqual([note]);
    expect(existsSync(join(work, 'pwned'))).toBe(false);
  });

  // GitHub Actions runs `::name::` and `##[name]` that it finds in a log.
  it('never repeats an argument or the index in the log', () => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID));
    const bad = '##[add-matcher]x\n::error::x';
    for (const args of [
      [bad],
      ['init', bad],
      ['init', `${bad}/a.json`],
      ['init', FILE, bad],
      ['mark', FILE, `--version=${bad}`, '--status=urgent'],
      ['mark', FILE, '--version=0.1.0', `--status=${bad}`],
      ['mark', FILE, '--version=0.1.0', '--status=urgent', `--${bad}`],
      ['mark', FILE, '--version=0.1.0', '--status=urgent', `--serial-after-clock-error=${bad}`],
      ['platforms', FILE, '--version=0.1.0', `--platform=${bad}`],
      ['platforms', FILE, '--version=0.1.0', `--platform=${bad}=${HASH}`],
      ['platforms', FILE, '--version=0.1.0', `--platform=android-arm64=${bad}`],
      add(bad, ANDROID),
      add('0.2.0', ANDROID, `--expect-version=${bad}`),
      add('0.2.0', ANDROID, `--expect-serial=${bad}`),
      add('0.2.0', ANDROID).map((arg) => (arg.startsWith('--date') ? `--date=${bad}` : arg)),
    ]) {
      const { status, stderr } = run(...args);
      expect(status).toBe(1);
      expect(stderr).toMatch(/^nvk-release-index: [^\n]+\n$/);
      expect(stderr).not.toMatch(/matcher|::|##/);
    }
    writeFileSync(join(work, FILE), bad);
    expect(run(...add('0.2.0', ANDROID)).stderr).toBe(
      'nvk-release-index: Release index: not JSON\n',
    );
  });
});

describe('the serial', () => {
  const DAY = 86_400;
  const mark = (...more: string[]) => [
    'mark',
    FILE,
    '--version=0.1.0',
    '--status=withdrawn',
    ...more,
  ];
  beforeEach(() => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID));
  });

  it('is the time of the write', () => {
    setSerial(now() - 30 * DAY);
    const before = now();
    ok(...mark());
    expect(serial()).toBeGreaterThanOrEqual(before);
    expect(serial()).toBeLessThanOrEqual(now());
  });

  it('goes up when the clock did not', () => {
    const ahead = now() + 3600;
    setSerial(ahead);
    ok(...mark());
    expect(serial()).toBe(ahead + 1);
    ok('platforms', FILE, '--version=0.1.0', ANDROID, MAC);
    expect(serial()).toBe(ahead + 2);
  });

  it('is not continued from a time over a day ahead, unless asked', () => {
    const ahead = now() + 2 * DAY;
    setSerial(ahead);
    refuses(mark(), `serial, ${ahead}, is more than a day ahead of this clock, `);
    refuses(mark(), '--serial-after-clock-error');
    ok(...mark('--serial-after-clock-error'));
    expect(serial()).toBe(ahead + 1);
  });

  it('only goes up with --serial-after-clock-error too, when no clock was wrong', () => {
    const last = serial();
    ok(...mark('--serial-after-clock-error'));
    expect(serial()).toBeGreaterThan(last);
  });

  it.each([0, 5, 1_577_836_799])('is the time of the write after %i too', (last) => {
    setSerial(last);
    const before = now();
    ok(...mark());
    expect(serial()).toBeGreaterThanOrEqual(before);
  });

  it.each([
    4_102_444_801,
    Number.MAX_SAFE_INTEGER - 1,
  ])('is not continued from %i, however large, unless asked', (last) => {
    setSerial(last);
    refuses(mark(), '--serial-after-clock-error');
    ok(...mark('--serial-after-clock-error'));
    expect(serial()).toBe(last + 1);
  });

  it('ends at the largest number that can be counted with', () => {
    setSerial(Number.MAX_SAFE_INTEGER);
    refuses(mark(), 'needs a new address');
    refuses(mark('--serial-after-clock-error'), 'needs a new address');
  });

  // Someone who can write to the index's branch can put back an old index, which
  // still has its good signature.
  it('has to be the expected one', () => {
    const old = read();
    setSerial(now() + 60);
    const published = serial();
    const commands = [
      add('0.1.1', ANDROID),
      mark(),
      ['platforms', FILE, '--version=0.1.0', ANDROID, MAC],
    ];
    writeFileSync(join(work, FILE), old);
    for (const args of commands) {
      refuses([...args, `--expect-serial=${published}`], 'not the expected one');
      // A variable that a workflow left empty.
      refuses([...args, '--expect-serial='], 'not the expected one');
    }
    for (const args of commands) ok(...args, `--expect-serial=${serial()}`);
  });

  it('has to be expected or waived, not forgotten', () => {
    const before = read();
    for (const args of [
      add('0.1.1', ANDROID),
      mark(),
      ['platforms', FILE, '--version=0.1.0', MAC],
    ]) {
      for (const serials of [[], [`--expect-serial=${serial()}`, '--no-expect-serial']]) {
        const { status, stderr } = runExactly(...args, ...serials);
        expect(stderr).toMatch('either --expect-serial=<n> or --no-expect-serial');
        expect(status).toBe(1);
      }
    }
    expect(read()).toBe(before);
  });
});

describe('nvk-release-index.mjs join', () => {
  const signature = readFileSync(join(RUST, 'fixtures/release-index/index.json.sig'), 'utf8');
  const out = () => readFileSync(join(work, 'updates/index.signed'), 'utf8');

  it('puts the signature and the index into the one file that the app fetches', () => {
    ok('init', FILE);
    writeFileSync(join(work, `${FILE}.sig`), signature);
    ok('join', FILE);
    expect(out()).toBe(`${signature}\n${read()}`);
    // A line end after the signature is dropped: the app takes one line.
    writeFileSync(join(work, `${FILE}.sig`), `${signature}\n`);
    ok('join', FILE);
    expect(out()).toBe(`${signature}\n${read()}`);
  });

  it('refuses a signature that is missing or no line of Base64', () => {
    ok('init', FILE);
    refuses(['join', FILE], 'ENOENT');
    for (const bad of ['', 'two\nlines', 'no Base64 !', 'a'.repeat(4100)]) {
      writeFileSync(join(work, `${FILE}.sig`), bad);
      refuses(['join', FILE], 'signature');
    }
    expect(existsSync(join(work, 'updates/index.signed'))).toBe(false);
  });
});

describe('the signed test index', () => {
  const fixture = readFileSync(join(RUST, 'fixtures/release-index/index.json.txt'), 'utf8');

  it('is what the script writes today, byte for byte', () => {
    ok('init', FILE);
    ok(...add('0.1.0', ANDROID, MAC, '--note=First release'));
    ok(...add('0.1.1', ANDROID, MAC, '--note=Withdrawn: thử nghiệm'));
    ok(...add('0.1.2', ANDROID, MAC, '--note=Third release'));
    ok('mark', FILE, '--version=0.1.1', '--status=withdrawn');
    setSerial(1_766_563_200);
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
