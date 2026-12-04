import { expect, test } from '@playwright/test';

/**
 * Baseline end-to-end check with the simulated trainer:
 * pair → ride → end → FIT saved on the server and listed on the Rides tab.
 */
test('simulated ride is recorded and saved as a valid FIT file', async ({ page, request }) => {
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await expect(page.getByText('Simulated trainer (connected)')).toBeVisible();

  await page.getByRole('combobox').first().selectOption('flat');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  // Full screen from the start line: no nav bar covering the HUD's top row.
  await expect(page.locator('nav')).toHaveCount(0);
  expect((await page.locator('.hud').boundingBox())?.y).toBeGreaterThanOrEqual(0);
  await page.getByRole('button', { name: 'Start' }).click();

  // The HUD shows live power from the simulator.
  await expect(page.locator('.tile.big .tile-value')).toHaveText(/1\d\d/, { timeout: 10_000 });
  await page.waitForTimeout(12_000);

  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });

  const res = await request.get('/api/rides');
  const { rides } = await res.json();
  expect(rides).toHaveLength(1);
  const s = rides[0].summary;
  expect(s.ok).toBe(true);
  expect(s.sport).toBe('cycling');
  expect(s.subSport).toBe('virtualActivity');
  expect(s.records).toBeGreaterThanOrEqual(10);
  expect(s.avgPowerW).toBeGreaterThan(100);

  const fit = await request.get(`/api/rides/${rides[0].id}/fit`);
  expect(fit.ok()).toBe(true);
  expect((await fit.body()).subarray(8, 12).toString()).toBe('.FIT');

  await page.goto('/#rides');
  await expect(page.locator('table.rides tr')).toHaveCount(1);
});

test('device page sends manual ERG to the simulator', async ({ page }) => {
  await page.goto('/#devices');
  await page.getByRole('button', { name: 'Simulator' }).click();
  await expect(page.locator('.pill.connected')).toBeVisible();
  await page.getByRole('button', { name: 'Set ERG' }).click();
  await expect(page.getByText('Last command: ERG 150 W')).toBeVisible();
  await expect(page.locator('.live-grid b').first()).toHaveText('150', { timeout: 5_000 });
});
