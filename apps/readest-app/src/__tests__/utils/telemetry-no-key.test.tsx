import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const posthog = vi.hoisted(() => ({
  __loaded: false,
  init: vi.fn(),
  capture: vi.fn(),
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
  register_for_session: vi.fn(),
  identify: vi.fn(),
}));
vi.mock('posthog-js', () => ({ default: posthog }));

import { finalizeTelemetryDecision } from '@/components/Providers';
import { buildCommandRegistry } from '@/services/commandRegistry';
import { getTelemetryDecision, hasTelemetry } from '@/utils/telemetry';
import type { AppService } from '@/types/system';
import type { SystemSettings } from '@/types/settings';

const finalize = (onShowPrompt: () => void, isNewUser: boolean) =>
  finalizeTelemetryDecision({
    appService: { saveSettings: vi.fn() } as unknown as AppService,
    settings: { telemetryEnabled: true } as SystemSettings,
    isNewUser,
    onShowPrompt,
  });

const telemetryCommand = () =>
  buildCommandRegistry({ _: (key: string) => key } as Parameters<
    typeof buildCommandRegistry
  >[0]).find((item) => item.id === 'action.telemetry');

// Novikku ships without an analytics key. A build that sets
// NEXT_PUBLIC_POSTHOG_KEY gets the prompt and the switches back.
describe('analytics without a PostHog key', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([true, false])('never asks and records an opt-out (new user: %s)', (isNewUser) => {
    const onShowPrompt = vi.fn();
    finalize(onShowPrompt, isNewUser);
    expect(onShowPrompt).not.toHaveBeenCalled();
    expect(getTelemetryDecision()).toBe('opt-out');
  });

  it('does not bring back a prompt left pending', () => {
    localStorage.setItem('readest-telemetry-decision', 'pending');
    const onShowPrompt = vi.fn();
    finalize(onShowPrompt, false);
    expect(onShowPrompt).not.toHaveBeenCalled();
  });

  it('never starts PostHog', async () => {
    const { initPostHog } = await import('@/context/PHContext');
    initPostHog();
    expect(posthog.init).not.toHaveBeenCalled();
  });

  it('hides the command', () => {
    expect(hasTelemetry()).toBe(false);
    expect(telemetryCommand()?.isAvailable?.()).toBe(false);
  });

  it('prompts, starts and lists the command again once a key is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
    const onShowPrompt = vi.fn();
    finalize(onShowPrompt, true);
    expect(onShowPrompt).toHaveBeenCalledOnce();
    expect(telemetryCommand()?.isAvailable?.()).toBe(true);
    const { initPostHog } = await import('@/context/PHContext');
    initPostHog();
    expect(posthog.init).toHaveBeenCalledWith('phc_test', expect.anything());
  });
});
