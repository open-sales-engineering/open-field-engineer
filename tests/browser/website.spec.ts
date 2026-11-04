import { test as base, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';

const directory = resolve(import.meta.dirname, '../../sites/open-sales-engineering');
const fileUrl = pathToFileURL(join(directory, 'index.html')).href;
const test = base.extend<{ siteOrigin: string }>({
  siteOrigin: async ({ browserName }, use) => {
    expect(browserName).toBe('chromium');
    await stat(join(directory, 'index.html'));
    const app = express();
    app.use('/preview', express.static(directory));
    app.use(express.static(directory));
    const server = createServer(app);
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Website fixture did not bind.');
      await use(`http://127.0.0.1:${address.port}`);
    } finally {
      if (server.listening) {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => {
          server.close((error) => error ? reject(error) : resolve());
        });
      }
    }
  },
});

test.use({ javaScriptEnabled: false });

for (const mode of ['file', 'root', 'subpath'] as const) {
  for (const width of [320, 390, 768, 1440]) {
    test(`renders ${mode} at ${width}px without JavaScript or external requests`, async ({ page, context, request, siteOrigin }, testInfo) => {
      const errors: string[] = [];
      const external: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('requestfailed', (request) => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
      page.on('response', (response) => {
        if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
      });
      await context.route(/^https?:/, async (route) => {
        if (new URL(route.request().url()).origin === siteOrigin) await route.continue();
        else {
          external.push(route.request().url());
          await route.abort();
        }
      });
      const url = mode === 'file' ? fileUrl : `${siteOrigin}/${mode === 'subpath' ? 'preview/' : ''}`;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url, { waitUntil: 'networkidle' });
      await expect(page).toHaveTitle('Open Sales Engineering | More fieldwork. Less busywork.');
      await expect(page.getByRole('heading', { level: 1, name: /Less busywork\.\s*More fieldwork\./ })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Open Field Engineer.' })).toBeVisible();
      await expect(page.getByText('The repository is currently private. GitHub access is required.')).toBeVisible();
      await expect(page.locator('script')).toHaveCount(0);
      await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', 'assets/open-sales-engineering.svg');
      await expect(page.getByRole('link', { name: 'Open Sales Engineering home' }).locator('img'))
        .toHaveAttribute('src', 'assets/open-sales-engineering.svg');
      await expect(page.getByRole('img', { name: 'Open Field Engineer sunflower', exact: true }))
        .toHaveAttribute('src', 'assets/sunflower.svg');
      await expect(page.getByRole('link', { name: 'View the project', exact: true }))
        .toHaveAttribute('href', 'https://github.com/open-sales-engineering/open-field-engineer');
      await expect(page.getByRole('link', { name: 'Read the docs', exact: true }))
        .toHaveAttribute('href', 'https://github.com/open-sales-engineering/open-field-engineer/blob/main/docs/workflows.md');

      for (const image of await page.locator('img').all()) {
        await image.scrollIntoViewIfNeeded();
        await expect.poll(() => image.evaluate((element) =>
          element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0,
        )).toBe(true);
      }
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => Array.from(document.fonts, (font) => ({
        family: font.family.replaceAll('"', ''), status: font.status,
      })))).toEqual(expect.arrayContaining([
        { family: 'Bricolage Grotesque', status: 'loaded' },
        { family: 'Instrument Sans', status: 'loaded' },
      ]));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      const localLinks = await page.locator('[href], [src]').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('href') ?? element.getAttribute('src') ?? ''),
      );
      for (const href of new Set(localLinks)) {
        const target = new URL(href, url);
        if (target.protocol === 'https:') {
          expect(target.origin).toBe('https://github.com');
          expect(target.pathname).toMatch(/^\/open-sales-engineering(?:\/|$)/);
          continue;
        }
        if (target.hash) expect(await page.evaluate((id) => Boolean(document.getElementById(id)), target.hash.slice(1))).toBe(true);
        if (target.protocol === 'file:') expect((await readFile(fileURLToPath(target))).length).toBeGreaterThan(0);
        else expect((await request.get(target.href)).ok(), target.href).toBe(true);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForLoadState('networkidle');
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
      if (mode === 'subpath' && (width === 390 || width === 1440)) {
        await page.screenshot({ path: testInfo.outputPath(`website-${width}.png`), fullPage: true });
      }
    });
  }
}

test('keeps keyboard navigation and the full-size screenshot usable without JavaScript', async ({ page, siteOrigin }) => {
  await page.goto(`${siteOrigin}/preview/`);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await expect(skip).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${siteOrigin}/preview/#main`);
  await page.getByRole('link', { name: 'Meet Open Field Engineer', exact: true }).click();
  await expect(page).toHaveURL(`${siteOrigin}/preview/#open-field-engineer`);
  await expect(page.getByRole('heading', { name: 'Open Field Engineer.' })).toBeInViewport();
  await page.getByRole('link', { name: 'View a full-size screenshot of the Open Field Engineer workbench' }).click();
  await expect(page).toHaveURL(`${siteOrigin}/preview/assets/workbench.png`);
});

test('bundles artwork, fonts and their license notices without website packages or scripts', async () => {
  const files = await readdir(directory, { recursive: true });
  expect(files.filter((file) => /\.(?:[cm]?js|tsx?)$/.test(file) || /(?:^|\/)package(?:-lock)?\.json$/.test(file))).toEqual([]);
  for (const file of [
    'assets/open-sales-engineering.svg',
    'assets/sunflower.svg',
    'assets/workbench.png',
    'assets/fonts/BricolageGrotesque-Bold.ttf',
    'assets/fonts/InstrumentSans-Regular.ttf',
  ]) expect((await stat(join(directory, file))).size, file).toBeGreaterThan(0);
  expect(await readFile(join(directory, 'assets/LICENSE-open-field-engineer.txt'), 'utf8')).toContain('MIT License');
  for (const name of ['BricolageGrotesque', 'InstrumentSans']) {
    expect(await readFile(join(directory, `assets/fonts/licenses/${name}-OFL.txt`), 'utf8')).toContain('SIL OPEN FONT LICENSE');
  }
});
