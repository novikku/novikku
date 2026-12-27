// @vitest-environment node
/**
 * The folders of the modules a build can leave out (MODULES in
 * scripts/nvk-channels.mjs). The Turbopack alias matches one exact specifier,
 * so there is one way into a folder, and every file in it can be told apart in
 * what a build writes.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseAst, transformWithEsbuild } from 'vite';
import { describe, expect, it } from 'vitest';
import { MODULES } from '../../../scripts/nvk-channels.mjs';

const APP_ROOT = join(import.meta.dirname, '../../..');
const SRC = join(APP_ROOT, 'src');
const SANDBOX = MODULES[0]!;
const CODE = /\.[cm]?[jt]sx?$/;

const folderOf = (module: { specifier: string }) =>
  join(APP_ROOT, module.specifier.replace('@/', 'src/'));

const filesBelow = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name));

/** The code as the bundlers get it: types gone, every import kept. */
const toJs = async (code: string, file: string) =>
  (
    await transformWithEsbuild(code, file, {
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
    })
  ).code;

type Node = { type: string; [key: string]: unknown };

const nodesOf = (value: unknown): Node[] => {
  if (Array.isArray(value)) return value.flatMap(nodesOf);
  if (!value || typeof value !== 'object') return [];
  const own = typeof (value as Node).type === 'string' ? [value as Node] : [];
  return [...own, ...Object.values(value).flatMap(nodesOf)];
};

/** Every string of a file: literals, and the fixed start of template literals. */
const stringsOf = async (code: string, file: string) =>
  nodesOf(parseAst(await toJs(code, file))).flatMap((node) => {
    if (node.type === 'Literal' && typeof node['value'] === 'string') {
      return [{ text: node['value'], partial: false }];
    }
    if (node.type !== 'TemplateLiteral') return [];
    const [head] = node['quasis'] as { value: { cooked: string | null; raw: string } }[];
    const partial = (node['expressions'] as unknown[]).length > 0;
    return [{ text: head!.value.cooked ?? head!.value.raw, partial }];
  });

/** The paths a file outside a module's folder names into it, its specifier aside. */
const otherDoors = async (code: string, file: string): Promise<string[]> => {
  const found: string[] = [];
  for (const module of MODULES) {
    const folder = folderOf(module).toLowerCase();
    if (file.toLowerCase().startsWith(`${folder}${sep}`)) continue;
    for (const { text, partial } of await stringsOf(code, file)) {
      if (text === module.specifier && !partial) continue;
      const path = text.split(/[?#]/)[0]!;
      // `new URL('a/b.ts', import.meta.url)` is relative without a `./`.
      if (!path.startsWith('.') && !path.includes('/')) continue;
      const target = path.startsWith('@/')
        ? join(SRC, path.slice(2))
        : /^\/?src\//.test(path)
          ? join(APP_ROOT, path)
          : resolve(dirname(file), path);
      const lower = target.toLowerCase().replace(/[\\/]+$/, '');
      const inside = lower === folder || lower.startsWith(`${folder}${sep}`);
      // `./source/${name}` can reach the folder from above.
      const reaches =
        partial &&
        /^(\.{1,2}|@)\//.test(path) &&
        folder.startsWith(`${lower}${path.endsWith('/') ? sep : ''}`);
      if (inside || reaches) found.push(text);
    }
  }
  return found;
};

describe('one door into a module folder', () => {
  const outside = join(SRC, 'novikku/probe.ts');
  const beside = join(SRC, 'novikku/source/probe.ts');

  it.each([
    ['a worker', "new Worker(new URL('./source/sandbox/worker.ts', import.meta.url));", outside],
    [
      'a worker by alias',
      "new Worker(new URL('@/novikku/source/sandbox/worker.ts', import.meta.url));",
      outside,
    ],
    ['a URL with no ./', "new URL('sandbox/worker.ts', import.meta.url);", beside],
    [
      'import() with a comment',
      "import(/* webpackChunkName: 'a' */ './source/sandbox/evaluator');",
      outside,
    ],
    ['a template literal', 'import(`./source/sandbox/evaluator`);', outside],
    [
      'a template with a part to fill',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the code under test
      'export const f = (n: string) => import(`./source/sandbox/${n}`);',
      outside,
    ],
    [
      'a template from above',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the code under test
      'export const f = (n: string) => import(`@/novikku/source/${n}`);',
      outside,
    ],
    ['a deep import', "import { a } from '@/novikku/source/sandbox/deep/evaluator'; a();", outside],
    ['a relative import', "import { runSource } from './sandbox'; runSource();", beside],
    [
      'a relative import from elsewhere',
      "import '../source/sandbox';",
      join(SRC, 'novikku/a/probe.ts'),
    ],
    ['the index by name', "export * from './sandbox/index';", beside],
    [
      'a JSON file',
      "import data from '@/novikku/source/sandbox/data.json'; export default data;",
      outside,
    ],
    ['a require', "require('./source/sandbox/evaluator');", outside],
    ['another case', "import '@/novikku/source/Sandbox/evaluator';", outside],
  ])('refuses %s', async (_, code, file) => {
    await expect(otherDoors(code, file)).resolves.toHaveLength(1);
  });

  it.each([
    ['the specifier', `import '${SANDBOX.specifier}'; import('${SANDBOX.specifier}');`, outside],
    ['the stub', "import './source/sandbox.stub';", outside],
    ['a sibling', "import './sandboxed'; import '@/novikku/source/sandbox-ui';", beside],
    ['a word, not a path', "export const attribute = 'sandbox';", beside],
    ['a path only in a comment', "// see './sandbox/worker.ts'\nexport {};", beside],
  ])('allows %s', async (_, code, file) => {
    await expect(otherDoors(code, file)).resolves.toEqual([]);
  });

  it('is the only way in, in the whole of src/', async () => {
    const found: string[] = [];
    for (const file of filesBelow(SRC)) {
      const name = relative(SRC, file);
      if (!CODE.test(file) || name.endsWith('.d.ts') || name.includes('__tests__')) continue;
      for (const text of await otherDoors(readFileSync(file, 'utf8'), file)) {
        found.push(`${name}: ${text}`);
      }
    }
    expect(found).toEqual([]);
  }, 60_000);
});

/** The `paths` keys of a tsconfig through which a file in src/novikku can be named. */
const aliasesInto = (paths: Record<string, string[]>) =>
  Object.entries(paths)
    .filter(([, targets]) =>
      targets.some((target) => {
        const [start = ''] = target.replace(/^\.\//, '').split('*');
        const folder = 'src/novikku/';
        return folder.startsWith(start) || start.startsWith(folder);
      }),
    )
    .map(([key]) => key);

// The door test reads `@/…` and relative paths. Another alias would be a way in
// that it does not see.
describe('the names that lead into src/novikku', () => {
  const json = (file: string) => JSON.parse(readFileSync(join(APP_ROOT, file), 'utf8'));

  it.each([
    ['./src/*'],
    ['./*'],
    ['src/novikku/*'],
    ['./src/nov*'],
    ['./src/novikku/source/sandbox'],
  ])('include an alias to %s', (target) => {
    expect(aliasesInto({ '#a': [target] })).toEqual(['#a']);
  });

  it('are only `@/*` in tsconfig.json', () => {
    const { compilerOptions } = json('tsconfig.json');
    expect(compilerOptions.baseUrl).toBeUndefined();
    expect(aliasesInto(compilerOptions.paths)).toEqual(['@/*']);
  });

  it('include no `imports` of package.json', () => {
    expect(json('package.json').imports).toBeUndefined();
  });
});

/** Whether a top-level statement assigns the marker to a property of globalThis. */
const hasLiveMarker = async (code: string, file: string, marker: string) =>
  parseAst(await toJs(code, file)).body.some((statement) => {
    const expression = (statement as unknown as { expression?: Node }).expression;
    if (expression?.type !== 'AssignmentExpression' || expression['operator'] !== '=') return false;
    const left = expression['left'] as { type: string; object?: { name?: string } };
    return (
      left.type === 'MemberExpression' &&
      left.object?.name === 'globalThis' &&
      (expression['right'] as { value?: unknown }).value === marker
    );
  });

/** What is wrong with the files of a module's folder. */
const unmarked = async (folder: string, marker: string): Promise<string[]> => {
  const problems: string[] = [];
  for (const file of filesBelow(folder)) {
    const name = relative(folder, file);
    if (!CODE.test(file)) problems.push(`${name}: not code, so it cannot carry the marker`);
    // The bytes too: a bundler may copy a file into the output as it stands, and
    // nvk-check-absent.mjs then searches it for the marker's text.
    else if (!readFileSync(file, 'utf8').includes(marker)) {
      problems.push(`${name}: the marker is not written out in one piece, unescaped`);
    } else if (!(await hasLiveMarker(readFileSync(file, 'utf8'), file, marker))) {
      problems.push(`${name}: no top-level statement sets the marker`);
    }
  }
  return problems;
};

describe('the marker in a module folder', () => {
  const marker = SANDBOX.marker;
  const live = `(globalThis as Record<string, unknown>)['__x'] = '${marker}';`;

  it.each([
    ['inside a function', `export const f = () => { ${live} };`],
    ['only exported', `export const M = '${marker}';`],
    ['only in a comment', `// ${marker}\nexport {};`],
    ['missing', 'export const runSource = () => 1;'],
  ])('is not enough %s', async (_, code) => {
    await expect(hasLiveMarker(code, 'a.ts', marker)).resolves.toBe(false);
  });

  it('is found as a top-level assignment', async () => {
    await expect(hasLiveMarker(`${live}\nexport {};`, 'a.ts', marker)).resolves.toBe(true);
  });

  it('is refused for a file that is not code', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nvk-module-'));
    try {
      writeFileSync(join(dir, 'a.ts'), live);
      writeFileSync(join(dir, 'rules.json'), '{}');
      await expect(unmarked(dir, marker)).resolves.toEqual([
        'rules.json: not code, so it cannot carry the marker',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(MODULES)('is in every file of $specifier', async (module) => {
    await expect(unmarked(folderOf(module), module.marker)).resolves.toEqual([]);
  });

  // Tree shaking and minification must not keep other code of a file and drop
  // its marker. webpack with Next's minifier; Turbopack is proved by a build.
  it('survives a minified webpack build that uses another export of the file', async () => {
    const require = createRequire(import.meta.url);
    const { webpack } = require('next/dist/compiled/webpack/webpack.js');
    const swc = require('next/dist/build/swc');
    await swc.loadBindings();
    const index = join(folderOf(SANDBOX), 'index.ts');
    const dir = mkdtempSync(join(tmpdir(), 'nvk-minify-'));
    try {
      const source = `${readFileSync(index, 'utf8')}\nexport const other = () => 'other-export';`;
      writeFileSync(join(dir, 'module.js'), await toJs(source, index));
      writeFileSync(
        join(dir, 'entry.js'),
        "import { other } from './module'; console.log(other());",
      );
      await new Promise<void>((done, fail) => {
        const compiler = webpack({
          mode: 'production',
          context: dir,
          entry: './entry.js',
          output: { path: join(dir, 'out'), filename: 'main.js' },
          optimization: { minimize: false },
        });
        compiler.run((error: Error | null) => compiler.close(() => (error ? fail(error) : done())));
      });
      const built = readFileSync(join(dir, 'out/main.js'), 'utf8');
      const { code } = await swc.minify(built, { compress: true, mangle: true });
      expect(code).toContain('other-export');
      expect(code).toContain(SANDBOX.marker);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
