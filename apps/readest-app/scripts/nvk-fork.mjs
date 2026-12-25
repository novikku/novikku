// What the nvk-*.mjs scripts that compare the fork with Readest share.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const APP = 'apps/readest-app';
export const LIST = 'docs/novikku/upstream-services.md';
export const RECORD = `${APP}/src/novikku/upstream.json`;
export const PRINTS = `${APP}/src/novikku/listed-fingerprints.json`;

// The app IDs (readest-lite's too), as a folder or D-Bus path, then the bare name.
// Not a host of Readest's, or of its sign-in: another address is another server.
const NAME =
  /com([._-])bilingify\1readest(-lite(?![a-z]))?|app[._-]novikku(\.lite(?![a-z]))?|(?<=[/"'])(com\/bilingify\/readest|app\/novikku)|(readest|novikku)(?!\.(com|supabase\.co)\b)/gi;
export const withoutName = (text) => text.replace(NAME, '\u00a7');

/** Files listed in section 6 of `text`, as patterns from the repository root. */
export const listedPatterns = (text) => {
  const section = text.split(/^(?=## )/m).find((part) => part.startsWith('## 6.'));
  return [...(section ?? '').matchAll(/^\| `([^`]+)`/gm)].map(([, name]) => {
    const pattern = name.startsWith('/') ? name.slice(1) : `${APP}/${name}`;
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*');
    return new RegExp(`^${escaped}$`);
  });
};

/**
 * `{ repo, git }` for the checkout at `--repo`, or the one the script is run in.
 * A git hook exports GIT_DIR and friends, which point git at another repository
 * whatever folder it is run in: they are removed first.
 */
export const openRepo = () => {
  for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];
  const at = process.argv.indexOf('--repo');
  const run = (cwd, args, input) =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      input,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  const repo = path.resolve(
    at < 0 ? run(process.cwd(), ['rev-parse', '--show-toplevel']).trim() : process.argv[at + 1],
  );
  const git = (...args) => run(repo, args);
  const tryGit = (...args) => {
    try {
      return git(...args).trim();
    } catch {
      return '';
    }
  };
  return { repo, git, tryGit, gitWithInput: (input, ...args) => run(repo, args, input) };
};

/** The arguments that are not options. */
export const positional = () => {
  const args = process.argv.slice(2);
  return args.filter((arg, i) => arg !== '--repo' && args[i - 1] !== '--repo' && !arg.startsWith('--'));
};
