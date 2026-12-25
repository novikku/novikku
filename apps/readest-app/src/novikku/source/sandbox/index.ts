/**
 * The runtime for JavaScript sources. A placeholder until it is written: builds
 * without the plugin runtime get sandbox.stub.ts in its place.
 *
 * Outside this folder, name it only as `@/novikku/source/sandbox`. Every code
 * file in the folder starts with the statement below, and workers of the module
 * are created from inside it. The rules are in scripts/nvk-channels.mjs.
 */
(globalThis as { __nvkSourceSandbox?: string }).__nvkSourceSandbox = 'NVK_MODULE:source-sandbox';

export const registerSourceSandbox = (): void => {};
