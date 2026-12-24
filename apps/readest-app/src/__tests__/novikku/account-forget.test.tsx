// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Forgetting an own-cloud server doesn't mention Readest Cloud, which is off. */
vi.unmock('@/novikku/readestServices');

const ask = vi.hoisted(() => vi.fn(async (_message: string) => false));
vi.mock('@/context/EnvContext', () => {
  const env = { envConfig: {}, appService: { ask } };
  return { useEnv: () => env };
});
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));

import S3Form from '@/components/settings/integrations/S3Form';
import WebDAVForm from '@/components/settings/integrations/WebDAVForm';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';

afterEach(() => {
  cleanup();
  ask.mockClear();
});

describe.each([
  ['webdav', WebDAVForm, { serverUrl: 'https://dav.example.com', username: 'a', password: 'b' }],
  [
    's3',
    S3Form,
    {
      endpoint: 'https://s3.example.com',
      bucket: 'books',
      accessKeyId: 'a',
      secretAccessKey: 'b',
    },
  ],
] as const)('forgetting a %s connection', (kind, Form, saved) => {
  it('asks without naming Readest Cloud', async () => {
    useSettingsStore.setState({
      settings: { version: 1, [kind]: { enabled: false, ...saved } } as unknown as SystemSettings,
    });
    render(<Form />);
    fireEvent.click(screen.getByRole('button', { name: /Forget/ }));
    await waitFor(() => expect(ask).toHaveBeenCalled());
    expect(ask.mock.calls[0]![0]).toContain('removed from this device.');
    expect(ask.mock.calls[0]![0]).not.toContain('Readest');
  });
});
