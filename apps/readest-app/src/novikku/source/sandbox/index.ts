/**
 * The runtime for JavaScript sources. A placeholder until it is written: builds
 * without the plugin runtime get sandbox.stub.ts in its place.
 *
 * Import it only as `@/novikku/source/sandbox`, which is what the alias
 * replaces. Keep the marker in code that always runs when the module is in, so
 * that scripts/nvk-check-absent.mjs can find it.
 */
export const registerSourceSandbox = (): void => {
  (globalThis as { __nvkSourceSandbox?: string }).__nvkSourceSandbox = 'NVK_MODULE:source-sandbox';
};
