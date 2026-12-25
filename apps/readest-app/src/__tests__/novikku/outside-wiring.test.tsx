import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// What nothing else would miss: where the question about an outside link is shown,
// and that a link from outside is logged through `logUrl`.

vi.mock('@/app/reader/components/Reader', () => ({ default: () => null }));
vi.mock('@/components/ClipSignInAlert', () => ({ default: () => null }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null, envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
for (const name of [
  'useAppUrlIngress',
  'useOpenWithBooks',
  'useOpenLaunchLinks',
  'useHomeScreenWidgets',
  'useOpenShareLink',
  'useOpenDeviceLink',
  'useClipUrlIngress',
  'useRestoreLibraryOnRelaunch',
]) {
  vi.doMock(`@/hooks/${name}`, () => ({ [name]: () => {} }));
}

import { mayClipLink } from '@/novikku/outsideClips';

/** The code of a file, without its comments. */
const code = (file: string) =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

/** What each `console` call of a file is given. */
const logged = (file: string) =>
  [...code(file).matchAll(/console\.\w+\(/g)].map(({ index, input, 0: call }) => {
    const start = index + call.length;
    let end = start;
    for (let depth = 1; depth > 0; end++) {
      if (input[end] === '(') depth++;
      if (input[end] === ')') depth--;
    }
    return input.slice(start, end - 1);
  });

it('the reader shows the question', async () => {
  const { default: ReaderPage } = await import('@/app/reader/page');
  void mayClipLink('https://example.com/');
  render(<ReaderPage />);
  screen.getByText('example.com');
}, 60_000);

it('the library shows the question where it takes the links', () => {
  // Too much of the app to render here, so this reads the code.
  const page = code('src/app/library/page.tsx');
  expect(page).toMatch(/^\s*useClipUrlIngress\(\);$/m);
  expect(page).toMatch(/^\s*<OutsideClipQuestion \/>$/m);
});

describe('no link from outside is logged whole', () => {
  it.each([
    'src/app/auth/page.tsx',
    'src/app/library/page.tsx',
    'src/app/library/components/Bookshelf.tsx',
    'src/helpers/openWith.ts',
    'src/hooks/useAppUrlIngress.ts',
    'src/hooks/useClipUrlIngress.ts',
    'src/hooks/useOpenDeviceLink.ts',
    'src/hooks/useOpenLaunchLinks.ts',
    'src/hooks/useOpenShareLink.ts',
    'src/hooks/useOpenWithBooks.ts',
  ])('%s', (file) => {
    const whole = logged(file).filter((given) =>
      /\b(?:\w*(?:url|file|link|href|arg)s?)\b/i.test(
        given
          .replace(/\w+\.name\b/g, '')
          .replace(/logUrl\(\w+\)|\w+\.map\(logUrl\)/g, '')
          .replace(/'[^']*'|`[^`$]*`/g, ''),
      ),
    );
    expect(whole).toEqual([]);
  });
});
