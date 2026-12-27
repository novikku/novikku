import { afterEach, describe, expect, it, vi } from 'vitest';

type NvkGlobals = { __nvkBuild?: string; __nvkSourceSandbox?: string };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock('@/novikku/source/sandbox');
  vi.resetModules();
});

describe('src/novikku/buildHook.ts', () => {
  const globals = globalThis as NvkGlobals;

  it('keeps the build record and loads the modules of the build', async () => {
    delete globals.__nvkBuild;
    delete globals.__nvkSourceSandbox;
    vi.stubEnv('NVK_BUILD_RECORD', 'nvk-build-record;channel=github;end');
    vi.resetModules();
    await import('@/novikku/buildHook');
    expect(globals.__nvkBuild).toBe('nvk-build-record;channel=github;end');
    expect(globals.__nvkSourceSandbox).toBe('NVK_MODULE:source-sandbox');
  });

  it('registers the source sandbox once', async () => {
    const registerSourceSandbox = vi.fn();
    vi.doMock('@/novikku/source/sandbox', () => ({ registerSourceSandbox }));
    vi.resetModules();
    await import('@/novikku/buildHook');
    expect(registerSourceSandbox).toHaveBeenCalledTimes(1);
  });
});
