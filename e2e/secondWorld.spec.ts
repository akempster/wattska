import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildApp } from '../apps/server/src/app.ts';
import { DEFAULT_SETUP } from '../packages/core/src/index.ts';
import { addWorld } from '../packages/core/src/world.ts';
import { tinyWorld } from '../packages/core/test/tinyWorld.ts';

const at = (file: string) => `/@fs${resolve(file)}`;

/**
 * The app with a second world in it. The page adds it before the app starts, and its API calls go to a
 * server run here that has it too, so the other tests' server never hears of it.
 */
test('a second world: picked, mapped, ridden in 3D and saved', async ({ page }) => {
  const remove = addWorld(tinyWorld());
  const dir = await mkdtemp(join(tmpdir(), 'neutron-e2e-'));
  const app = await buildApp({ dataDir: dir, minCountedS: 5 });
  try {
    await app.inject({ method: 'PUT', url: '/api/setups', payload: { setups: [{ ...DEFAULT_SETUP, view: 'chase' }] } });
    await page.route(/\/api\//, async (r) => {
      const q = r.request();
      const u = new URL(q.url());
      const a = await app.inject({ method: q.method() as 'GET', url: u.pathname + u.search, headers: { 'content-type': q.headers()['content-type'] ?? 'application/json' }, payload: q.postDataBuffer() ?? undefined });
      return r.fulfill({ status: a.statusCode, contentType: String(a.headers['content-type'] ?? 'application/json'), body: a.rawPayload });
    });
    await page.route('**/src/main.tsx*', async (r) => {
      const body = await (await r.fetch()).text();
      await r.fulfill({ contentType: 'text/javascript', body: `import '/e2e-world.js';\n${body}` });
    });
    await page.route('**/e2e-world.js', (r) =>
      r.fulfill({
        contentType: 'text/javascript',
        body: `import { addWorld } from '${at('packages/core/src/index.ts')}';\nimport { tinyWorld } from '${at('packages/core/test/tinyWorld.ts')}';\naddWorld(tinyWorld());`,
      }),
    );
    await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/#ride');
    await page.getByRole('button', { name: 'Use simulator' }).click();
    const route = page.locator('select:has(option[value="tiny-loop"])');
    // A course with roads to buy names this world's roads; the one that's open can be ridden.
    await route.selectOption('tiny-block');
    await expect(page.locator('.lock-note')).toContainText('Still needs South side, West side');
    await expect(page.locator('.course-map')).toContainText('of 5.7 km'); // this world's roads only
    await route.selectOption('free-tiny-world');
    await expect(page.getByLabel(/Tiny Cycles/)).toBeChecked();
    await expect(page.getByLabel(/Village Cycles/)).toHaveCount(0);
    await route.selectOption('tiny-loop');
    await expect(page.locator('.lock-note')).toHaveCount(0);

    await page.getByRole('button', { name: 'Go to start line' }).click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Open the map of the valley' })).toBeVisible();
    await page.waitForTimeout(13_000);
    await page.getByRole('button', { name: 'End' }).click();
    await page.getByRole('button', { name: 'Save & end' }).click();
    await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });
    const { rides } = (await app.inject('/api/rides')).json();
    expect(rides[0]).toMatchObject({ routeId: 'tiny-loop', sections: [{ courseId: 'tiny-loop', fromM: 0 }, { courseId: 'tiny-block', fromM: 0 }] });
    expect(errors).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await app.close();
    remove();
    await rm(dir, { recursive: true, force: true });
  }
});
