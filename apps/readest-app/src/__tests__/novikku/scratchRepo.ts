import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// Throwaway repositories for the tests of the scripts that call git. A git hook
// (pre-push runs this suite) exports GIT_DIR and friends, which point git at the
// real repository whatever folder it is run in. No command here gets them, and
// none writes before `newRepo` has seen that git is in its own folder. The
// settings a developer's environment gives git, such as signed commits, stay.
export const cleanEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith('GIT_') || /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(name),
    ),
  ) as NodeJS.ProcessEnv;

export const gitIn = (cwd: string, ...args: string[]) => {
  if (!cwd) throw new Error('git needs a folder');
  return execFileSync('git', args, {
    cwd,
    env: cleanEnv(),
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();
};

const roots: string[] = [];
export const removeRepos = () => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
};

/** A new, empty repository in a temporary folder of its own. */
export const newRepo = () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'nvk-scratch-')));
  roots.push(cwd);
  gitIn(cwd, 'init', '--quiet', '--initial-branch=main');
  const gitDir = resolve(gitIn(cwd, 'rev-parse', '--absolute-git-dir'));
  if (gitDir !== join(cwd, '.git')) throw new Error(`git is not in the scratch folder: ${gitDir}`);
  // For `git merge`, which asks for one; a CI machine has none of its own.
  gitIn(cwd, 'config', '--local', 'user.name', 't');
  gitIn(cwd, 'config', '--local', 'user.email', 't@t.invalid');
  return cwd;
};

export const write = (cwd: string, file: string, text: string) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
};

/** Writes `files`, commits everything and returns the commit. */
export const commit = (cwd: string, message: string, files: Record<string, string> = {}) => {
  for (const [file, text] of Object.entries(files)) write(cwd, file, text);
  gitIn(cwd, 'add', '--all');
  gitIn(cwd, 'commit', '--quiet', '--allow-empty', '-m', message);
  return gitIn(cwd, 'rev-parse', 'HEAD');
};

/** Runs one of scripts/*.mjs in `cwd`. */
export const runScript = (
  script: string,
  cwd: string,
  args: string[] = [],
  env: NodeJS.ProcessEnv = cleanEnv(),
) =>
  spawnSync('node', [join(import.meta.dirname, '../../../scripts', script), ...args], {
    cwd,
    env,
    encoding: 'utf8',
  });
