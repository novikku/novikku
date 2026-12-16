import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = join(process.cwd(), 'public/locales');

// The app is Novikku. Its accounts, cloud, voices, plans and companion
// services are still Readest's, so only strings about those may say so. A
// string merged from Readest that names the app has to be renamed here, in the
// code and in every locale file.
const SERVICE =
  /Readest(?: cloud| Cloud| Voice| account| servers| Premium| Plus or Pro| browser extension| \{\{plan\}\}|’s premium features)|Send to Readest|[Ss]ign(?:ed)? in to Readest|connect to Readest\.|private Readest address|your Readest library, reading|trust Readest with|support@readest\.com/g;

const locales = readdirSync(LOCALES).map((lang) => ({
  lang,
  strings: JSON.parse(readFileSync(join(LOCALES, lang, 'translation.json'), 'utf8')) as Record<
    string,
    string
  >,
}));

describe('brand name in UI strings', () => {
  it('says Readest only for the services Readest runs', () => {
    const keys = new Set(locales.flatMap(({ strings }) => Object.keys(strings)));
    expect([...keys].filter((key) => /readest/i.test(key.replace(SERVICE, '')))).toEqual([]);
  });

  it.each(locales)('$lang names the same app as the English text', ({ strings }) => {
    const wrong = Object.entries(strings).filter(
      ([key, value]) =>
        (/readest/i.test(value) && !/readest/i.test(key)) ||
        (key.includes('Novikku') && /ريديست|রিডেস্ট/.test(value)),
    );
    expect(wrong).toEqual([]);
  });
});
