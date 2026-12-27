import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppService } from '@/types/system';

/**
 * The services Readest runs are off in a Novikku build. The scan in
 * no-readest-hosts.test.ts covers the addresses; this covers what the app does
 * without them, with the switches as shipped (vitest.setup.ts turns them on for
 * upstream's tests).
 */

vi.unmock('@/novikku/readestServices');

const APP_ROOT = join(import.meta.dirname, '../../..');

const importBook = vi.hoisted(() => vi.fn());
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isWebAppPlatform: () => true,
  isTauriAppPlatform: () => false,
}));
vi.mock('@/context/EnvContext', () => {
  const env = {
    envConfig: { getAppService: async () => ({ importBook }) },
    appService: { hasWindow: false, isDesktopApp: true },
  };
  return { useEnv: () => env };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useAppRouter', () => ({ useAppRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useUserActions', () => ({ useUserActions: () => ({ handleLogout: vi.fn() }) }));
vi.mock('@/hooks/useAICredits', () => ({ useAICredits: () => null }));
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: undefined, quotas: [], customizationPurchased: false }),
}));
vi.mock('@/hooks/useTransferQueue', () => ({
  useTransferQueue: () => ({
    stats: { active: 0, pending: 0, failed: 0 },
    hasActiveTransfers: false,
    setIsTransferQueueOpen: vi.fn(),
  }),
}));
vi.mock('@/app/opds/components/CatalogManager', () => ({ CatalogManager: () => null }));

import LibraryEmptyState from '@/app/library/components/LibraryEmptyState';
import SettingsMenu from '@/app/library/components/SettingsMenu';
import { useDemoBooks } from '@/app/library/hooks/useDemoBooks';
import IntegrationsPanel from '@/components/settings/IntegrationsPanel';
import { READEST_NODE_BASE_URL, READEST_WEB_BASE_URL } from '@/services/constants';
import * as switches from '@/novikku/readestServices';
import {
  getCloudSyncProviders,
  isReadestCloudEnabled,
  isReadestCloudStorageActive,
} from '@/services/sync/cloudSyncProvider';
import { ReadestVoiceProvider } from '@/services/tts/providers/readest';
import { fetchManifest } from '@/services/wordlens/glossPacks';
import { useSettingsStore } from '@/store/settingsStore';
import { mountAdditionalFonts } from '@/styles/fonts';
import type { SystemSettings } from '@/types/settings';
import { buildAnnotationWebUrl, parseAnnotationDeepLink } from '@/utils/deeplink';
import { navigateToLogin } from '@/utils/nav';

const fetchMock = vi.fn(async () => new Response('{}'));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  useSettingsStore.setState({ settings: { version: 1 } as SystemSettings });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockClear();
  importBook.mockClear();
  localStorage.clear();
});

it('ships with every switch off', () => {
  expect(Object.keys(switches).length).toBeGreaterThan(0);
  expect(Object.entries(switches).filter(([, value]) => value !== false)).toEqual([]);
});

describe('Readest Cloud', () => {
  it.each([
    ['by default', {}],
    ['beside WebDAV', { webdav: { enabled: true } }],
    ['with a restored setting that says on', { readestCloud: { enabled: true } }],
  ])('is off %s', (_when, saved) => {
    const settings = saved as SystemSettings;
    expect(isReadestCloudEnabled(settings)).toBe(false);
    expect(isReadestCloudStorageActive(settings)).toBe(false);
    expect(getCloudSyncProviders(settings)).not.toContain('readest');
  });
});

describe('addresses', () => {
  it.each([
    ['web', READEST_WEB_BASE_URL],
    ['node', READEST_NODE_BASE_URL],
    ['Supabase', atob(process.env['NEXT_PUBLIC_DEFAULT_SUPABASE_URL_BASE64']!)],
  ])('has a dead %s address', (_name, url) => {
    expect(new URL(url).hostname).toMatch(/\.invalid$/); // never resolves (RFC 2606)
  });

  it.each(['.env.tauri', '.env.web'])('builds %s as self-hosted', (file) => {
    expect(readFileSync(join(APP_ROOT, file), 'utf8')).toMatch(
      /^NEXT_PUBLIC_SELF_HOSTED=["']?true["']?$/m,
    );
  });

  it('still reads the annotation links it writes, which Notion sync relies on', () => {
    const link = { bookHash: 'book', noteId: 'note', cfi: 'epubcfi(/6/2!/4)' };
    expect(parseAnnotationDeepLink(buildAnnotationWebUrl(link))).toMatchObject(link);
  });
});

describe('the release workflow', () => {
  const workflow = readFileSync(join(APP_ROOT, '../../.github/workflows/release.yml'), 'utf8');
  const step = workflow
    .split('- name: create .env.local file for Next.js')[1]!
    .split('- name: ')[0]!;
  const script = step.split('run: |')[1]!;
  // Only the lines that write the Supabase pair, not the step's other marked blocks.
  const blocks = [...script.matchAll(/# NVK -->\n([\s\S]*?)# NVK <--/g)].map(([, block]) => block!);
  const guard = blocks.find((block) => block.includes('SUPABASE')) ?? script;

  const envFileWith = (env: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'nvk-release-'));
    try {
      execFileSync('bash', ['-c', guard], {
        cwd: dir,
        env: { ...process.env, ...env },
      });
      const file = join(dir, '.env.local');
      return existsSync(file) ? readFileSync(file, 'utf8') : '';
    } finally {
      rmSync(dir, { recursive: true });
    }
  };

  it.each([
    ['both secrets', { SUPABASE_URL: '', SUPABASE_ANON_KEY: '' }],
    ['the key', { SUPABASE_URL: 'https://db.example.com', SUPABASE_ANON_KEY: '' }],
    ['the address', { SUPABASE_URL: '', SUPABASE_ANON_KEY: 'key' }],
  ])('writes no Supabase line without %s', (_missing, env) => {
    expect(envFileWith(env)).toBe('');
  });

  it('writes both lines when both secrets are set', () => {
    expect(envFileWith({ SUPABASE_URL: 'https://db.example.com', SUPABASE_ANON_KEY: 'key' })).toBe(
      'NEXT_PUBLIC_SUPABASE_URL=https://db.example.com\nNEXT_PUBLIC_SUPABASE_ANON_KEY=key\n',
    );
  });

  it('runs in bash on every runner, Windows included', () => {
    expect(step).toMatch(/^ {8}shell: bash\b/m);
  });
});

describe('hosted files', () => {
  it('links no CJK font without a font host', async () => {
    const doc = document.implementation.createHTMLDocument();
    await mountAdditionalFonts(doc, true);
    const hosts = [...doc.querySelectorAll('link')].map((link) => new URL(link.href).host);
    expect(hosts).toContain('cdn.jsdelivr.net');
    expect(hosts.filter((host) => !/jsdelivr|cloudflare|googleapis/.test(host))).toEqual([]);
  });

  it('asks nobody for the Word Lens packs and uses the list saved on the device', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const saved = { version: 1, packs: [] };
    const appService = {
      exists: async () => true,
      readFile: async () => JSON.stringify(saved),
      writeFile: vi.fn(),
    } as unknown as AppService;
    expect(await fetchManifest(appService, { force: true })).toEqual(saved);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(appService.writeFile).not.toHaveBeenCalled();
  });

  it("imports no demo books on a web visitor's first visit", async () => {
    renderHook(() => useDemoBooks());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(importBook).not.toHaveBeenCalled();
  });
});

describe('Readest Voice', () => {
  it('is not offered, and asks for no voices', async () => {
    const provider = new ReadestVoiceProvider(new EventTarget());
    expect(await provider.getAllVoices()).toEqual([]);
    expect(await provider.init()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('accounts', () => {
  it('has no sign-in in the library menu when signed out', () => {
    render(<SettingsMenu onPullLibrary={vi.fn()} setIsDropdownOpen={vi.fn()} />);
    expect(screen.getByText('Settings')).toBeTruthy();
    expect(screen.queryByText('Sign In')).toBeNull();
  });

  it('has no sign-in in the empty library', () => {
    render(<LibraryEmptyState onImport={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Import Books' })).toBeTruthy();
    expect(screen.queryByText('Sign in to sync your library')).toBeNull();
  });

  it('never opens the sign-in page', () => {
    const push = vi.fn();
    navigateToLogin({ push } as unknown as Parameters<typeof navigateToLogin>[0]);
    expect(push).not.toHaveBeenCalled();
  });

  it('lists the own-cloud services but not Readest Cloud', () => {
    render(<IntegrationsPanel />);
    expect(screen.getByRole('button', { name: 'WebDAV' })).toBeTruthy();
    expect(screen.queryByText('Readest Cloud')).toBeNull();
    expect(screen.queryByText(/Readest account/)).toBeNull();
  });
});
