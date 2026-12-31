import { expect, test } from '@playwright/test';

// These ride courses that start locked (exploring has its own test).
test.beforeEach(({ request }) => request.put('/api/exploration', { data: { openAll: true } }).then(() => undefined));

/**
 * Baseline end-to-end check with the simulated trainer:
 * pair → ride → end → FIT saved on the server and listed on the Rides tab.
 */
test('ride is recorded and saved as a valid FIT file', async ({ page, request }) => {
  // Other tests may have left rides on this server.
  const list = async () => (await (await request.get('/api/rides')).json()).rides;
  const before: string[] = (await list()).map((r: { id: string }) => r.id);
  // Simulator rides are test rides; this one goes through the real-ride save path (dev server only).
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await expect(page.getByText('Simulated trainer (connected)')).toBeVisible();

  await page.getByRole('combobox').first().selectOption('valley-river-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  // Full screen from the start line: no nav bar covering the HUD's top row.
  await expect(page.locator('nav')).toHaveCount(0);
  expect((await page.locator('.hud').boundingBox())?.y).toBeGreaterThanOrEqual(0);
  await page.getByRole('button', { name: 'Start', exact: true }).click();

  // The HUD shows live power from the simulator.
  await expect(page.locator('.tile.big .tile-value')).toHaveText(/1\d\d/, { timeout: 10_000 });
  await page.waitForTimeout(12_000);

  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });

  const rides = (await list()).filter((r: { id: string }) => !before.includes(r.id));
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
  await expect(page.locator('table.rides tr')).toHaveCount(before.length + 1);
});

test('a simulator ride is a test ride: fast-forward, jump, markers, kept apart from rides', async ({ page, request }) => {
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption('valley-river-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.locator('.test-pill')).toBeVisible();

  // 30× for a couple of seconds covers a minute or more of ride time.
  await page.getByRole('button', { name: '30×' }).click();
  await page.waitForTimeout(2_500);
  await page.getByRole('button', { name: '1×', exact: true }).click();
  const km = async () => parseFloat((await page.locator('.test-at').textContent())!);
  const before = await km();
  expect(before).toBeGreaterThan(0.3);

  await page.getByRole('button', { name: '+1 km' }).click();
  await expect.poll(km).toBeGreaterThan(before + 0.95);
  await page.getByRole('button', { name: /^Mark/ }).click();
  await page.keyboard.press('m');
  await expect(page.getByRole('button', { name: 'Mark (2)' })).toBeVisible();

  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('saved with the test rides ✓')).toBeVisible({ timeout: 10_000 });
  await page.getByPlaceholder("What's wrong here?").first().fill('hedge floats');
  await page.getByRole('button', { name: 'Save notes' }).click();
  await expect(page.getByText('saved with the test rides ✓')).toBeVisible({ timeout: 10_000 });

  const test = (await (await request.get('/api/test-rides')).json()).rides;
  expect(test).toHaveLength(1);
  expect(test[0].markers).toHaveLength(2);
  expect(test[0].markers[0].note).toBe('hedge floats');
  // The markers came after the +1 km jump (ride stats count only the distance actually ridden).
  expect(test[0].markers[0].distanceM).toBeGreaterThan(1000);
  // Not among the real rides.
  const rides = (await (await request.get('/api/rides')).json()).rides;
  expect(rides.every((r: { id: string }) => r.id !== test[0].id)).toBe(true);
});

test('device page sends manual ERG to the simulator', async ({ page }) => {
  await page.goto('/#devices');
  await page.getByRole('button', { name: 'Simulator' }).click();
  await expect(page.locator('.pill.connected')).toBeVisible();
  await page.getByRole('button', { name: 'Set ERG' }).click();
  await expect(page.getByText('Last command: ERG 150 W')).toBeVisible();
  await expect(page.locator('.live-grid b').first()).toHaveText('150', { timeout: 5_000 });
});

test('a free ride carries on from where the last one stopped', async ({ page, request }) => {
  const at = Date.now() - 60_000;
  const start = { world: 'neutron-valley', leg: { road: 'willow-lane', reverse: false }, alongM: 2300, at };
  expect((await request.put('/api/world-state', { data: start })).ok()).toBe(true);
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption('free-neutron-valley');
  await expect(page.getByText('Willow lane, 2.3 km past Willows')).toBeVisible();

  const ride = async (button: string) => {
    await page.getByRole('button', { name: 'Go to start line' }).click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.waitForTimeout(13_000);
    await page.getByRole('button', { name: 'End' }).click();
    await page.getByRole('button', { name: button }).click();
  };
  await ride('Save & end');
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });
  const { place } = await (await request.get('/api/world-state')).json();
  expect(place.leg).toEqual(start.leg);
  expect(place.alongM).toBeGreaterThan(2310);
  expect(place.alongM).toBeLessThan(2500);
  expect(place.at).toBeGreaterThan(at);
});

test('a bike shop picked before the last place is known stays picked', async ({ page, request }) => {
  const last = { world: 'neutron-valley', leg: { road: 'willow-lane', reverse: false }, alongM: 2300, at: Date.now() };
  expect((await request.put('/api/world-state', { data: last })).ok()).toBe(true);
  let answer = () => {};
  const held = new Promise<void>((go) => (answer = go));
  await page.route('**/api/world-state', async (r) => (await held, await r.continue()));
  await page.goto('/#ride');
  await page.getByRole('combobox').first().selectOption('free-neutron-valley');
  await page.getByLabel('Village Cycles').click();
  answer();
  await expect(page.getByLabel('Where you stopped')).toBeVisible();
  await expect(page.getByLabel('Village Cycles')).toBeChecked();
});

test('a free ride from a bike shop: stop, go in, change helmet, ride on', async ({ page, request }) => {
  const { profile } = await (await request.get('/api/profile')).json();
  await request.put('/api/profile', { data: { ...profile, look: undefined } });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption('free-neutron-valley');
  await page.getByLabel('Village Cycles').click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const shop = page.getByRole('dialog', { name: 'Village Cycles' });
  // The shop only opens to someone who has been moving: wait for that, as a slow machine may take a while to get going.
  const speed = () => page.evaluate(() => Number(/SPEED\s+([\d.]+)/i.exec(document.body.innerText)?.[1] ?? 0));
  await expect.poll(speed).toBeGreaterThan(6);
  await expect(shop).toBeHidden(); // setting off doesn't open it
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(shop).toBeVisible();
  await shop.getByRole('group', { name: 'Helmet' }).getByRole('button', { name: 'Gold' }).click();
  await expect(shop.getByText('Trying on: Gold (helmet)')).toBeVisible();
  await shop.getByRole('group', { name: 'Helmet' }).getByRole('button', { name: 'Black' }).click();
  await expect.poll(async () => (await (await request.get('/api/profile')).json()).profile.look).toEqual({ helmet: 'black' });
  await page.keyboard.press('Space');
  await expect(shop).toBeHidden();
});
