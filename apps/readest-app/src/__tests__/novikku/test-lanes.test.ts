// @vitest-environment node
// The Tauri test lane replaces `process.env` with what its config names, and the app
// code it loads reads the build flags through src/novikku/flags.ts, which refuses to
// load without them.
import { expect, it } from 'vitest';
import { channelEnv } from '../../../scripts/nvk-channels.mjs';
import tauriLane from '../../../vitest.tauri.config.mts';

it('the Tauri lane gives the app code every build flag', () => {
  const define = (tauriLane as { define?: Record<string, string> }).define ?? {};
  const env = JSON.parse(define['process.env'] ?? '{}') as Record<string, string>;
  expect(env).toMatchObject(channelEnv('github'));
});
