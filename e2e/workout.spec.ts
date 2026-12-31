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

test('a heart-rate cap on a ramp test: warned first, off for one test if you say so, and no FTP from a test it held back', async ({ page, request }) => {
  const { setups } = await (await request.get('/api/setups')).json();
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Workout' }).click();
  const choose = page.getByRole('combobox', { name: 'Workout' });
  const without = page.getByLabel('Ride this test without the cap');
  const rideTest = async () => {
    await page.getByRole('button', { name: 'Go to start line' }).click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    // Long enough to count, and over the cap: how soon the heart rate gets there depends on the computer.
    const ridden = () =>
      page.evaluate(async (at) => {
        const s = ((await import(at)) as typeof import('../apps/client/src/store.ts')).snap.value;
        return !!s && s.movingMs > 10_000 && (s.heartRateBpm ?? 0) > 85;
      }, '/src/store.ts');
    await expect.poll(ridden, { timeout: 60_000 }).toBe(true);
  };
  const end = async () => {
    await page.getByRole('button', { name: 'End' }).click();
    await page.getByRole('button', { name: 'Save & end' }).click();
    await expect(page.getByText('saved with the test rides ✓')).toBeVisible({ timeout: 10_000 });
  };
  await choose.selectOption('ramp-test');
  await expect(without).toHaveCount(0);
  await page.getByLabel(/Heart-rate cap/).fill('80'); // the simulated rider's is always over this
  await expect(without).not.toBeChecked();

  await rideTest();
  await expect(page.getByText('HR cap', { exact: true })).toBeVisible();
  await end();
  await expect(page.getByText('No FTP from this test')).toBeVisible();

  // The cap is remembered; going without it isn't.
  await expect(page.getByLabel(/Heart-rate cap/)).toHaveValue('80');
  await expect(without).not.toBeChecked();
  await without.check();
  await rideTest();
  await expect(page.locator('.workout-panel')).toBeVisible();
  await expect(page.getByText('HR cap', { exact: true })).toHaveCount(0);
  await end();
  await expect(page.getByText('No FTP from this test')).toHaveCount(0);
  await request.put('/api/setups', { data: { setups } }); // no cap for the tests after this one
});

test('after a workout the hills are back, and its buttons are gone', async ({ page }) => {
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Workout' }).click();
  await page.getByRole('combobox', { name: 'Workout' }).selectOption('endurance-45');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const panel = page.locator('.workout-panel');
  await expect(panel.getByRole('button', { name: '+5%' })).toBeVisible();
  for (let i = 0; i < 3; i++) await page.keyboard.press('s');
  await expect(panel).toContainText('Workout complete');
  await expect(panel).toContainText('The hills are back');
  await expect(panel.getByRole('button')).toHaveCount(0);
  await expect(page.locator('.tile.big .tile-label')).toHaveText('Power 3s');
});
