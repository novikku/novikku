// The build flags of each channel (docs/novikku/architecture.md §3.8), and what
// next.config.mjs and the nvk-*.mjs scripts share about them. No app code may
// import this file: the marker strings below would end up in the bundle.

const PREFIX = 'NEXT_PUBLIC_NVK_';
const CHANNEL = `${PREFIX}CHANNEL`;

export const FLAGS = [
  `${PREFIX}PLUGIN_RUNTIME`,
  `${PREFIX}CF_SOLVER`,
  `${PREFIX}IOS_USER_SOURCES`,
  `${PREFIX}IOS_WEB_IMPORT`,
  `${PREFIX}UPDATER`,
  `${PREFIX}PURCHASE`,
];

// In the order of FLAGS. `web` is not in the table of §3.8: a browser has no
// sources and no updater, so the web build leaves everything out.
const TABLE = {
  github: ['on', 'on', 'off', 'off', 'on', 'off'],
  foss: ['on', 'on', 'off', 'off', 'off', 'off'],
  'ios-ipa': ['off', 'on', 'full', 'on', 'notice', 'off'],
  'ios-testflight': ['off', 'off', 'full', 'on', 'off', 'off'],
  'ios-appstore': ['off', 'off', 'off', 'on', 'off', 'off'],
  web: ['off', 'off', 'off', 'off', 'off', 'off'],
};

/**
 * Modules a build leaves out unless their flag is one of `enabled`. Turbopack
 * replaces `specifier` with `stub` by an alias; webpack replaces the resolved
 * file (next.config.mjs). `marker` is a string only the real module holds.
 *
 * Rules for a module's folder, held by src/__tests__/novikku/build-modules.test.ts:
 *
 * 1. One door. Code outside the folder names it only by the exact `specifier`:
 *    no deep or relative import, `new URL(...)` or template literal into it.
 *    The Turbopack alias matches nothing else. A worker of the module is
 *    created inside the folder.
 * 2. Every code file in the folder sets the marker in a top-level statement,
 *    `(globalThis as …).__name = '<marker>';`, which no bundler may drop while
 *    it keeps other code of the file. Write the marker out in one piece and
 *    unescaped: a file can be copied into the output as it stands.
 * 3. Nothing but code. A JSON, CSS or wasm file cannot carry the marker: one
 *    needs an entry here with its own way of being left out, or stays out.
 */
export const MODULES = [
  {
    flag: `${PREFIX}PLUGIN_RUNTIME`,
    enabled: ['on'],
    specifier: '@/novikku/source/sandbox',
    stub: './src/novikku/source/sandbox.stub.ts',
    marker: 'NVK_MODULE:source-sandbox',
  },
  {
    flag: `${PREFIX}UPDATER`,
    enabled: ['on', 'notice'],
    specifier: '@/novikku/updater',
    stub: './src/novikku/updater.stub.ts',
    marker: 'NVK_MODULE:updater',
  },
];

/** A module's folder below the app's, as source maps name it. */
export const moduleFolder = ({ specifier }) => `${specifier.replace('@/', 'src/')}/`;

/** What a Phase 0 build resolves: hosts that can never exist. */
export const DEAD_ADDRESSES = {
  web: 'https://web.novikku.invalid',
  node: 'https://node.novikku.invalid',
  supabase: 'https://auth.novikku.invalid',
};

/** Every variable a build of `channel` needs. Throws on an unknown channel. */
export const channelEnv = (channel) => {
  if (!Object.hasOwn(TABLE, channel)) {
    const known = Object.keys(TABLE).join(', ');
    throw new Error(`NVK: unknown channel "${channel}". Channels: ${known}.`);
  }
  return Object.fromEntries([
    [CHANNEL, channel],
    ...FLAGS.map((name, i) => [name, TABLE[channel][i]]),
  ]);
};

const HOW = 'Build through: node scripts/nvk-build-env.mjs <channel> -- <command>';

/** Fails a build unless every flag is exactly its channel's, and the channel fits the target. */
export const checkBuildEnv = (env) => {
  const channel = env[CHANNEL];
  if (!channel) throw new Error(`NVK: ${CHANNEL} is not set. ${HOW}`);
  const expected = channelEnv(channel);
  const wrong = FLAGS.filter((name) => env[name] !== expected[name]).map(
    (name) => `${name} is ${env[name] ?? 'unset'}, not ${expected[name]}`,
  );
  const stray = Object.keys(env).filter(
    (name) => name.startsWith(PREFIX) && env[name] !== undefined && !(name in expected),
  );
  wrong.push(...stray.map((name) => `${name} is not a flag`));
  if (wrong.length) throw new Error(`NVK: channel ${channel}: ${wrong.join('; ')}. ${HOW}`);

  if ((channel === 'web') !== (env['NEXT_PUBLIC_APP_PLATFORM'] === 'web')) {
    throw new Error(`NVK: the channel of a web build is "web", and only of a web build. ${HOW}`);
  }
  // The Tauri CLI sets this for the command that builds the frontend.
  const target = env['TAURI_ENV_PLATFORM'];
  if (target && channel.startsWith('ios-') !== (target === 'ios')) {
    throw new Error(`NVK: channel ${channel} cannot be built for ${target}. ${HOW}`);
  }
};

/**
 * For `next dev` only: with no flag set at all, take the channel of the
 * platform, so `pnpm tauri dev` and `pnpm dev-web` work as before. A partly set
 * environment is checked like a build's.
 */
export const applyDevDefaults = (env) => {
  if (Object.keys(env).every((name) => !name.startsWith(PREFIX))) {
    const channel =
      env['NEXT_PUBLIC_APP_PLATFORM'] === 'web'
        ? 'web'
        : env['TAURI_ENV_PLATFORM'] === 'ios'
          ? 'ios-ipa'
          : 'github';
    Object.assign(env, channelEnv(channel));
  }
  checkBuildEnv(env);
};

/**
 * The modules the flags in `env` leave out: all whose flag is not exactly an
 * enabled value, so an unset or misspelt flag leaves the module out.
 */
export const stubbedModules = (env) =>
  MODULES.filter(({ flag, enabled }) => !enabled.includes(env[flag]));

/**
 * What this build resolved, as one string that next.config.mjs puts into the
 * bundle for nvk-check-built.mjs. The rules for which value wins follow
 * src/services/environment.ts and src/utils/supabase.ts. No key is recorded,
 * only whether one is set.
 */
export const buildRecord = (env) => {
  const fields = {
    channel: env[CHANNEL] ?? '',
    web: env['NEXT_PUBLIC_API_BASE_URL'] ?? DEAD_ADDRESSES.web,
    node: env['NEXT_PUBLIC_NODE_BASE_URL'] ?? DEAD_ADDRESSES.node,
    supabase:
      env['NEXT_PUBLIC_SUPABASE_URL'] ||
      atob(env['NEXT_PUBLIC_DEFAULT_SUPABASE_URL_BASE64'] ?? ''),
    posthog: env['NEXT_PUBLIC_POSTHOG_KEY'] ? 'set' : 'unset',
    sentry: env['SENTRY_DSN'] ? 'set' : 'unset',
    selfhosted: env['NEXT_PUBLIC_SELF_HOSTED'] === 'true' ? 'true' : 'unset',
  };
  const pairs = Object.entries(fields).map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
  return `nvk-build-record;${pairs.join(';')};end`;
};
