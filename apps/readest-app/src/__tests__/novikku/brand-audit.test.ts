// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { classify } from '../../../.claude/skills/merge-upstream/brand-audit.mjs';

// The name audit of an upstream merge (the `merge-upstream` skill).

const FILE = 'apps/readest-app/src/components/About.tsx';

describe('brand-audit', () => {
  it.each([
    "href='https://apps.apple.com/app/id6738622779'",
    "const APP_STORE_ID = '6738622779';",
  ])("must fix Readest's App Store ID in %s", (line) => {
    expect(classify(FILE, line)).toBe("Must fix: Readest's App Store ID");
  });
});
