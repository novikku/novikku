// What every page of the app runs for Novikku's build rules.
import { registerSourceSandbox } from '@/novikku/source/sandbox';

registerSourceSandbox();

// next.config.mjs inlines the record of what the build resolved. Keeping it in
// a global keeps it in the bundle, where scripts/nvk-check-built.mjs reads it.
(globalThis as { __nvkBuild?: string }).__nvkBuild = process.env['NVK_BUILD_RECORD'];
