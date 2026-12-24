// @vitest-environment node
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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

/** Every text that is run as a program: `run:`, and the `script:` of an action. */
const scripts = () =>
  names.flatMap((file) =>
    jobsOf(load(file)).flatMap(([jobId, job]) =>
      stepsOf(job).flatMap((step) => {
        const script = step['run'] ?? (step['with'] as Mapping | undefined)?.['script'];
        if (typeof script !== 'string') return [];
        const env = { ...(job['env'] as Mapping), ...(step['env'] as Mapping) };
        return [{ where: `${file} ${jobId}: ${step['name'] ?? script}`, job, step, script, env }];
      }),
    ),
  );
/** A script without the comment lines, which do nothing. */
const code = (script: string) => script.replace(/^\s*#.*$/gm, '');

const TRIGGERS: Record<string, string[]> = {
  'android-e2e.yml': ['pull_request', 'workflow_dispatch'],
  'codeql.yml': ['pull_request', 'push', 'schedule'],
  'docker-deps-check.yml': ['pull_request'],
  'docker-image.yml': ['release', 'workflow_dispatch'],
  'nightly.yml': ['workflow_dispatch'],
  'nix-build.yml': ['workflow_dispatch'],
  'nix-deps-check.yml': ['workflow_dispatch'],
  'nix-update-inputs.yml': ['workflow_dispatch'],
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

// Each builds a client of Readest's servers and publishes it.
const COMPANIONS = [
  ['release.yml', 'build-koreader-plugin'],
  ['release.yml', 'build-calibre-plugin'],
  ['release.yml', 'build-crosspoint-plugin'],
  ['release.yml', 'build-browser-extension'],
  ['nightly.yml', 'build-koreader-plugin'],
] as const;

describe('companion jobs', () => {
  it.each(COMPANIONS)('%s never runs %s', (file, id) => {
    const workflow = load(file);
    expect(Object.fromEntries(jobsOf(workflow))[id]?.['if']).toBe('false');
    for (const [, job] of jobsOf(workflow)) expect([job['needs']].flat()).not.toContain(id);
  });

  it('has no other job that builds a companion', () => {
    const builders = scripts()
      .filter(({ where, job }) => /^(release|nightly)\.yml/.test(where) && job['if'] !== 'false')
      .filter(({ script }) => /koplugin|calibre|crosspoint|send-to-readest/i.test(code(script)));
    expect(builders.map(({ where }) => where)).toEqual([]);
  });
});

describe('secrets', () => {
  it('are never written into a script, not even into its comments', () => {
    const interpolated = scripts().filter(({ script }) =>
      /\$\{\{(?:(?!\}\}).)*\bsecrets\b/s.test(script),
    );
    expect(interpolated.map(({ where }) => where)).toEqual([]);
  });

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
