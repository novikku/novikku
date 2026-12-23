import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../../fixtures/base';
import { SAMPLE_EPUB } from '../../fixtures/books';
import { LibraryPage } from '../../pages/LibraryPage';

/**
 * No Novikku build may contact a server run by Readest (root AGENTS.md). The
 * scan in src/__tests__/novikku/no-readest-hosts.test.ts reads the code; this
 * watches what the app requests. It sees the browser's requests, not the ones
 * the Next.js server makes.
 */
const READEST_HOST = /(^|\.)(readest\.com|supabase\.co)$/;

/** Records every request to Readest from now on, and lets none of them leave. */
const watchReadest = async (context: BrowserContext): Promise<string[]> => {
  const requests: string[] = [];
  context.on('request', (request) => {
    if (READEST_HOST.test(new URL(request.url()).hostname)) requests.push(request.url());
  });
  await context.route(
    (url) => READEST_HOST.test(url.hostname),
    (route) => route.abort(),
  );
  return requests;
};

/** Undoes the base fixture's flag, so this is a visitor's first visit. */
const visitForTheFirstTime = (page: Page) =>
  page.addInitScript(() => window.localStorage.removeItem('demoBooksFetched'));

const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500); // a request a panel starts just after it shows
};

test.describe('no request to Readest', () => {
  test('in the library, a book and every settings tab', async ({ page, context, openBook }) => {
    test.slow(); // the dev server compiles each page on its first load
    const requests = await watchReadest(context);
    await visitForTheFirstTime(page);

    const reader = await openBook();
    await settle(page);
    expect(requests, 'library and book').toEqual([]);

    await reader.openSettings();
    const tabs = page.locator('.dialog-tabs [data-tab]');
    await expect(tabs.first()).toBeVisible();
    const names = await tabs.evaluateAll((all) => all.map((tab) => tab.getAttribute('data-tab')));
    expect(names).toEqual(expect.arrayContaining(['Font', 'Language', 'Integrations', 'TTS']));
    for (const name of names) {
      await page.locator(`.dialog-tabs [data-tab="${name}"]`).click();
      // These load only on their own page: the Word Lens packs, and every voice.
      if (name === 'Language') {
        await page.locator('[data-setting-id="settings.language.wordlens"] button').click();
        await expect(page.locator('[data-setting-id="settings.wordlens.main"]')).toBeVisible();
      } else if (name === 'TTS') {
        await page.getByRole('button', { name: 'Voice Library' }).click();
        const engines = page.getByLabel('Voice Engine').locator('option');
        await expect(engines.filter({ hasText: 'Edge TTS' }), 'other engines').toHaveCount(1);
        await expect(engines.filter({ hasText: 'Readest Voice' })).toHaveCount(0);
      }
      await settle(page);
      expect(requests, `settings: ${name}`).toEqual([]);
    }
  });

  test.describe('in Chinese', () => {
    test.use({ locale: 'zh-CN' });

    // Readest's CDN served four CJK font families, and the demo books.
    test('on a first visit and in a book', async ({ page, context }) => {
      test.slow();
      const requests = await watchReadest(context);
      await visitForTheFirstTime(page);
      await page.goto('/library');
      await expect(page.locator('html')).toHaveAttribute('lang', /^zh/);
      await settle(page);
      expect(requests, 'library').toEqual([]);

      // The page objects go by English labels, so import by position: the empty
      // library's one button, then the menu's first entry.
      await page.getByRole('main').getByRole('button').click();
      const chooser = page.waitForEvent('filechooser');
      await page.locator('.menu-container [role="menuitem"]').first().click();
      await (await chooser).setFiles(SAMPLE_EPUB);
      const library = new LibraryPage(page);
      await expect.poll(async () => (await library.savedBooks()).length).toBe(1);
      const [saved] = await library.savedBooks();

      await page.goto(`/reader/${saved!.hash}`);
      await expect(page.locator('foliate-view')).toBeAttached();
      await expect(page.locator('link[href*="misans"]').first(), 'CJK fonts load').toBeAttached();
      await settle(page);
      expect(requests, 'book').toEqual([]);
    });
  });
});

test('a signed-out reader reaches own-cloud sync and is never asked to sign in', async ({
  page,
}) => {
  const library = new LibraryPage(page);
  await library.goto();
  await expect(library.emptyState).toBeVisible();
  await expect(page.getByRole('button', { name: /sign in/i })).toHaveCount(0);

  await library.header.getByRole('button', { name: 'Settings Menu' }).click();
  const settings = page.getByRole('menuitem', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  await expect(page.getByText('Sign In', { exact: true })).toHaveCount(0);

  await settings.click();
  await page.locator('.dialog-tabs [data-tab="Integrations"]').click();
  const webdav = page.getByRole('button', { name: 'WebDAV', exact: true });
  await expect(webdav).toBeVisible();
  await expect(page.getByText('Readest Cloud', { exact: true })).toHaveCount(0);

  await webdav.click();
  await expect(page.getByPlaceholder(/https:\/\//).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect' })).toBeVisible();
  await expect(page).toHaveURL(/\/library/);
});

// Upstream sends a reader who once signed in, but no longer is, to /auth.
test('a saved "keep login" does not open the sign-in page', async ({ page }) => {
  const library = new LibraryPage(page);
  await library.goto();
  await expect(library.emptyState).toBeVisible();
  const keepLogin = () =>
    page.evaluate(
      () =>
        new Promise<boolean>((resolve, reject) => {
          const open = indexedDB.open('AppFileSystem');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction('files', 'readwrite');
            const files = tx.objectStore('files');
            const read = files.get('Settings/settings.json');
            let saved = false;
            read.onsuccess = () => {
              if (!read.result) return; // not saved yet
              const settings = JSON.parse(read.result.content);
              files.put({
                ...read.result,
                content: JSON.stringify({ ...settings, keepLogin: true }),
              });
              saved = true;
            };
            tx.oncomplete = () => {
              open.result.close();
              resolve(saved);
            };
            tx.onabort = () => reject(tx.error);
          };
        }),
    );
  await expect.poll(keepLogin).toBe(true);

  await library.goto();
  await expect(library.emptyState).toBeVisible();
  await settle(page);
  await expect(page).toHaveURL(/\/library/);
});
