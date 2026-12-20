import { expect, test } from '@playwright/test';

// These ride courses that start locked (exploring has its own test).
test.beforeEach(({ request }) => request.put('/api/exploration', { data: { openAll: true } }).then(() => undefined));

/**
 * Structured workout with the simulated trainer: ERG targets, skip and intensity
 * controls from the keyboard (as a Bluetooth remote would send), then the ride
 * detail page for the saved ride.
 */
test('workout ride follows ERG targets and opens the ride detail page', async ({ page }) => {
  // Simulator rides are test rides; this one goes through the real-ride save path (dev server only).
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await expect(page.getByText('Simulated trainer (connected)')).toBeVisible();

  await page.getByRole('button', { name: 'Workout' }).click();
  await page.getByRole('combobox', { name: 'Workout' }).selectOption('sweetspot-3x10');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();

  const panel = page.locator('.workout-panel');
  await expect(panel).toContainText('Warm-up');
  await page.waitForTimeout(3_000); // record some warm-up so it becomes its own lap

  // Remote "skip" → first interval; remote "up" → 105 % intensity.
  await page.keyboard.press('s');
  await expect(panel).toContainText('Interval 1/3');
  await page.keyboard.press('PageUp');
  await expect(panel).toContainText('105%');

  // The simulator holds the ERG target, so the HUD settles on it.
  const target = Number((await panel.locator('b').first().textContent())?.match(/\d+/)?.[0]);
  expect(target).toBeGreaterThan(100);
  await expect(page.locator('.tile.big .tile-label')).toContainText(`target ${target}`);
  await expect(page.locator('.tile.big .tile-value')).toHaveText(new RegExp(`^${target}`), { timeout: 10_000 });
  await page.waitForTimeout(6_000);

  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('New personal bests')).toBeVisible();

  await page.getByRole('link', { name: 'Details' }).click();
  await expect(page.getByRole('heading', { name: /Sweet spot/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Power curve' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Time in power zones' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Laps' })).toBeVisible();
});
