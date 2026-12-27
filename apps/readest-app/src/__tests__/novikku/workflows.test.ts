// @vitest-environment node
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The GitHub workflows as the Maintainer decided them (D11): what may start by
// itself, what may not run at all, and how secrets reach a script.

const APP_ROOT = join(import.meta.dirname, '../../..');
const GITHUB = join(APP_ROOT, '../../.github');

type Node = string | null | Node[] | { [key: string]: Node };
type Mapping = { [key: string]: Node };

// No YAML parser is a declared dependency, so this reads the part of YAML that
// workflow files use and throws on anything else, a duplicate key included.
const parseYaml = (text: string): Node => {
  const lines = text.split('\n');
  let at = 0;
  const indentOf = (line: string) => line.length - line.trimStart().length;
  const skip = () => {
    while (at < lines.length && /^\s*(#.*)?$/.test(lines[at]!)) at++;
  };
  const fail = (why: string): never => {
    throw new Error(`line ${at + 1}: ${why}: ${lines[at]}`);
  };
  const scalar = (value: string): Node => {
    if (/^(['"]).*\1$/.test(value)) return value.slice(1, -1);
    const plain = value.replace(/\s+#.*$/, '').trim();
    // A step or a mapping written this way would be one string here, and its
    // script never read.
    if (plain !== '{}' && (/^[{&*]/.test(plain) || (plain.startsWith('[') && !plain.endsWith(']'))))
      fail('a form this parser does not read');
    const list = plain.match(/^\[(.*)\]$/);
    if (list) return list[1]!.split(',').map((item) => scalar(item.trim()));
    return plain;
  };
  const blockScalar = (parent: number) => {
    const body: string[] = [];
    while (at < lines.length && (!lines[at]!.trim() || indentOf(lines[at]!) > parent))
      body.push(lines[at++]!);
    const first = body.find((line) => line.trim());
    return body.map((line) => line.slice(first ? indentOf(first) : 0)).join('\n');
  };
  const block = (indent: number): Node => {
    const list: Node[] = [];
    const map: Mapping = {};
    let isList: boolean | undefined;
    for (skip(); at < lines.length; skip()) {
      const line = lines[at]!;
      if (line.slice(0, indentOf(line) + 1).includes('\t')) fail('tab in the indentation');
      if (indentOf(line) < indent) break;
      if (indentOf(line) > indent) fail('unexpected indentation');
      const content = line.trim();
      const dash = content === '-' || content.startsWith('- ');
      if (isList === true && !dash) break;
      if (isList === false && dash) fail('a list item among keys');
      isList = dash;
      if (dash) {
        const rest = content.slice(1).trim();
        if (/^[\w'"-]+:(\s|$)/.test(rest)) {
          lines[at] = `${' '.repeat(indent + 2)}${rest}`;
          list.push(block(indent + 2));
        } else {
          at++;
          list.push(rest ? scalar(rest) : block(indent + 2));
        }
        continue;
      }
      const pair = content.match(/^("[^"]*"|'[^']*'|[^'":#][^:]*):(?:\s+(.*))?$/);
      if (!pair) fail('neither a key nor a list item');
      const key = scalar(pair![1]!) as string;
      if (Object.hasOwn(map, key)) fail(`the key ${key} twice`);
      const value = (pair![2] ?? '').replace(/^#.*$/, '').trim();
      at++;
      if (/^[|>][+-]?$/.test(value)) map[key] = blockScalar(indent);
      else if (value) map[key] = scalar(value);
      else {
        skip();
        const next = lines[at] ?? '';
        const deeper = indentOf(next) > indent;
        const sameList = indentOf(next) === indent && next.trim().startsWith('- ');
        map[key] = next && (deeper || sameList) ? block(indentOf(next)) : null;
      }
    }
    return isList ? list : map;
  };
  return block(0);
};

const read = (path: string) => readFileSync(join(GITHUB, path), 'utf8');
const names = readdirSync(join(GITHUB, 'workflows')).filter((name) => /\.ya?ml$/.test(name));
const load = (name: string) => parseYaml(read(`workflows/${name}`)) as Mapping;
const jobsOf = (workflow: Mapping) => Object.entries(workflow['jobs'] as Record<string, Mapping>);
const stepsOf = (job: Mapping) => (job['steps'] ?? []) as Mapping[];

type Workflows = Record<string, Mapping>;
const workflows: Workflows = Object.fromEntries(names.map((name) => [name, load(name)]));

// The inputs of actions that hold a program or its arguments.
const PROGRAM = /^(run|script|command|args|[\w-]+-(script|command|args))$/;

/** Every text that is run as a program, one entry each, with what its step sees. */
const scripts = (all = workflows) =>
  Object.entries(all).flatMap(([file, workflow]) =>
    jobsOf(workflow).flatMap(([jobId, job]) =>
      stepsOf(job).flatMap((step) => {
        const env = { ...(job['env'] as Mapping), ...(step['env'] as Mapping) };
        return Object.entries({ run: step['run'], ...(step['with'] as Mapping) }).flatMap(
          ([input, script]) => {
            if (typeof script !== 'string' || !PROGRAM.test(input)) return [];
            const where = `${file} ${jobId}: ${step['name'] ?? script}`;
            return [{ where, input, job, step, script, env }];
          },
        );
      }),
    ),
  );
/** A script without the comment lines, which do nothing. */
const code = (script: string) => script.replace(/^\s*#.*$/gm, '');

const TRIGGERS: Record<string, string[]> = {
  'android-e2e.yml': ['pull_request', 'workflow_dispatch'],
  'codeql.yml': ['pull_request', 'push', 'schedule'],
  'docker-deps-check.yml': ['pull_request'],
  'docker-image.yml': ['workflow_dispatch'],
  'mac-runner.yml': ['push', 'workflow_dispatch'],
  'nightly.yml': ['workflow_dispatch'],
  'nix-build.yml': ['workflow_dispatch'],
  'nix-deps-check.yml': ['workflow_dispatch'],
  'nix-update-inputs.yml': ['workflow_dispatch'],
  'nvk-builds.yml': ['workflow_call'],
  'pr-gate.yml': ['workflow_dispatch'],
  'pull-request.yml': ['pull_request', 'push'],
  'release.yml': ['release', 'workflow_dispatch'],
  'scorecard.yml': ['workflow_dispatch'],
  'try-appimage.yml': ['workflow_dispatch'],
  'upload-to-r2.yml': ['workflow_call', 'workflow_dispatch'],
  'vercel-merge.yml': ['workflow_dispatch'],
};

describe('workflow triggers', () => {
  it('knows every workflow, so one that arrives from Readest is decided on', () => {
    expect([...names].sort()).toEqual(Object.keys(TRIGGERS).sort());
  });

  it.each(Object.entries(TRIGGERS))('%s starts only on %j', (file, triggers) => {
    const workflow = load(file);
    expect(jobsOf(workflow).length).toBeGreaterThan(0);
    expect(Object.keys(workflow['on'] as Mapping).sort()).toEqual(triggers);
  });

  it('lets Dependabot open no version update', () => {
    const { updates } = parseYaml(read('dependabot.yml')) as { updates: Mapping[] };
    expect(updates.map((update) => update['open-pull-requests-limit'])).toEqual(
      updates.map(() => '0'),
    );
  });
});

// The jobs that must never run.
const OFF: Record<string, string[]> = {
  'nightly.yml': ['compute-version', 'build', 'build-koreader-plugin', 'assemble-manifest'],
  'nix-build.yml': ['tests'],
  'pull-request.yml': ['nix_flake_check'],
  'release.yml': [
    // Replaced by the nvk-* jobs.
    'get-release',
    'update-release',
    'build-koreader-plugin',
    'build-calibre-plugin',
    'build-crosspoint-plugin',
    'build-browser-extension',
    'build-tauri',
    'update-android-latest-json',
  ],
  'upload-to-r2.yml': ['upload-to-r2'],
  'vercel-merge.yml': ['build_and_deploy'],
};
const offJobs = (all: Workflows) =>
  Object.fromEntries(
    Object.entries(all).flatMap(([file, workflow]) => {
      const off = jobsOf(workflow).filter(([, job]) => job['if'] === 'false');
      return off.length ? [[file, off.map(([id]) => id)]] : [];
    }),
  );
const CALLS = ['pull-request.yml nvk_builds'];
/** Jobs that are another workflow. A switched-off one could stay. */
const jobCalls = (all: Workflows) =>
  Object.entries(all).flatMap(([file, workflow]) =>
    jobsOf(workflow)
      .filter(([, job]) => 'uses' in job && job['if'] !== 'false')
      .map(([id]) => `${file} ${id}`),
  );

// GitHub reads names in expressions in any letter case.
const expression = (what: string) => new RegExp(`\\$\\{\\{(?:(?!\\}\\}).)*(${what})`, 'is');
const interpolated = (all: Workflows) => {
  const secret = expression('\\bsecrets\\b');
  const context = expression('\\benv\\s*[.[]|\\bgithub\\s*(?:\\.|\\[\\s*[\'\"])\\s*token\\b');
  return scripts(all)
    .filter(
      // `build-args` is Docker's, not a program: it may read `env`.
      ({ script, input }) =>
        secret.test(script) || (input !== 'build-args' && context.test(script)),
    )
    .map(({ where }) => where);
};

// The job environments that hold secrets: that of a job that is off.
const WIDE_SECRETS = ['upload-to-r2.yml upload-to-r2'];
/** Secrets every step of a job or of a workflow would see. */
const wideSecrets = (all: Workflows) => {
  const holds = (env: Node | undefined) =>
    expression('\\bsecrets\\b|\\bgithub\\s*(?:\\.|\\[\\s*[\'\"])\\s*token\\b').test(
      JSON.stringify(env ?? null),
    );
  return Object.entries(all).flatMap(([file, workflow]) => [
    ...(holds(workflow['env']) ? [file] : []),
    ...jobsOf(workflow)
      .filter(([, job]) => holds(job['env']))
      .map(([id]) => `${file} ${id}`)
      .filter((where) => !WIDE_SECRETS.includes(where)),
  ]);
};

// Jobs that build or test a companion and publish nothing.
const UNPUBLISHED = ['pull-request.yml koplugin_rust_lint', 'pull-request.yml test_extensions'];
const COMPANION =
  /readest\.koplugin|readest-calibre-plugin|readest-crosspoint-plugin|send-to-readest|build-browser-ext/;
const PUBLISHES = /gh release|rclone|docker push|npm publish|upload-artifact|gh-release|"write"/;
const companions = (all: Workflows) =>
  Object.entries(all).flatMap(([file, workflow]) =>
    jobsOf(workflow).flatMap(([id, job]) => {
      const where = `${file} ${id}`;
      const steps = stepsOf(job).map((step) =>
        typeof step['run'] === 'string' ? { ...step, run: code(step['run']) } : step,
      );
      const text = JSON.stringify([{ ...job, steps }, workflow['defaults'], workflow['env']]);
      if (job['if'] === 'false' || !COMPANION.test(text)) return [];
      return UNPUBLISHED.includes(where) && !PUBLISHES.test(text) ? [] : [where];
    }),
  );

const UNLABELLED =
  "github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, 'e2e-android')";
/** Kept workflows that start more often than decided. */
const widened = (all: Workflows) => {
  const mainOnly = JSON.stringify({ branches: ['main'] });
  const problems = ['pull-request.yml', 'codeql.yml'].flatMap((file) =>
    ['push', 'pull_request']
      .filter((event) => JSON.stringify((all[file]!['on'] as Mapping)[event]) !== mainOnly)
      .map((event) => `${file} ${event}`),
  );
  const e2e = Object.fromEntries(jobsOf(all['android-e2e.yml']!))['android-e2e'];
  return e2e?.['if'] === UNLABELLED ? problems : [...problems, 'android-e2e.yml android-e2e'];
};

describe('switched-off jobs', () => {
  it('are exactly these', () => {
    expect(offJobs(workflows)).toEqual(OFF);
  });

  it('are needed by no job that runs, and only our builds are called', () => {
    expect(jobCalls(workflows)).toEqual(CALLS);
  });

  it('leave no other job that builds a companion', () => {
    expect(companions(workflows)).toEqual([]);
  });

  it('keep the kept workflows to their events', () => {
    expect(widened(workflows)).toEqual([]);
  });
});

// A build with the feature `webdriver` lets a local page call the app's commands, and opens
// the folders of the tests (src-tauri/capabilities-extra/webdriver.json).
const TEST_BUILD =
  /webdriver|--all-features|\btauri:(build|dev):test\b|\btest-tauri\b|\btest:(pr:)?tauri\b|\btest:all\b/;
const TEST_LANE = ['pull-request.yml build_tauri_app'];
const testBuilds = (all: Workflows) =>
  Object.entries(all).flatMap(([file, workflow]) =>
    jobsOf(workflow)
      .filter(([, job]) => {
        const steps = stepsOf(job).map((step) =>
          typeof step['run'] === 'string' ? { ...step, run: code(step['run']) } : step,
        );
        return TEST_BUILD.test(JSON.stringify([{ ...job, steps }, workflow['env']]));
      })
      .map(([id]) => `${file} ${id}`),
  );

describe('the build for the WebDriver tests', () => {
  it('is made by the job of these tests alone', () => {
    expect(testBuilds(workflows)).toEqual(TEST_LANE);
  });

  it.each([
    'pnpm tauri build --features webdriver',
    'cargo build --all-features',
    'pnpm tauri:build:test',
    'bash scripts/test-tauri.sh',
  ])('is seen in a job that runs %s', (run) => {
    const job = { steps: [{ run }] };
    const all = { ...workflows, 'nvk-builds.yml': { jobs: { macos: job } } } as Workflows;
    expect(testBuilds(all)).toContain('nvk-builds.yml macos');
  });

  it('is made by no script or setting of ours', () => {
    const scriptsDir = join(APP_ROOT, 'scripts');
    const ours = readdirSync(scriptsDir).filter((name) => name.startsWith('nvk-'));
    expect(ours.length).toBeGreaterThan(5);
    const tauriDir = join(APP_ROOT, 'src-tauri');
    const settings = readdirSync(tauriDir).filter((name) => /^tauri\..*conf\.json$/.test(name));
    expect(settings).toContain('tauri.novikku.conf.json');
    const files = [
      ...ours.map((name) => join(scriptsDir, name)),
      ...settings.map((name) => join(tauriDir, name)),
    ];
    expect(files.filter((file) => TEST_BUILD.test(readFileSync(file, 'utf8')))).toEqual([]);
    const cargo = readFileSync(join(tauriDir, 'Cargo.toml'), 'utf8');
    expect(cargo.match(/^default = .*$/m)?.[0]).not.toContain('webdriver');
    const { scripts: commands } = JSON.parse(
      readFileSync(join(APP_ROOT, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    const names = Object.keys(commands).filter((name) => TEST_BUILD.test(commands[name]!));
    expect(names.sort()).toEqual(
      ['tauri:build:test', 'tauri:dev:test', 'test:all', 'test:pr:tauri', 'test:tauri'].sort(),
    );
  });
});

describe('secrets reach a script by its environment', () => {
  it('and are never written into it, not even into its comments', () => {
    expect(interpolated(workflows)).toEqual([]);
  });

  it('of the step alone', () => {
    expect(wideSecrets(workflows)).toEqual([]);
  });

  it('quoted, the tag of a release included', () => {
    const bad = scripts().filter(({ script, env }) => {
      if (/\$\{\{(?:(?!\}\}).)*\brelease_tag\b/s.test(script)) return true;
      const lines = code(script)
        .split('\n')
        .filter((line) => /\$\{?RELEASE_TAG/.test(line));
      const unquoted = lines.some(
        (line) => line.split(/\$\{?RELEASE_TAG/)[0]!.split('"').length % 2,
      );
      const unset = env['RELEASE_TAG'] !== '${{ needs.get-release.outputs.release_tag }}';
      return lines.length > 0 && (unquoted || unset);
    });
    expect(bad.map(({ where }) => where)).toEqual([]);
  });

  it('and leaves no marker in a file it writes', () => {
    const inside = scripts().filter(({ script }) =>
      [...script.matchAll(/<<-?\s*'?(\w+)'?\n([\s\S]*?)\n\1$/gm)].some(([, , body]) =>
        body!.includes('NVK'),
      ),
    );
    expect(inside.map(({ where }) => where)).toEqual([]);
  });
});

describe('secrets', () => {
  it('that a script reads are in its environment, in a shell that can read them', () => {
    const read =
      /\$\{?((?:\w*(?:SECRET|TOKEN|PASSWORD|KEY|SUPABASE|SENTRY|POSTHOG|DOCKERHUB|R2)\w*))/g;
    const problems = scripts().flatMap(({ where, job, step, script, env }) => {
      const used = [...code(script).matchAll(read)]
        .map(([, name]) => name!)
        .filter((name) => name === name.toUpperCase());
      const missing = used.filter((name) => !(name in env)).map((name) => `${where}: ${name}`);
      // PowerShell, the default on Windows, reads `$NAME` as a variable of its own.
      const windows =
        String(job['runs-on']).includes('matrix.') && !/'android'|'linux'/.test(String(step['if']));
      return used.length && windows && step['shell'] !== 'bash'
        ? [...missing, `${where}: no shell: bash`]
        : missing;
    });
    expect(problems).toEqual([]);
  });
});

describe('Sentry', () => {
  it('names no project of Readest', () => {
    const named = scripts().filter(
      ({ script, env }) =>
        /(SENTRY_(ORG|PROJECT)=|--(org|project)[ =])["']?readest/i.test(code(script)) ||
        [env['SENTRY_ORG'], env['SENTRY_PROJECT']].includes('readest'),
    );
    expect(named.map(({ where }) => where)).toEqual([]);
  });
});

// Each is a change the checks must see. It is made to the text of a real workflow.
const changed = (file: string, change: (text: string) => string): Workflows => {
  const before = read(`workflows/${file}`);
  const after = change(before);
  expect(after).not.toBe(before);
  return { ...workflows, [file]: parseYaml(after) as Mapping };
};
const replaced = (file: string, from: string, to: string) =>
  changed(file, (text) => text.replace(from, to));
/** `steps` as a new job, the last of pull-request.yml. */
const withSteps = (steps: string) =>
  changed(
    'pull-request.yml',
    (text) => `${text}\n  added:\n    runs-on: ubuntu-latest\n    steps:\n${steps}\n`,
  );

describe('the checks see', () => {
  it('the call to upload-to-r2 restored in release.yml', () => {
    const all = changed(
      'release.yml',
      (text) => `${text}\n  upload-to-r2:\n    uses: ./.github/workflows/upload-to-r2.yml\n`,
    );
    expect(jobCalls(all)).toEqual([...CALLS, 'release.yml upload-to-r2']);
  });

  it.each([
    ['a secret in another letter case', '      - run: echo ${{ Secrets.FOO }}'],
    ['the env context', '      - run: echo ${{ env.FOO }}'],
    ['the token of the run', '      - run: echo ${{ github.token }}'],
    [
      'a secret in the arguments of an action',
      '      - uses: a/b\n        with:\n          args: --token ${{ secrets.FOO }}',
    ],
    [
      'a secret in the script of an action',
      '      - uses: a/b\n        with:\n          script: log("${{ secrets.FOO }}")',
    ],
  ])('%s', (_what, steps) => {
    expect(interpolated(withSteps(steps))).toHaveLength(1);
  });

  it.each([
    [
      'job',
      () =>
        replaced(
          'pull-request.yml',
          '  build_web_app:\n',
          '  build_web_app:\n    env:\n      A: ${{ secrets.FOO }}\n',
        ),
    ],
    [
      'workflow',
      () => changed('pull-request.yml', (text) => `${text}\nenv:\n  A: \${{ secrets.FOO }}\n`),
    ],
  ])('a secret in the environment of a whole %s', (_level, all) => {
    expect(wideSecrets(all())).toHaveLength(1);
  });

  it.each([
    ['a step in flow form', 'steps:\n  - { run: "echo ${{ secrets.FOO }}" }'],
    ['steps in a flow list of their own lines', 'steps: [\n  ]'],
    ['an anchor', 'run: &a echo'],
    ['an alias', 'run: *a'],
  ])('no way past them: %s is not read', (_what, text) => {
    expect(() => parseYaml(text)).toThrow();
  });

  it.each([
    [
      'in a folder of its own',
      '      - run: make zip\n        working-directory: apps/readest-calibre-plugin',
    ],
    ['by its path', '      - run: zip -r p.zip apps/readest.koplugin'],
    ['by its package', '      - run: pnpm --filter @readest/send-to-readest-extension zip'],
  ])('a companion built in another workflow, %s', (_how, steps) => {
    expect(companions(withSteps(steps))).toEqual(['pull-request.yml added']);
  });

  it.each([
    [
      'android-e2e runs unlabelled',
      () =>
        replaced(
          'android-e2e.yml',
          "    if: github.event_name != 'pull_request' || contains(github.event.pull_request.labels.*.name, 'e2e-android')\n",
          '',
        ),
    ],
    [
      'pull-request runs on every branch',
      () => replaced('pull-request.yml', 'branches: [main]', "branches: ['**']"),
    ],
    [
      'codeql runs on every pull request',
      () =>
        replaced('codeql.yml', "  pull_request:\n    branches: ['main']\n", '  pull_request:\n'),
    ],
  ])('that %s', (_what, all) => {
    expect(widened(all())).toHaveLength(1);
  });

  it.each(
    Object.entries(OFF).flatMap(([file, jobs]) => jobs.map((job) => [file, job])),
  )('that %s no longer switches %s off', (file, job) => {
    expect(offJobs(workflows)[file]).toContain(job);
    const all = changed(file, (text) => {
      const at = text.indexOf(`\n  ${job}:\n`);
      return text.slice(0, at) + text.slice(at).replace('    if: false\n', '');
    });
    expect(offJobs(all)[file] ?? []).not.toContain(job);
  });
});

const scratch: string[] = [];
const tempDir = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'nvk-workflows-')));
  scratch.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

describe.each([
  'release.yml',
  'nightly.yml',
  'try-appimage.yml',
])('the .env.local of %s', (file) => {
  const step = () =>
    scripts().find(({ where }) => where.startsWith(file) && /\.env\.local/.test(where))!;

  /** Runs the step with each secret it asks for set to `value(name of the secret)`. */
  const envFile = (value: (secret: string) => string) => {
    const { script, env } = step();
    const dir = tempDir();
    mkdirSync(join(dir, 'apps/readest-app'), { recursive: true });
    const secrets = Object.entries(env).map(([name, expression]) => [
      name,
      value(String(expression).match(/^\$\{\{ secrets\.(\w+) \}\}$/)![1]!),
    ]);
    execFileSync('bash', ['-c', script], {
      cwd: dir,
      env: { PATH: process.env['PATH'], ...Object.fromEntries(secrets) } as NodeJS.ProcessEnv,
    });
    return readFileSync(join(dir, 'apps/readest-app/.env.local'), 'utf8').trim().split('\n');
  };

  it('holds our secrets under their own names', () => {
    expect(envFile((secret) => `value-of-${secret}`)).toEqual(
      expect.arrayContaining(
        [
          'NEXT_PUBLIC_POSTHOG_KEY',
          'NEXT_PUBLIC_POSTHOG_HOST',
          'NEXT_PUBLIC_SUPABASE_URL',
          'NEXT_PUBLIC_SUPABASE_ANON_KEY',
          'SENTRY_DSN',
          'SENTRY_AUTH_TOKEN',
          'SENTRY_ORG',
          'SENTRY_PROJECT',
        ].map((name) => `${name}=value-of-${name}`),
      ),
    );
  });

  it('names no Sentry project without our own', () => {
    const lines = envFile((secret) => (secret === 'SENTRY_AUTH_TOKEN' ? 'token' : ''));
    expect(lines).toContain('SENTRY_ORG=');
    expect(lines).toContain('SENTRY_PROJECT=');
  });

  it.each([
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  ])('writes neither Supabase line when only %s is set', (only) => {
    const lines = envFile((secret) => (secret === only ? 'x' : ''));
    expect(lines.filter((line) => line.includes('SUPABASE'))).toEqual([]);
  });
});

// The build reads the two files; it has no use for the values.
describe.skipIf(process.platform === 'win32').each(['release.yml', 'nightly.yml'])(
  'the Android step of %s',
  (file) => {
    it('writes the keystore and hands no pnpm command its values', () => {
      const { script } = scripts().find(
        ({ where, script }) => where.startsWith(file) && script.includes('keystore.properties'),
      )!;
      const dir = tempDir();
      const stub = (path: string, text: string) =>
        writeFileSync(join(dir, path), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
      for (const folder of ['bin', 'apps/readest-app', '.github/scripts'])
        mkdirSync(join(dir, folder), { recursive: true });
      stub(
        'bin/pnpm',
        'env | grep -c "^ANDROID_KEY\\|^key_" >> "$LOG"\nmkdir -p src-tauri/gen/android',
      );
      for (const name of ['git', 'node', 'cp']) stub(`bin/${name}`, 'exit 0');
      stub('.github/scripts/retry.sh', 'exit 0');
      execFileSync('bash', ['-ec', script.replace(/\$\{\{.*?\}\}/g, 'x')], {
        cwd: dir,
        stdio: 'pipe',
        env: {
          PATH: `${join(dir, 'bin')}:${process.env['PATH']}`,
          LOG: join(dir, 'log'),
          RUNNER_TEMP: dir,
          ANDROID_KEY_ALIAS: 'alias',
          ANDROID_KEY_PASSWORD: 'pass $(word)',
          ANDROID_KEY_BASE64: Buffer.from('keystore').toString('base64'),
        } as unknown as NodeJS.ProcessEnv,
      });
      const file_ = (path: string) => readFileSync(join(dir, path), 'utf8');
      expect(file_('apps/readest-app/src-tauri/gen/android/keystore.properties')).toBe(
        `keyAlias=alias\npassword=pass $(word)\nstoreFile=${dir}/keystore.jks\n`,
      );
      expect(file_('keystore.jks')).toBe('keystore');
      expect(new Set(file_('log').trim().split('\n'))).toEqual(new Set(['0']));
    });
  },
);

// What uploads the browser source maps in a build that one of these runs.
describe.skipIf(process.platform === 'win32')('upload-sourcemaps', () => {
  const upload = (values: Record<string, string>) => {
    const dir = tempDir();
    const write = (path: string, text: string) => writeFileSync(join(dir, path), text);
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'out/_next/static'), { recursive: true });
    mkdirSync(join(dir, 'node_modules/@sentry/cli'), { recursive: true });
    copyFileSync(join(APP_ROOT, 'scripts/upload-sourcemaps.mjs'), join(dir, 'scripts/upload.mjs'));
    write('package.json', '{ "version": "0.0.0" }');
    // A stand-in for sentry-cli: Node, which then runs `./sourcemaps.js`.
    write('node_modules/@sentry/cli/index.js', 'exports.getPath = () => process.execPath;');
    write(
      'sourcemaps.js',
      `require('fs').appendFileSync('calls', process.env.SENTRY_ORG + '\\n');`,
    );
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('SENTRY_')),
    );
    execFileSync(process.execPath, [join(dir, 'scripts/upload.mjs')], {
      cwd: dir,
      env: { ...env, ...values } as NodeJS.ProcessEnv,
      stdio: 'pipe',
    });
    const calls = join(dir, 'calls');
    return existsSync(calls) ? readFileSync(calls, 'utf8') : '';
  };
  const token = { SENTRY_AUTH_TOKEN: 'token' };

  it.each([
    ['organisation', { ...token, SENTRY_PROJECT: 'ours' }],
    ['project', { ...token, SENTRY_ORG: 'ours' }],
  ])('uploads nothing without our %s', (_missing, values) => {
    expect(upload(values)).toBe('');
  });

  it('uploads to our own organisation', () => {
    expect(upload({ ...token, SENTRY_ORG: 'ours', SENTRY_PROJECT: 'ours' })).toBe('ours\nours\n');
  });
});

// What runs: the jobs of a workflow that are not switched off.
const live = (all = workflows) =>
  Object.entries(all).flatMap(([file, workflow]) =>
    jobsOf(workflow)
      .filter(([, job]) => job['if'] !== 'false')
      .map(([id, job]) => ({ file, id, job, where: `${file} ${id}` })),
  );
const BUILD = /\btauri (?:android |ios )?build\b/g;
const WRAPPED = /nvk-build-env\.mjs (?:github|foss|ios-ipa|"\$CHANNEL") -- (?:\\\n\s*)?pnpm $/;
const runOf = (step: Mapping) => code(String(step['run'] ?? ''));
const builds = (step: Mapping) => new RegExp(BUILD.source).test(runOf(step));
const CHECK = './.github/actions/nvk-check';

/** Build commands that do not name their channel, and jobs that skip the checks. */
const unwrapped = (all = workflows) =>
  live(all).flatMap(({ where, job }) =>
    stepsOf(job).flatMap((step) => {
      if (String(step['uses']).startsWith('tauri-apps/tauri-action')) return [where];
      const run = runOf(step);
      return [...run.matchAll(BUILD)]
        .filter((found) => !WRAPPED.test(run.slice(0, found.index)))
        .map(() => where);
    }),
  );
const unchecked = (all = workflows) =>
  live(all)
    .filter(({ job }) => {
      const steps = stepsOf(job);
      const built = steps.findLastIndex(builds);
      if (built < 0) return false;
      const checked = steps.findIndex((step, i) => i > built && step['uses'] === CHECK);
      const uploaded = steps.findIndex((step) =>
        String(step['uses']).startsWith('actions/upload-artifact'),
      );
      return checked < 0 || (uploaded >= 0 && uploaded < checked);
    })
    .map(({ where }) => where);

describe('builds', () => {
  const names = () =>
    live()
      .filter(({ job }) => stepsOf(job).some(builds))
      .map(({ where }) => where);

  it('are these', () => {
    expect(names().sort()).toEqual([
      'android-e2e.yml android-e2e',
      'mac-runner.yml mac',
      'nvk-builds.yml android',
      'nvk-builds.yml ipa',
      'nvk-builds.yml macos',
      'release.yml nvk-android',
      'release.yml nvk-ipa',
      'release.yml nvk-linux',
      'release.yml nvk-macos',
      'release.yml nvk-windows',
      'try-appimage.yml appimage',
    ]);
  });

  it('go through nvk-build-env.mjs with a channel named', () => {
    expect(unwrapped()).toEqual([]);
  });

  // Readest's .gitignore leaves out `tauri.*.conf.json`: a file that is only on
  // this machine is not there in CI.
  it('name only config files that are committed', () => {
    const named = live().flatMap(({ job }) =>
      stepsOf(job).flatMap((step) =>
        [...runOf(step).matchAll(/--config (src-tauri\/[\w.-]+\.json)/g)].map(([, path]) => path!),
      ),
    );
    expect(named.length).toBeGreaterThan(0);
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
    ) as NodeJS.ProcessEnv;
    const tracked = execFileSync('git', ['ls-files', '--', ...named], {
      cwd: APP_ROOT,
      env,
      encoding: 'utf8',
    });
    expect(tracked.trim().split('\n').sort()).toEqual([...new Set(named)].sort());
  });

  it('are each followed by the checks, before anything is uploaded', () => {
    expect(unchecked()).toEqual([]);
  });

  it.each([
    ['a build with no channel', '      - run: pnpm tauri build', unwrapped],
    [
      'a build with no check',
      '      - run: node scripts/nvk-build-env.mjs github -- pnpm tauri build',
      unchecked,
    ],
  ])('see %s', (_what, steps, find) => {
    expect(find(withSteps(steps))).toContain('pull-request.yml added');
  });

  it('pull requests get an APK of each updater setting, an IPA and a macOS app', () => {
    const jobs = Object.fromEntries(jobsOf(workflows['nvk-builds.yml']!));
    const matrix = (jobs['android']!['strategy'] as Mapping)['matrix'] as Mapping;
    expect((matrix['include'] as Mapping[]).map((leg) => leg['channel'])).toEqual([
      'github',
      'foss',
    ]);
    const text = JSON.stringify(workflows['nvk-builds.yml']);
    expect(text).not.toMatch(/\bsecrets\b/);
  });

  it.each(['absent', 'built', 'embedded'])('the check action runs nvk-check-%s.mjs', (name) => {
    expect(read('actions/nvk-check/action.yml')).toContain(`node scripts/nvk-check-${name}.mjs`);
  });

  it.skipIf(process.platform === 'win32').each([
    ['passes', 'NVK: fine', 0],
    ['fails', 'NVK: no source tree, so the copy check did not run', 1],
  ])('the check action %s on "%s"', (_what, said, status) => {
    const action = parseYaml(read('actions/nvk-check/action.yml')) as Mapping;
    const [step] = (action['runs'] as Mapping)['steps'] as Mapping[];
    const root = tempDir();
    writeFileSync(join(root, 'node'), `#!/bin/sh\necho "${said}"\n`, { mode: 0o755 });
    const run = spawnSync('bash', ['-e', '-c', String(step!['run'])], {
      cwd: root,
      env: {
        PATH: `${root}:${process.env['PATH']}`,
        CHANNEL: 'github',
        APP: 'x',
      } as unknown as NodeJS.ProcessEnv,
    });
    expect(run.status).toBe(status);
  });
});

describe('the release', () => {
  const jobs = () => Object.fromEntries(jobsOf(workflows['release.yml']!));
  const publish = () => jobs()['nvk-publish']!;
  const PUBLISH = /gh release upload|gh api (?:-X|--method) PUT/;

  it('publishes only for a release, of a release profile, on the release environment', () => {
    expect(publish()['if']).toBe(
      "needs.nvk-plan.outputs.publish == 'true' && needs.nvk-plan.outputs.profile == 'release'",
    );
    expect(publish()['environment']).toBe('release');
  });

  it('writes to the repository and holds the updater key in that job alone', () => {
    const writers = live().filter(
      ({ file, job }) =>
        file === 'release.yml' && (job['permissions'] as Mapping)?.['contents'] === 'write',
    );
    expect(writers.map(({ id }) => id)).toEqual(['nvk-publish']);
    const keyed = live().filter(({ job }) =>
      /TAURI_SIGNING_PRIVATE_KEY|ANDROID_KEY_BASE64/.test(JSON.stringify(job)),
    );
    expect(keyed.map(({ where }) => where)).toEqual(['release.yml nvk-publish']);
  });

  const SIGNING = [
    'HAS_UPDATER_KEY',
    'HAS_ANDROID_KEY',
    'HAS_ANDROID_ALIAS',
    'HAS_ANDROID_PASSWORD',
  ];
  const gate = () =>
    stepsOf(publish()).findIndex((step) => runOf(step).includes('HAS_UPDATER_KEY'));

  it('checks for the signing secrets before it publishes anything', () => {
    const first = stepsOf(publish()).findIndex((step) => PUBLISH.test(runOf(step)));
    expect(gate()).toBeGreaterThanOrEqual(0);
    expect(first).toBeGreaterThan(gate());
  });

  it.skipIf(process.platform === 'win32').each(['', ...SIGNING])(
    'stops, and says why, when %s is not set',
    (missing) => {
      const step = stepsOf(publish())[gate()]!;
      const env = Object.fromEntries(SIGNING.map((name) => [name, String(name !== missing)]));
      const run = spawnSync('bash', ['-e', '-c', String(step['run'])], {
        encoding: 'utf8',
        env: { PATH: process.env['PATH'], ...env } as unknown as NodeJS.ProcessEnv,
      });
      expect(run.status).toBe(missing ? 1 : 0);
      if (missing) expect(run.stdout).toContain('Nothing was published');
    },
  );

  it('verifies the index before add and after join, with the expected serial', () => {
    const script = stepsOf(publish()).map(runOf).join('\n');
    const order = [
      'nvk-verify-signed.mjs" index',
      'gh release upload',
      'nvk-release-index.mjs" add',
      '--expect-serial="$serial"',
      '--expect-version="$(node -p',
      'signer sign index.json',
      'nvk-release-index.mjs" join',
      'nvk-verify-signed.mjs" index',
      'latest.json --clobber',
      'gh api -X PUT',
    ];
    let at = 0;
    for (const text of order) {
      const next = script.indexOf(text, at);
      expect(next, text).toBeGreaterThanOrEqual(at);
      at = next + 1;
    }
  });

  it('marks the portable build in its environment', () => {
    const step = stepsOf(jobs()['nvk-windows']!).find((s) => runOf(s).includes('--no-bundle'))!;
    expect((step['env'] as Mapping)['NEXT_PUBLIC_PORTABLE_APP']).toBe('true');
  });

  it('names no server, bucket, project or profile of Readest, and no crash or usage key', () => {
    const named = live()
      .filter(({ file }) => ['release.yml', 'nvk-builds.yml'].includes(file))
      .filter(({ job }) =>
        /readest\.com|readest\/readest|releases\/latest|RELEASE_R2|SENTRY|POSTHOG|SUPABASE|nonestore/i.test(
          JSON.stringify(stepsOf(job).map((step) => ({ ...step, run: runOf(step) }))),
        ),
      );
    expect(named.map(({ where }) => where)).toEqual([]);
  });
});

const actionSteps = (name: string) =>
  ((parseYaml(read(`actions/${name}/action.yml`)) as Mapping)['runs'] as Mapping)[
    'steps'
  ] as Mapping[];
const OURS = [
  'release.yml',
  'nvk-builds.yml',
  'mac-runner.yml',
  'android-e2e.yml',
  'try-appimage.yml',
  'pull-request.yml',
];
/** Steps whose failure would not stop their job. */
const lenient = (all = workflows) =>
  live(all)
    .filter(({ file }) => OURS.includes(file))
    .filter(
      ({ job }) =>
        'continue-on-error' in job || stepsOf(job).some((step) => 'continue-on-error' in step),
    )
    .map(({ where }) => where);
/** Scripts with text of the event in them, which whoever made the event chose. */
const eventText = (all = workflows) =>
  scripts(all)
    .filter(({ script }) =>
      expression('\\bgithub\\s*(?:\\.|\\[\\s*[\'\"])\\s*(?:event|head_ref)\\b').test(script),
    )
    .map(({ where }) => where);
/** Actions named by something that can be moved. */
const unpinned = (all = workflows) =>
  [
    ...Object.values(all).flatMap((workflow) =>
      jobsOf(workflow).flatMap(([, job]) => stepsOf(job)),
    ),
    ...actionSteps('nvk-setup'),
    ...actionSteps('nvk-check'),
  ]
    .map((step) => step['uses'])
    .filter((uses) => typeof uses === 'string' && !/^\.\/|@[0-9a-f]{40}$/.test(uses));
const inheriting = (all = workflows) =>
  live(all)
    .filter(({ job }) => 'secrets' in job)
    .map(({ where }) => where);
/** Jobs that run what the dependencies bring with them, and hold a secret. */
const exposed = (all = workflows) =>
  live(all)
    .filter(({ job }) => {
      const steps = stepsOf(job).filter((step) => step['if'] !== 'false');
      const building = steps.some(
        (step) =>
          step['uses'] === './.github/actions/nvk-setup' ||
          runOf(step)
            .split('\n')
            .some(
              (line) =>
                !/pnpm install .*--ignore-scripts/.test(line) &&
                /(^|\s)(pnpm|cargo)\s|\btauri (android |ios )?build\b/.test(line),
            ),
      );
      return building && /\bsecrets\./.test(JSON.stringify({ ...job, steps }));
    })
    .map(({ where }) => where);

describe('what would weaken the release', () => {
  it('no step of ours may fail quietly', () => {
    expect(lenient()).toEqual([]);
  });

  it('no script holds text of the event', () => {
    expect(eventText()).toEqual([]);
  });

  it('every action is pinned to a commit', () => {
    expect(unpinned()).toEqual([]);
  });

  it('no job hands its secrets to another workflow', () => {
    expect(inheriting()).toEqual([]);
  });

  it('no job that runs a build script holds a secret', () => {
    expect(exposed()).toEqual([]);
  });

  it.each([
    [
      'a check step that may fail',
      () =>
        replaced(
          'nvk-builds.yml',
          '      - uses: ./.github/actions/nvk-check\n',
          '      - uses: ./.github/actions/nvk-check\n        continue-on-error: true\n',
        ),
      lenient,
    ],
    [
      'the release name in a script',
      () => withSteps('      - run: echo "${{ github.event.release.name }}"'),
      eventText,
    ],
    ['an action pinned by tag', () => withSteps('      - uses: actions/checkout@v7'), unpinned],
    [
      'secrets handed to the builds',
      () =>
        replaced(
          'pull-request.yml',
          '    uses: ./.github/workflows/nvk-builds.yml\n',
          '    uses: ./.github/workflows/nvk-builds.yml\n    secrets: inherit\n',
        ),
      inheriting,
    ],
    [
      'a signing secret in a build job',
      () =>
        replaced(
          'release.yml',
          '          ABI: ${{ matrix.abi }}\n',
          '          ABI: ${{ matrix.abi }}\n          KEY: ${{ secrets.ANDROID_KEY_BASE64 }}\n',
        ),
      exposed,
    ],
  ])('the checks see %s', (_what, all, find) => {
    expect(find(all())).not.toEqual([]);
  });

  it.each([
    'absent',
    'built',
    'embedded',
  ])('the check action fails when nvk-check-%s does', (name) => {
    if (process.platform === 'win32') return;
    const root = tempDir();
    writeFileSync(join(root, 'node'), `#!/bin/sh\ncase $1 in *-${name}.mjs) exit 1 ;; esac\n`, {
      mode: 0o755,
    });
    const run = spawnSync('bash', ['-e', '-c', String(actionSteps('nvk-check')[0]!['run'])], {
      cwd: root,
      env: {
        PATH: `${root}:${process.env['PATH']}`,
        CHANNEL: 'github',
        APP: 'x',
      } as unknown as NodeJS.ProcessEnv,
    });
    expect(run.status).not.toBe(0);
  });

  it.each(['nvk-plan', 'nvk-publish'])('%s runs no install script', (id) => {
    const installs = stepsOf(Object.fromEntries(jobsOf(workflows['release.yml']!))[id]!)
      .flatMap((step) => runOf(step).split('\n'))
      .filter((line) => /pnpm (install|i)\b/.test(line));
    expect(installs.length).toBeGreaterThan(0);
    expect(installs.filter((line) => !line.includes('--ignore-scripts'))).toEqual([]);
  });
});

// Steps of the release, run with stand-ins for what they call.
describe.skipIf(process.platform === 'win32')('the steps of the release', () => {
  const jobs = () => Object.fromEntries(jobsOf(workflows['release.yml']!));
  const stepWith = (job: string, text: string) =>
    stepsOf(jobs()[job]!).find((step) => runOf(step).includes(text))!;
  const execute = (step: Mapping, root: string, env: Record<string, string> = {}) =>
    spawnSync('bash', ['-e', '-c', String(step['run'])], {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: `${join(root, 'bin')}:${process.env['PATH']}`,
        ...env,
      } as unknown as NodeJS.ProcessEnv,
    });
  const sandbox = (stubs: Record<string, string>) => {
    const root = tempDir();
    mkdirSync(join(root, 'bin'));
    for (const [name, text] of Object.entries(stubs))
      writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    return root;
  };

  it.each([
    ['the noted serial', '5', '0.1.0', 0],
    ['another serial', '6', '0.1.0', 1],
    ['a version already listed', '5', '0.1.1', 1],
  ])('the published index is taken only with %s', (_what, noted, listed, status) => {
    const blob = JSON.stringify({ sha: 'a', content: Buffer.from('x').toString('base64') });
    const root = sandbox({
      gh: `echo '${blob}'`,
      node: `echo '{"releases":[{"version":"${listed}"}]}' > index.json; echo 5`,
    });
    mkdirSync(join(root, 'app/src/novikku'), { recursive: true });
    writeFileSync(join(root, 'app/src/novikku/release-serial'), `${noted}\n`);
    const run = execute(stepWith('nvk-publish', 'jq -r .sha'), root, {
      APP: join(root, 'app'),
      TAG: 'v0.1.1',
      GITHUB_REPOSITORY: 'o/r',
    });
    expect(run.status).toBe(status);
    if (status) expect(run.stdout).toContain('Nothing was published');
  });

  it('stops before the index when what the release serves is not what was signed', () => {
    const root = sandbox({
      node: 'echo "$*" >> "$PWD/called"',
      gh: 'mkdir -p published; echo other > published/a',
    });
    mkdirSync(join(root, '.github/scripts'), { recursive: true });
    writeFileSync(join(root, '.github/scripts/retry.sh'), '#!/bin/sh\n"$@"\n', { mode: 0o755 });
    mkdirSync(join(root, 'release'));
    writeFileSync(join(root, 'release/a'), 'signed\n');
    mkdirSync(join(root, 'src/novikku'), { recursive: true });
    writeFileSync(join(root, 'src/novikku/release-serial'), '5\n');
    const run = execute(stepWith('nvk-publish', 'gh release download'), root, {
      APP: root,
      TAG: 'v0.1.1',
    });
    expect(run.status).not.toBe(0);
    expect(run.stdout).toContain('differ');
    expect(existsSync(join(root, 'called'))).toBe(false);
  });

  it.each([
    ['different names', 'b', 0],
    ['one name twice', 'a', 1],
  ])('collects the files of the build jobs, of %s', (_what, second, status) => {
    const root = sandbox({});
    for (const [artifact, name] of [
      ['one', 'a'],
      ['two', second],
    ] as const) {
      mkdirSync(join(root, 'artifacts', artifact), { recursive: true });
      writeFileSync(join(root, 'artifacts', artifact, name), artifact);
    }
    expect(execute(stepWith('nvk-publish', 'artifacts/'), root).status).toBe(status);
  });

  it('checks the files before anything is signed', () => {
    const script = stepsOf(jobs()['nvk-publish']!).map(runOf).join('\n');
    const checked = script.indexOf('nvk-release-manifest.mjs" check');
    expect(checked).toBeGreaterThanOrEqual(0);
    expect(script.indexOf('apksigner')).toBeGreaterThan(checked);
    expect(script.indexOf('signer sign')).toBeGreaterThan(checked);
  });

  it('plans with the environment, the branch and the index checked', () => {
    const plan = jobs()['nvk-plan']!;
    expect((plan['permissions'] as Mapping)['actions']).toBe('read');
    for (const text of ['environments/release', 'nvk-release-plan.mjs index ']) {
      const step = stepWith('nvk-plan', text);
      expect(step['if'], text).toBe("steps.plan.outputs.publish == 'true'");
    }
    expect(runOf(stepWith('nvk-plan', 'environments/release'))).toContain(
      'compare/main...$GITHUB_SHA',
    );
  });

  it('stops when the environment cannot be read', () => {
    const root = sandbox({ gh: 'exit 1', node: 'exit 0' });
    const run = execute(stepWith('nvk-plan', 'environments/release'), root, {
      RUNNER_TEMP: root,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_SHA: 'a',
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('release environment');
  });

  it('takes the serial from a committed file, never from a variable', () => {
    expect(JSON.stringify(workflows['release.yml'])).not.toMatch(/\bvars\./);
    expect(readFileSync(join(APP_ROOT, 'src/novikku/release-serial'), 'utf8')).toMatch(/^\d+\n$/);
  });

  it('restores no cache in a build that will be published', () => {
    const cached = actionSteps('nvk-setup').filter((step) =>
      String(step['uses']).startsWith('Swatinem/rust-cache'),
    );
    expect(cached.map((step) => step['if'])).toEqual(["inputs.cache != 'false'"]);
    const setups = jobsOf(workflows['release.yml']!).flatMap(([id, job]) =>
      stepsOf(job)
        .filter((step) => step['uses'] === './.github/actions/nvk-setup')
        .map((step) => [id, (step['with'] as Mapping)['cache']]),
    );
    expect(setups).toHaveLength(5);
    for (const [id, cache] of setups)
      expect(cache, String(id)).toBe("${{ needs.nvk-plan.outputs.publish != 'true' }}");
  });

  it('gives each Android leg a cache of its own', () => {
    const builds = jobsOf(workflows['nvk-builds.yml']!).find(([id]) => id === 'android')![1];
    const setup = stepsOf(builds).find((s) => s['uses'] === './.github/actions/nvk-setup')!;
    expect((setup['with'] as Mapping)['cache-key']).toBe('nvk-android-${{ matrix.channel }}');
  });
});

// The Maintainer's own Mac runs jobs here. The repository is public, so no code of a
// fork may reach it, and it keeps its state from one job to the next.
// A bot's branch is in this repository, but may bring code of third parties.
const OUR_PULL_REQUESTS =
  '${{ github.event.pull_request.head.repo.full_name == github.repository && github.event.pull_request.user.type != \'Bot\' && fromJSON(\'["self-hosted", "macOS", "ARM64"]\') || \'macos-latest\' }}';
const OWN_MAC: Record<string, Node> = {
  'mac-runner.yml mac': ['self-hosted', 'macOS', 'ARM64'],
  'nvk-builds.yml macos': OUR_PULL_REQUESTS,
};
const HOSTED = /^(ubuntu|macos|windows)-[\w.-]+$|^xcode-27$/;
const valuesOf = (node: Node | undefined, key: string): Node[] =>
  node && typeof node === 'object'
    ? Object.entries(node).flatMap(([name, value]) =>
        name === key && !Array.isArray(node) ? [value].flat() : valuesOf(value, key),
      )
    : [];
/** The labels a job may ask for. An expression not read here is a label of its own. */
const labelsOf = (job: Mapping): Node[] => {
  const on = job['runs-on'] ?? null;
  if (typeof on !== 'string') return [on].flat();
  const key = on.match(/^\$\{\{ matrix\.(?:config\.)?(\w+) \}\}$/)?.[1];
  if (key) {
    const values = valuesOf(job['strategy'], key);
    return values.length ? values : [on];
  }
  const choice = on.match(/^\$\{\{ \(matrix\.\w+ == '\w+' && '([^']+)'\) \|\| '([^']+)' \}\}$/);
  return choice ? choice.slice(1) : [on];
};
/** What every job that could reach a machine of our own asks for. A label of such a machine
 * is enough to get one, so any label that is not GitHub's counts. */
const ownMachines = (all: Workflows) =>
  Object.fromEntries(
    Object.entries(all).flatMap(([file, workflow]) =>
      jobsOf(workflow)
        .filter(([, job]) => 'runs-on' in job || !('uses' in job))
        .filter(([, job]) => !labelsOf(job).every((label) => HOSTED.test(String(label))))
        .map(([id, job]) => [`${file} ${id}`, job['runs-on'] ?? null]),
    ),
  );
const MAY_START = ['pull_request', 'push', 'workflow_call', 'workflow_dispatch'];
/** Events that would start such a job and must not, through a calling workflow too. */
const wrongStarts = (all: Workflows) => {
  const eventsOf = (file: string): string[] => [
    ...Object.keys(all[file]!['on'] as Mapping),
    ...Object.keys(all).flatMap((caller) =>
      jobsOf(all[caller]!).some(([, job]) => job['uses'] === `./.github/workflows/${file}`)
        ? eventsOf(caller)
        : [],
    ),
  ];
  const files = new Set(Object.keys(ownMachines(all)).map((where) => where.split(' ')[0]!));
  return [...files].flatMap((file) =>
    eventsOf(file)
      .filter((event) => !MAY_START.includes(event))
      .map((event) => `${file} ${event}`),
  );
};

const MAC_SCRIPT = 'scripts/nvk-mac-runner.sh';
const macScript = () => (existsSync(join(GITHUB, MAC_SCRIPT)) ? read(MAC_SCRIPT) : '');
/** What a job on the Mac is made of, next to its workflow. */
const macParts = () => ({
  script: macScript(),
  setup: actionSteps('nvk-setup'),
  check: actionSteps('nvk-check'),
});
const is = (value: Node | undefined, wanted: Node) =>
  JSON.stringify(value) === JSON.stringify(wanted);
const broken = (rules: Record<string, boolean>) =>
  Object.keys(rules).filter((rule) => !rules[rule]);
// The conditions that keep a step off the Mac. An input of nvk-setup exists in that action
// only: in a job it is empty, and `inputs.cache != 'false'` holds.
const JOB_OFF = [
  "runner.environment != 'self-hosted'",
  "${{ runner.environment != 'self-hosted' }}",
];
const SETUP_OFF = [
  "inputs.preinstalled != 'true'",
  "inputs.cache != 'false'",
  "inputs.android == 'true'",
  "runner.os == 'Windows'",
];
const onTheMac = (steps: Mapping[], off: string[]) =>
  steps.filter((step) => !off.includes(String(step['if'])));
const MAC_ACTIONS = [
  'actions/checkout',
  'actions/setup-node',
  'pnpm/action-setup',
  './.github/actions/nvk-setup',
  './.github/actions/nvk-check',
];
// The one place that stops a process, by the number that `lsof` gave for this checkout.
const KILL = 'kill "-$signal" "$pid" 2>/dev/null';
/** What holds for every step that the Mac runs, wherever it is written. */
const stepRules = (steps: Mapping[], allowed = ''): Record<string, boolean> => {
  const program = steps.map(runOf).join('\n').replace(allowed, '');
  return {
    'has no sudo': !/\bsudo\b/.test(program),
    'installs no tool':
      !/playwright install|\brustup (toolchain|target|component|default|update|self|override)|\bcargo (install|binstall)|\b(npm|pnpm) (i|install|add) (-g|--global)|\bbrew\s|downloadPlatform|xcode-select|sh\.rustup\.rs/.test(
        program,
      ),
    'stops nothing by its name or port': !/\b(kill|pkill|killall|pgrep|fuser)\b/.test(program),
    'prints no environment':
      !/\bprintenv\b|\bps\s+[a-z]*e[a-z]*(\s|$)|\bps\s[^\n|;]*-[A-Za-z]*E|process\.env\b(?![.[])|(^|[;&|({])\s*(env( -\w+)*|set|export|export -p|declare( -[a-z]+)?|typeset|compgen -[ev])\s*($|[;&|)}>])/m.test(
        program,
      ),
    'writes no expression into a script': steps.every(
      (step) => !String(step['run'] ?? '').includes('${{'),
    ),
    'sends nothing by itself': !/\b(curl|wget|scp|sftp|ssh|rsync|gh)\s/.test(program),
    'uses no other action': steps.every(
      (step) =>
        !('uses' in step) ||
        MAC_ACTIONS.includes(String(step['uses']).replace(/@[0-9a-f]{40}$/, '')),
    ),
  };
};
const CLEAN_IF: Record<string, string> = {
  'mac-runner.yml mac': 'always()',
  'nvk-builds.yml macos': "always() && runner.environment == 'self-hosted'",
};
/** The rules of the Mac that a workflow, an action or the script breaks. */
const macProblems = (all: Workflows, change: Partial<ReturnType<typeof macParts>> = {}) => {
  const { script, setup, check } = { ...macParts(), ...change };
  const jobProblems = Object.keys(OWN_MAC).flatMap((where) => {
    const [file, id] = where.split(' ') as [string, string];
    const workflow = all[file]!;
    const job = Object.fromEntries(jobsOf(workflow))[id]!;
    const steps = onTheMac(stepsOf(job), JOB_OFF);
    const last = steps.at(-1)!;
    const text = JSON.stringify(workflow);
    return broken({
      ...stepRules(steps),
      // Its own permissions replace those of the workflow.
      'may only read the code': is(job['permissions'] ?? workflow['permissions'], {
        contents: 'read',
      }),
      'names no secret': !/\bsecrets\b|github(\.|\[')token|GITHUB_TOKEN/i.test(text),
      'dumps no context': !/\btoJSON\b/i.test(text),
      'keeps no login in the checkout': steps
        .filter((step) => String(step['uses']).startsWith('actions/checkout@'))
        .every(
          (step) => (step['with'] as Mapping | undefined)?.['persist-credentials'] === 'false',
        ),
      'sets up no Android': steps.every(
        (step) => !('android' in ((step['with'] ?? {}) as Mapping)),
      ),
      'has a timeout': /^\d+$/.test(String(job['timeout-minutes'])),
      'always cleans up last':
        last['if'] === CLEAN_IF[where] && runOf(last).includes(`${MAC_SCRIPT}" clean`),
    }).map((rule) => `${where}: ${rule}`);
  });
  const own = all['mac-runner.yml']!;
  const setupSteps = onTheMac(setup, SETUP_OFF);
  const setupText = setupSteps.map(runOf).join('\n');
  const withs = setupSteps.map((step) => (step['with'] ?? {}) as Mapping);
  return [
    ...jobProblems,
    ...broken({
      'starts on try/ branches': is((own['on'] as Mapping)['push'], { branches: ['try/**'] }),
      'replaces the last run of its branch': is(own['concurrency'], {
        group: 'mac-runner-${{ github.ref }}',
        'cancel-in-progress': 'true',
      }),
    }).map((rule) => `mac-runner.yml: ${rule}`),
    ...broken({
      ...stepRules(setupSteps),
      'keeps pnpm and the build out of the home folder':
        withs.flatMap((inputs) => inputs['dest'] ?? []).join() ===
          "${{ inputs.preinstalled == 'true' && format('{0}/setup-pnpm', runner.temp) || '~/setup-pnpm' }}" &&
        setupText.includes('echo "pnpm_config_store_dir=$RUNNER_TOOL_CACHE/pnpm-store"\n') &&
        setupText.includes('echo "CARGO_TARGET_DIR=$GITHUB_WORKSPACE/target"\n'),
      'saves no cache': withs.every((inputs) =>
        [undefined, "${{ inputs.cache != 'false' && 'pnpm' || '' }}"].includes(
          inputs['cache'] as string | undefined,
        ),
      ),
    }).map((rule) => `nvk-setup: ${rule}`),
    ...broken(stepRules(check)).map((rule) => `nvk-check: ${rule}`),
    ...broken(stepRules([{ run: script }], KILL)).map((rule) => `script: ${rule}`),
  ];
};
/** A change after the line that starts a job, so that it is made in that job. */
const inJob = (where: string, from: string | RegExp, to: string) => {
  const [file, id] = where.split(' ') as [string, string];
  return changed(file, (text) => {
    const at = text.indexOf(`\n  ${id}:\n`);
    return text.slice(0, at) + text.slice(at).replace(from, () => to);
  });
};
const setupWith = (from: string, to: string) => {
  const before = read('actions/nvk-setup/action.yml');
  const after = before.replace(from, () => to);
  expect(after).not.toBe(before);
  return ((parseYaml(after) as Mapping)['runs'] as Mapping)['steps'] as Mapping[];
};

describe("the Maintainer's Mac", () => {
  it('runs these two jobs, the second for our own pull requests alone', () => {
    expect(ownMachines(workflows)).toEqual(OWN_MAC);
  });

  it('is named by no other workflow', () => {
    const naming = Object.keys(workflows).filter((file) =>
      JSON.stringify(workflows[file]).includes('self-hosted'),
    );
    expect(naming).toEqual(['mac-runner.yml', 'nvk-builds.yml']);
  });

  it('is started by no event that runs with rights or without a person', () => {
    expect(wrongStarts(workflows)).toEqual([]);
  });

  it('runs both jobs, their actions and their script under its rules', () => {
    expect(macProblems(workflows)).toEqual([]);
  });

  it.each([
    ['a third job', 'ubuntu-latest', '[self-hosted, macOS, ARM64]'],
    ['a job that names one label of it', 'ubuntu-latest', 'ARM64'],
    ['a job in a group of runners', 'ubuntu-latest', '\n      group: ours'],
  ])('the check sees %s', (_what, from, to) => {
    const all = changed('codeql.yml', (text) => text.replace(`runs-on: ${from}`, `runs-on: ${to}`));
    expect(ownMachines(all)).not.toEqual(OWN_MAC);
  });

  it.each([
    ['every pull request sent to it', /runs-on: \$\{\{ github\.event.*/, 'runs-on: [self-hosted]'],
    ['a wider condition', "|| 'macos-latest'", "|| 'self-hosted'"],
    ['another comparison', 'full_name == github.repository', 'full_name != github.repository'],
    [
      'the pull requests of bots sent to it',
      " && github.event.pull_request.user.type != 'Bot'",
      '',
    ],
    [
      'one bot alone kept off it',
      "github.event.pull_request.user.type != 'Bot'",
      "github.event.pull_request.user.login != 'dependabot[bot]'",
    ],
  ])('the check sees %s', (_what, from, to) => {
    const all = changed('nvk-builds.yml', (text) => text.replace(from, to));
    expect(ownMachines(all)).not.toEqual(OWN_MAC);
  });

  it.each([
    'pull_request_target',
    'schedule',
    'release',
    'issue_comment',
  ])('the check sees %s, in mac-runner.yml and in the workflow that calls the builds', (event) => {
    for (const file of ['mac-runner.yml', 'pull-request.yml'])
      expect(wrongStarts(replaced(file, '\non:\n', `\non:\n  ${event}:\n`))).toHaveLength(1);
  });

  // A program, and the rule it breaks wherever the Mac runs it.
  const BAD: [string, string][] = [
    ['has no sudo', 'sudo purge'],
    ['installs no tool', 'pnpm exec playwright install chromium'],
    ['installs no tool', 'rustup update stable'],
    ['installs no tool', 'cargo install tauri-cli'],
    ['stops nothing by its name or port', 'pkill node'],
    ['stops nothing by its name or port', 'kill $(lsof -ti :3000)'],
    ['prints no environment', 'env'],
    ['prints no environment', 'env | sort'],
    ['prints no environment', 'printenv HOME'],
    ['prints no environment', 'set'],
    ['prints no environment', 'export -p'],
    ['prints no environment', 'node -p process.env'],
    ['prints no environment', 'env -0'],
    ['prints no environment', 'ps eww'],
    ['prints no environment', 'ps -E -o command'],
    ['prints no environment', 'ps -axE'],
    ['sends nothing by itself', 'curl -T target/a https://example.com'],
  ];
  const EXPRESSION: [string, string] = [
    'writes no expression into a script',
    'echo "${{ github.ref_name }}"',
  ];

  it.each(
    Object.keys(OWN_MAC).flatMap((where) =>
      [...BAD, EXPRESSION].map(([rule, line]) => [where, rule, line] as const),
    ),
  )('the check sees that %s no longer %s: %s', (where, rule, line) => {
    const all = inJob(where, '\n    steps:\n', `\n    steps:\n      - run: ${line}\n`);
    expect(macProblems(all)).toEqual([`${where}: ${rule}`]);
  });

  it.each([...BAD, EXPRESSION])('the check sees that nvk-setup no longer %s: %s', (rule, line) => {
    const setup = setupWith('\n  steps:\n', `\n  steps:\n    - run: ${line}\n`);
    expect(macProblems(workflows, { setup })).toEqual([`nvk-setup: ${rule}`]);
  });

  it.each(BAD)('the check sees that the script no longer %s: %s', (rule, line) => {
    expect(macProblems(workflows, { script: `${macScript()}\n${line}\n` })).toEqual([
      `script: ${rule}`,
    ]);
  });

  it.each(
    Object.keys(OWN_MAC).flatMap((where) =>
      (
        [
          [
            'may only read the code',
            '    timeout-minutes:',
            '    permissions:\n      contents: read\n      pull-requests: read\n    timeout-minutes:',
          ],
          [
            'names no secret',
            '    timeout-minutes:',
            '    env:\n      A: ${{ secrets.FOO }}\n    timeout-minutes:',
          ],
          [
            'dumps no context',
            '    timeout-minutes:',
            '    env:\n      A: ${{ toJSON(github) }}\n    timeout-minutes:',
          ],
          ['keeps no login in the checkout', 'persist-credentials: false', 'fetch-depth: 1'],
          ['has a timeout', /\n {4}timeout-minutes: \d+/, ''],
          ['always cleans up last', 'if: always()', 'if: success()'],
          ['always cleans up last', 'nvk-mac-runner.sh" clean', 'nvk-mac-runner.sh" port 3000'],
          ...['cache', 'cache/restore', 'cache/save', 'upload-artifact'].map((name) => [
            'uses no other action',
            '\n    steps:\n',
            `\n    steps:\n      - uses: actions/${name}@x\n`,
          ]),
        ] as [string, string | RegExp, string][]
      ).map(([rule, from, to]) => [where, rule, from, to] as const),
    ),
  )('the check sees that %s no longer %s (%s)', (where, rule, from, to) => {
    expect(macProblems(inJob(where, from, to))).toEqual([`${where}: ${rule}`]);
  });

  // An input of nvk-setup is empty in a job, so the condition holds there.
  it.each(
    Object.keys(OWN_MAC).flatMap((where) =>
      ["inputs.preinstalled != 'true'", "inputs.cache != 'false'"].map(
        (condition) => [where, condition] as const,
      ),
    ),
  )('the check sees a step of %s that "if: %s" does not keep off the Mac', (where, condition) => {
    const all = inJob(
      where,
      '\n    steps:\n',
      `\n    steps:\n      - run: sudo purge\n        if: ${condition}\n`,
    );
    expect(macProblems(all)).toEqual([`${where}: has no sudo`]);
  });

  it.each([
    "runner.environment != 'self-hosted'",
    "${{ runner.environment != 'self-hosted' }}",
  ])('leaves alone a step that "if: %s" keeps off the Mac', (condition) => {
    const all = inJob(
      'nvk-builds.yml macos',
      '\n    steps:\n',
      `\n    steps:\n      - run: sudo purge\n        if: ${condition}\n`,
    );
    expect(macProblems(all)).toEqual([]);
  });

  it.each(['token', 'head_ref'])('the check sees github[%j] in a script', (name) => {
    const steps = `      - run: echo "\${{ github['${name}'] }}"`;
    expect([...interpolated(withSteps(steps)), ...eventText(withSteps(steps))]).toHaveLength(1);
  });

  it.each(Object.keys(OWN_MAC))('the check sees that %s sets up Android', (where) => {
    const all = inJob(
      where,
      '          cache-key:',
      "          android: 'true'\n          cache-key:",
    );
    expect(macProblems(all)).toEqual([`${where}: sets up no Android`]);
  });

  it.each([
    ['mac-runner.yml: starts on try/ branches', 'mac-runner.yml', "'try/**'", "'**'"],
    [
      'mac-runner.yml: replaces the last run of its branch',
      'mac-runner.yml',
      'cancel-in-progress: true',
      'cancel-in-progress: false',
    ],
    ...Object.keys(OWN_MAC).flatMap((where) =>
      ['contents: write', 'contents: read\n  pull-requests: read'].map((to) => [
        `${where}: may only read the code`,
        where.split(' ')[0]!,
        'contents: read',
        to,
      ]),
    ),
  ] as [
    string,
    string,
    string,
    string,
  ][])('the check sees that not %s', (problem, file, from, to) => {
    expect(macProblems(replaced(file, from, to))).toEqual([problem]);
  });

  it.each([
    [
      'keeps pnpm and the build out of the home folder',
      "format('{0}/setup-pnpm', runner.temp)",
      "'~/pnpm'",
    ],
    [
      'keeps pnpm and the build out of the home folder',
      '$RUNNER_TOOL_CACHE/pnpm-store',
      '$HOME/pnpm-store',
    ],
    ['saves no cache', '        package-manager-cache: false\n', '        cache: pnpm\n'],
    [
      'uses no other action',
      '\n  steps:\n',
      '\n  steps:\n    - uses: dtolnay/rust-toolchain@29eef336d9b2848a0b548edc03f92a220660cdb8\n',
    ],
  ])('the check sees that nvk-setup no longer %s (%s)', (rule, from, to) => {
    expect(macProblems(workflows, { setup: setupWith(from, to) })).toEqual([`nvk-setup: ${rule}`]);
  });

  // dtolnay/rust-toolchain installs or updates Rust and changes its default; when it saves,
  // Swatinem/rust-cache deletes from ~/.cargo and calls sudo.
  it('keeps its own Rust: both jobs only check that it is there', () => {
    const conditions = Object.fromEntries(
      actionSteps('nvk-setup').map((step) => [String(step['uses']).split('@')[0], step['if']]),
    );
    expect(conditions['dtolnay/rust-toolchain']).toBe("inputs.preinstalled != 'true'");
    expect(conditions['Swatinem/rust-cache']).toBe("inputs.cache != 'false'");
    const setup = (file: string, id: string) =>
      stepsOf(Object.fromEntries(jobsOf(workflows[file]!))[id]!).find(
        (step) => step['uses'] === './.github/actions/nvk-setup',
      )!['with'] as Mapping;
    expect(setup('mac-runner.yml', 'mac')).toMatchObject({ preinstalled: 'true', cache: 'false' });
    expect(setup('nvk-builds.yml', 'macos')).toMatchObject({
      preinstalled: "${{ runner.environment == 'self-hosted' }}",
      cache: "${{ runner.environment != 'self-hosted' }}",
    });
  });

  it('gives away no build of its own, whose files hold its paths', () => {
    const { macos } = Object.fromEntries(jobsOf(workflows['nvk-builds.yml']!));
    const uploads = stepsOf(macos!).filter((step) => String(step['uses']).includes('upload'));
    expect(uploads.map((step) => step['if'])).toEqual(["runner.environment != 'self-hosted'"]);
  });
});

// Files of Readest's that fail on macOS alone, and the task that brings each back.
const LEFT_OUT = {
  browser: ['src/__tests__/utils/scrollable-display-math.browser.test.ts', 'P0-29'],
  e2e: ['e2e/tests/invariants/place.spec.ts', 'P0-31'],
} as const;

describe('mac-runner.yml', () => {
  const steps = () =>
    stepsOf(
      Object.fromEntries(jobsOf(workflows['mac-runner.yml'] ?? { jobs: {} }))['mac'] ?? {
        steps: [],
      },
    );
  const LANES = ['unit', 'browser', 'e2e', 'rust'];
  const MASKS = 'echo "::add-mask::$HOME"\necho "::add-mask::$(id -un)"\n';

  it('looks at the machine first, without its serial number, names or environment', () => {
    const probe = runOf(steps()[0] ?? {});
    expect(probe).toContain('sw_vers');
    expect(probe).toContain('hw.model');
    expect(probe.replace(MASKS, '')).not.toMatch(
      /system_profiler|ioreg|hostname|scutil|whoami|\bid\b|\benv\b|printenv|\bset\b|uname -[an]/,
    );
  });

  it('masks the home folder and the account name before anything else, in both jobs', () => {
    const { macos } = Object.fromEntries(jobsOf(workflows['nvk-builds.yml']!));
    for (const step of [steps()[0]!, stepsOf(macos!)[0]!])
      expect(runOf(step).startsWith(MASKS), String(step['name'])).toBe(true);
  });

  // What each step needs: an installed checkout, the browser, or the web build on a free port.
  const NEEDS: Record<string, string> = {
    lint: 'install',
    unit: 'install',
    chromium: 'install',
    browser: 'chromium',
    web: 'chromium',
    port: 'web',
    e2e: 'port',
    rustfmt: 'install',
    clippy: 'install',
    rust: 'install',
  };
  /** The check and test steps with another condition than the outcome of what they need. */
  const hindered = (all: Workflows) => {
    const { mac } = Object.fromEntries(jobsOf(all['mac-runner.yml']!));
    return Object.keys(NEEDS).filter(
      (id) =>
        stepsOf(mac!).find((step) => step['id'] === id)?.['if'] !==
        `\${{ !cancelled() && steps.${NEEDS[id]}.outcome == 'success' }}`,
    );
  };

  it('runs each check and test step whatever another one found', () => {
    expect(hindered(workflows)).toEqual([]);
    for (const id of LANES)
      expect(runOf(steps().find((step) => step['id'] === id)!)).toContain(
        `| tee "$RUNNER_TEMP/nvk-${id}.log"`,
      );
  });

  it.each([
    ['e2e', "steps.port.outcome == 'success' }}", "steps.port.outcome == 'success' && false }}"],
    [
      'browser',
      "steps.chromium.outcome == 'success' }}",
      "steps.chromium.outcome == 'success' && steps.unit.outcome == 'success' }}",
    ],
  ])('the check sees another condition of the %s step', (id, from, to) => {
    expect(hindered(replaced('mac-runner.yml', from, to))).toEqual([id]);
  });

  // Each file left out fails on macOS alone, and Linux CI still runs it.
  it('leaves out one browser test file (P0-29) and one end-to-end file (P0-31), and no other', () => {
    const lanes = Object.fromEntries(
      LANES.map((id) => [id, runOf(steps().find((step) => step['id'] === id)!)]),
    );
    const log = (id: string) => ` 2>&1 | tee "$RUNNER_TEMP/nvk-${id}.log"`;
    expect(lanes).toEqual({
      unit: `pnpm test --run${log('unit')}`,
      browser: `pnpm test:browser --exclude ${LEFT_OUT.browser[0]}${log('browser')}`,
      e2e: `pnpm test:e2e:web --reporter=list --grep-invert '${LEFT_OUT.e2e[0]
        .replace('e2e/tests/', '')
        .replaceAll('.', '\\.')}'${log('e2e')}`,
      rust: `pnpm test:rust${log('rust')}`,
    });
  });

  // What is left out on the Mac is tested there alone.
  const onLinux = (all: Workflows) => {
    const jobs = Object.fromEntries(jobsOf(all['pull-request.yml']!));
    return (
      [
        ['test_web_browser', 'pnpm test:browser'],
        ['build_web_app', 'pnpm test:e2e:web'],
      ] as const
    ).filter(
      ([job, run]) =>
        !('if' in jobs[job]!) &&
        stepsOf(jobs[job]!).some((step) => !('if' in step) && step['run'] === run),
    ).length;
  };

  it('leaves both files to Linux CI, which runs every browser and end-to-end test', () => {
    expect(onLinux(workflows)).toBe(2);
  });

  it.each([
    ['run: pnpm test:browser\n', 'run: pnpm test:browser --exclude src/a.browser.test.ts\n'],
    ['run: pnpm test:e2e:web\n', "run: pnpm test:e2e:web --grep-invert 'a'\n"],
    ['run: pnpm test:e2e:web\n', 'run: pnpm test:e2e:web\n        if: false\n'],
    ['  test_web_browser:\n', '  test_web_browser:\n    if: false\n'],
  ])('the check sees Linux CI with %j made %j', (from, to) => {
    expect(onLinux(replaced('pull-request.yml', from, to))).toBe(1);
  });

  // Without `pipefail` a failed test before `| tee` would pass.
  it('fails a step whose tests fail', () => {
    expect(workflows['mac-runner.yml']?.['defaults']).toEqual({ run: { shell: 'bash' } });
  });

  it('gives the verdict the outcome of every step', () => {
    const verdict = steps().find((step) => runOf(step).includes('" verdict'));
    expect(verdict?.['if']).toBe('${{ !cancelled() }}');
    expect(verdict?.['env']).toEqual(
      Object.fromEntries(
        ['format', 'lint', 'rustfmt', 'clippy', ...LANES, 'app', 'appcheck'].map((id) => [
          id,
          `\${{ steps.${id}.outcome }}`,
        ]),
      ),
    );
    const ids = steps().map((step) => step['id']);
    for (const id of Object.keys(verdict!['env'] as Mapping)) expect(ids).toContain(id);
  });
});

describe.skipIf(process.platform === 'win32')('the script of the Mac', () => {
  const run = (args: string[], env: Record<string, string>) =>
    spawnSync('bash', [join(GITHUB, MAC_SCRIPT), ...args], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], ...env } as unknown as NodeJS.ProcessEnv,
    });
  // As the tools print them; Vitest's and Playwright's are copied from real runs.
  const vitest = (failed: string, tests: string, errors = '') =>
    `${failed}\n\u001b[2m Test Files \u001b[22m 1 failed (1)\n\u001b[2m      Tests \u001b[22m ${tests}\n${errors}   Start at  12:01:06\n`;
  const LOGS = {
    unit: vitest('\u001b[31m FAIL \u001b[39m src/a.test.ts > adds', '1 failed | 4 passed (5)'),
    browser: vitest(' FAIL   chromium  src/b.browser.test.ts > draws', '1 failed (1)'),
    e2e: '  ✘  1 …\n\n  1 failed\n    [chromium] › e2e/tests/c.spec.ts:3:1 › opens ───\n  2 passed (4s)\n',
    rust: 'test d::reads ... FAILED\n\ntest result: FAILED. 2 passed; 1 failed; 0 ignored\n\nerror: test failed, to rerun pass `-p Readest --lib`\n',
  };
  const NO_SUITE =
    '⎯⎯⎯ Failed Suites 1 ⎯⎯⎯\n\n FAIL  src/load.test.ts [ src/load.test.ts ]\nError: Cannot find module';
  const HOOK = '⎯⎯⎯ Failed Suites 1 ⎯⎯⎯\n\n FAIL  src/hook.test.ts > group\nError: hook';
  const PASSED = {
    unit: '      Tests  5 passed (5)\n',
    browser: '      Tests  5 passed (5)\n',
    e2e: '  2 passed (4s)\n',
    rust: 'test result: ok. 3 passed; 0 failed; 0 ignored\n',
  };
  const CHECKS = ['format', 'lint', 'rustfmt', 'clippy'];
  const verdict = (branch: string, outcomes: Record<string, string>, logs = {}) => {
    const temp = tempDir();
    for (const [lane, text] of Object.entries({ ...PASSED, ...logs }))
      writeFileSync(join(temp, `nvk-${lane}.log`), text as string);
    const passed = Object.fromEntries(
      [...CHECKS, ...Object.keys(LOGS)].map((id) => [id, 'success']),
    );
    // The app is built only when nothing has failed.
    const app = Object.values(outcomes).includes('failure') ? 'skipped' : 'success';
    return run(['verdict'], {
      ...passed,
      app,
      appcheck: app,
      ...outcomes,
      GITHUB_REF_NAME: branch,
      RUNNER_TEMP: temp,
    });
  };

  it.each([
    ['unit', 'src/a.test.ts > adds'],
    ['browser', 'src/b.browser.test.ts > draws'],
    ['e2e', 'e2e/tests/c.spec.ts:3:1 › opens'],
    ['rust', 'd::reads'],
  ] as const)('calls a failing test in %s the expected red, and names it', (lane, name) => {
    const { status, stdout } = verdict('try/x-red', { [lane]: 'failure' }, { [lane]: LOGS[lane] });
    expect(stdout).toContain(`EXPECTED RED: tests failed in ${lane}.`);
    expect(stdout).toContain(name);
    expect(stdout).toContain('The app is not built');
    expect(stdout).not.toContain('::error');
    expect(status).toBe(0);
  });

  it.each([
    ['unit', 'a suite that does not load', vitest(NO_SUITE, 'no tests')],
    ['unit', 'a hook', vitest(HOOK, '1 skipped (1)')],
    ['unit', 'a suite, beside a failing test', vitest(NO_SUITE, '1 failed (1)')],
    ['browser', 'a suite, beside a failing test', vitest(NO_SUITE, '1 failed (1)')],
    [
      'unit',
      'an unhandled error, beside a failing test',
      vitest(' FAIL  src/a.test.ts > adds', '1 failed (1)', '     Errors  1 error\n'),
    ],
    [
      'unit',
      'an unhandled error, with a line like that of Playwright',
      vitest(
        '  3 failed\n    [chromium] › x\ntest result: FAILED. 0 passed; 1 failed;',
        '1 passed (1)',
        '     Errors  1 error\n',
      ),
    ],
    ['unit', 'an end without a summary', '  1 failed\n'],
    ['e2e', 'a spec that does not load', "Error: Cannot find module './zz'\n"],
    ['e2e', 'a test that printed the line', '  3 failed\n      Tests  1 failed (1)\n'],
    [
      'e2e',
      'an error outside the tests, beside a failing test',
      `${LOGS.e2e}  1 error was not a part of any test, see above for details\n`,
    ],
    [
      'e2e',
      'an interrupted test, beside a failing one',
      LOGS.e2e.replace(
        '  2 passed',
        '  1 interrupted\n    [chromium] › e2e/tests/d.spec.ts:3:1 › x ───\n  2 passed',
      ),
    ],
    ['rust', 'code that does not compile', 'error: could not compile `Readest`\n'],
    ['rust', 'a line of another tool', '      Tests  1 failed (1)\n'],
    [
      'rust',
      'a crash',
      "test d::reads ... FAILED\nerror: test failed, to rerun pass `-p Readest --lib`\n\nCaused by:\n  process didn't exit successfully: `x` (signal: 6, SIGABRT: process abort signal)\n",
    ],
  ])('does not call %s the expected red for %s', (lane, _what, log) => {
    const { status, stdout } = verdict('try/x-red', { [lane]: 'failure' }, { [lane]: log });
    expect(stdout).toMatch(new RegExp(`::error title=Broken::Broken: ${lane} `));
    expect(stdout).not.toContain('EXPECTED RED');
    expect(status).toBe(1);
  });

  it('does not call one lane red while another is broken', () => {
    const { status, stdout } = verdict(
      'try/x-red',
      { unit: 'failure', rust: 'failure' },
      { unit: LOGS.unit, rust: 'error: could not compile `Readest`\n' },
    );
    expect(stdout).toContain('Tests failed in unit.');
    expect(stdout).toMatch(/::error title=Broken::Broken: rust /);
    expect(stdout).not.toContain('EXPECTED RED');
    expect(status).toBe(1);
  });

  it('fails a red branch on which no test fails', () => {
    const { status, stdout } = verdict('try/x-red', {});
    expect(stdout).toMatch(/::error title=Not red::Not red: .*no test failed/);
    expect(status).toBe(1);
  });

  it.each([
    ['lint', {}],
    ['format', { unit: 'failure' }],
    ['clippy', { unit: 'failure' }],
  ])('says apart that %s failed on a red branch', (check, more) => {
    const { status, stdout } = verdict('try/x-red', { [check]: 'failure', ...more }, LOGS);
    expect(stdout).toMatch(
      new RegExp(
        `::error title=Not the expected red::Not the expected red: ${check} failed.*does not count`,
      ),
    );
    expect(status).toBe(1);
  });

  it('says which tests did not run on a red branch', () => {
    const { status, stdout } = verdict('try/x-red', { unit: 'failure', e2e: 'skipped' }, LOGS);
    expect(stdout).toMatch(/::error title=Not run::Not run: e2e/);
    expect(status).toBe(1);
  });

  it('expects no failure on another branch, and repeats the totals', () => {
    const green = verdict('try/x', {});
    expect(green.stdout).toContain('Tests  5 passed (5)');
    expect(green.stdout).toContain('2 passed (4s)');
    expect(green.stdout).toContain('test result: ok. 3 passed');
    expect(green.stdout).toContain('PASSED: every check and test step, and the app build.\n');
    expect(green.stdout).toContain(
      `Left out on the Mac: ${Object.values(LEFT_OUT)
        .map(([file, task]) => `${file} (${task})`)
        .join(', ')}.\n`,
    );
    expect(green.status).toBe(0);
    const red = verdict('try/x-redo', { unit: 'failure' }, LOGS);
    expect(red.stdout).toMatch(/::error title=Failed::Failed: unit\n/);
    expect(red.stdout).toContain('The app is not built');
    expect(red.stdout).not.toMatch(/EXPECTED RED|PASSED/);
  });

  it.each([
    ['app', { app: 'failure', appcheck: 'skipped' }],
    ['appcheck', { app: 'success', appcheck: 'failure' }],
  ])('does not call a run passed when %s failed', (id, outcomes) => {
    for (const branch of ['try/x', 'try/x-red']) {
      const { stdout } = verdict(branch, outcomes);
      expect(stdout).not.toMatch(/PASSED|EXPECTED RED/);
      expect(stdout).toMatch(new RegExp(`::error title=.*: ${id}\\b`));
    }
  });

  it.each([
    'unit',
    'browser',
    'e2e',
    'rust',
    'lint',
  ])('fails when %s did not run, though nothing failed', (id) => {
    const { status, stdout } = verdict('try/x', { [id]: 'skipped' });
    expect(stdout).toMatch(new RegExp(`::error title=Not run::Not run: ${id}\\b`));
    expect(stdout).not.toContain('PASSED');
    expect(status).toBe(1);
  });

  it('does not call a run passed when the app was skipped for no reason it knows', () => {
    const { status, stdout } = verdict('try/x', { app: 'skipped', appcheck: 'skipped' });
    expect(stdout).not.toContain('PASSED');
    expect(stdout).toMatch(/::error title=Not run::Not run: app appcheck/);
    expect(status).toBe(1);
  });

  it('names each tool that is missing', () => {
    const bin = tempDir();
    for (const name of ['sed', 'head', 'sort']) symlinkSync(`/usr/bin/${name}`, join(bin, name));
    const { status, stdout } = spawnSync(
      '/bin/bash',
      [join(GITHUB, MAC_SCRIPT), 'tools', 'aarch64-apple-darwin'],
      { encoding: 'utf8', env: { PATH: bin } as unknown as NodeJS.ProcessEnv },
    );
    expect(stdout).toMatch(/: cargo is not on the runner\. Wanted: Rust stable, 1\.\d+ or newer/);
    for (const tool of ['git', 'cargo', 'rustfmt', 'clippy', 'xcodebuild'])
      expect(stdout).toMatch(new RegExp(`::error title=Missing tool::Missing tool: ${tool}\\b`));
    expect(status).toBe(1);
  });

  // Its clean-up would fail, and leave a server behind for the next job.
  it.each([
    'é',
    '\\',
  ])('stops a job before it starts in a workspace with %s in its path', (name) => {
    const checkout = join(tempDir(), `a${name}b`);
    mkdirSync(checkout);
    const { status, stdout } = run(['tools'], { GITHUB_WORKSPACE: checkout });
    expect(stdout).toMatch(/::error title=Workspace path::/);
    expect(status).toBe(1);
  });

  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((done) => setTimeout(done, 50));
    expect(check()).toBe(true);
  };

  it('fails, naming the port, when something else holds it', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await waitFor(() => server.listening);
    const { port } = server.address() as { port: number };
    const root = tempDir();
    // Not spawnSync: the server is in this process.
    const child = spawn('bash', [join(GITHUB, MAC_SCRIPT), 'port', String(port)], {
      env: { PATH: process.env['PATH'], GITHUB_WORKSPACE: root } as unknown as NodeJS.ProcessEnv,
    });
    let said = '';
    child.stdout.on('data', (text) => {
      said += text;
    });
    const status = await new Promise((done) => child.on('close', done));
    server.close();
    expect(said).toMatch(new RegExp(`::error title=Port ${port} is taken::`));
    expect(status).toBe(1);
    expect(run(['port', String(port)], { GITHUB_WORKSPACE: root }).status).toBe(0);
  });

  it.skipIf(process.platform !== 'darwin')(
    'stops the processes of its checkout and no other',
    async () => {
      const [checkout, elsewhere] = [tempDir(), tempDir()];
      const inside = spawn('sleep', ['60'], { cwd: checkout });
      const outside = spawn('sleep', ['60'], { cwd: elsewhere });
      try {
        await waitFor(() => Boolean(inside.pid && outside.pid));
        // The step's own shell stands in the checkout too.
        const step = spawnSync(
          'bash',
          ['-c', `bash "${join(GITHUB, MAC_SCRIPT)}" clean; echo on`],
          {
            cwd: checkout,
            encoding: 'utf8',
            env: {
              PATH: process.env['PATH'],
              GITHUB_WORKSPACE: checkout,
            } as unknown as NodeJS.ProcessEnv,
          },
        );
        expect(step.stdout).toContain('on\n');
        await waitFor(() => inside.signalCode !== null);
        expect(outside.exitCode).toBeNull();
        expect(outside.signalCode).toBeNull();
      } finally {
        inside.kill();
        outside.kill();
      }
    },
  );

  // `/usr/sbin` is not on the PATH of every service.
  it('fails when it cannot look for the processes', () => {
    const here = tempDir();
    writeFileSync(
      join(here, 'script.sh'),
      macScript().replaceAll('/usr/sbin/lsof', '/nowhere/lsof'),
    );
    const { status, stdout } = spawnSync('bash', [join(here, 'script.sh'), 'clean'], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'],
        GITHUB_WORKSPACE: tempDir(),
      } as unknown as NodeJS.ProcessEnv,
    });
    expect(stdout).toMatch(/::error title=Missing tool::Missing tool: \/nowhere\/lsof/);
    expect(status).toBe(1);
  });

  // lsof writes these bytes another way, so nothing would be found.
  it.each(['é', '\\'])('fails in a workspace with %s in its path, and still deletes', (name) => {
    const checkout = join(tempDir(), `a${name}b`);
    mkdirSync(join(checkout, 'target'), { recursive: true });
    const { status, stdout } = run(['clean'], { GITHUB_WORKSPACE: checkout });
    expect(stdout).toMatch(/::error title=Workspace path::/);
    expect(status).toBe(1);
    expect(existsSync(join(checkout, 'target'))).toBe(false);
  });
});
