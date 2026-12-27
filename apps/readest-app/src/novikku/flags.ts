/**
 * The build flags, and the only place that reads them. scripts/nvk-build-env.mjs
 * sets them from the channel and next.config.mjs fails a build that has one
 * missing or wrong (docs/novikku/architecture.md §3.8). Each read is spelt out,
 * because Next inlines only a literal `process.env['NEXT_PUBLIC_…']`.
 *
 * A flag does not remove code. A feature a build leaves out goes behind a module
 * alias, listed in scripts/nvk-channels.mjs.
 */
const flag = <T extends string>(name: string, value: string | undefined, allowed: T[]): T => {
  if (!allowed.includes(value as T)) {
    throw new Error(`NVK: ${name} is ${value ?? 'unset'}, not one of ${allowed.join(', ')}`);
  }
  return value as T;
};

export const PLUGIN_RUNTIME =
  flag('NEXT_PUBLIC_NVK_PLUGIN_RUNTIME', process.env['NEXT_PUBLIC_NVK_PLUGIN_RUNTIME'], [
    'on',
    'off',
  ]) === 'on';

export const CF_SOLVER =
  flag('NEXT_PUBLIC_NVK_CF_SOLVER', process.env['NEXT_PUBLIC_NVK_CF_SOLVER'], ['on', 'off']) ===
  'on';

export const IOS_USER_SOURCES = flag(
  'NEXT_PUBLIC_NVK_IOS_USER_SOURCES',
  process.env['NEXT_PUBLIC_NVK_IOS_USER_SOURCES'],
  ['full', 'off'],
);

export const IOS_WEB_IMPORT = flag(
  'NEXT_PUBLIC_NVK_IOS_WEB_IMPORT',
  process.env['NEXT_PUBLIC_NVK_IOS_WEB_IMPORT'],
  ['on', 'off'],
);

export const UPDATER = flag('NEXT_PUBLIC_NVK_UPDATER', process.env['NEXT_PUBLIC_NVK_UPDATER'], [
  'on',
  'notice',
  'off',
]);

// "Later" for the App Store: no channel has purchases yet.
export const PURCHASE =
  flag('NEXT_PUBLIC_NVK_PURCHASE', process.env['NEXT_PUBLIC_NVK_PURCHASE'], ['on', 'off']) === 'on';
