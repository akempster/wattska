import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildApp } from '../apps/server/src/app.ts';

/** The page's API calls go to a server run here that requires signing in, so the other tests' server stays as it is. */
test('a server that requires signing in: nothing but the sign-in page, then the app', async ({ page }) => {
  const dir = await mkdtemp(join(tmpdir(), 'wattska-e2e-'));
  let code = '';
  const app = await buildApp({ dataDir: dir, minCountedS: 5, sourceUrl: 'https://git.example.org/me/wattska', logins: { required: true, setupCode: (c) => (code = c) } });
  try {
    await app.listen({ port: 0, host: 'localhost' });
    // The same name as the page's, so the sign-in cookie is the page's too.
    const { port } = app.server.address() as AddressInfo;
    await page.setViewportSize({ width: 412, height: 915 });
    await page.route(/\/api\//, async (r) => {
      const u = new URL(r.request().url());
      if (u.pathname.endsWith('/stream')) return r.abort();
      const to = `http://localhost:${port}`;
      // The server checks that changes come from its own page.
      const { origin, ...headers } = r.request().headers();
      return r.fulfill({ response: await r.fetch({ url: `${to}${u.pathname}${u.search}`, headers: { ...headers, ...(origin ? { origin: to } : {}) } }) });
    });

    await page.goto('/#rides');
    await expect(page.getByText('No one has an account yet')).toBeVisible();
    await expect(page.locator('nav')).toHaveCount(0);
    // Even here, whoever uses it can get the source of the version that's running.
    await expect(page.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://git.example.org/me/wattska');
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/required.png` });
    await page.getByLabel('Code from the server log').fill(code);
    await page.getByLabel('Username').fill('alice');
    await page.getByLabel('New password').fill('a long enough password');
    await page.getByRole('button', { name: 'Create account' }).click();
    // Signed in: the app, at the page asked for.
    await expect(page.locator('nav')).toContainText('alice');
    await expect(page.locator('nav a.on')).toHaveText('Rides');

    await page.goto('/#settings/account');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You need an account to use this server')).toBeVisible();
    await expect(page.locator('nav')).toHaveCount(0);

    // The computer that draws HD says what's wrong, for the script that runs it.
    const said = page.waitForEvent('console', (m) => m.text().includes('Not signed in'));
    await page.goto('/#derny');
    await page.reload();
    await said;
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
