import { expect, test } from '@playwright/test';

test('locked roads: one course to start with, barred ways at junctions, and a setting to open it all', async ({ page, request }) => {
  await request.put('/api/exploration', { data: { openAll: false } });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  const route = page.getByRole('combobox').first();
  const go = page.getByRole('button', { name: 'Go to start line' });

  await expect(route.locator('option[value="valley-river-2"]')).toContainText('🔒');
  await route.selectOption('valley-river-2');
  await expect(page.getByText('Still needs Mill lane, Estuary road, Coast road')).toBeVisible();
  await expect(go).toBeDisabled();
  await route.selectOption('valley-beeches-2');
  await expect(go).toBeEnabled();

  // From the village shop, the way into Mill lane is shut... but the simulator may open it, for free, for this ride.
  await route.selectOption('free-neutron-valley');
  await expect(page.getByLabel('Harbour Wheels')).toBeDisabled();
  await page.getByLabel('Village Cycles').click();
  await go.click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const ways = page.locator('.junction-callout');
  await expect(ways).toContainText('Mill lane');
  await expect(ways.locator('.way.on')).toContainText('Old drove');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(ways.locator('.way.on')).toContainText('Unlocks for');
  // Looked for from before the click: it's only up for a few seconds.
  await Promise.all([expect(page.getByText('Mill lane unlocked')).toBeVisible({ timeout: 45_000 }), page.getByRole('button', { name: '10×' }).click()]);
  const { unlocked, spent } = await (await request.get('/api/exploration')).json();
  expect({ unlocked, spent }).toEqual({ unlocked: [], spent: 0 });
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('saved with the test rides ✓')).toBeVisible();
  const { rides } = await (await request.get('/api/test-rides')).json();
  for (const r of rides) await request.delete(`/api/test-rides/${r.id}`); // other tests count them

  await page.goto('/#settings/exploring');
  await page.getByLabel('Unlock everything').check();
  await expect.poll(async () => (await (await request.get('/api/exploration')).json()).openAll).toBe(true);
  await page.goto('/#ride');
  await expect(page.locator('option[value="valley-river-2"]')).not.toContainText('🔒');
});

test("a road bought with the ride's own Gels waits for the ride, even if the app is reloaded first", async ({ page, request }) => {
  await request.put('/api/exploration', { data: { openAll: false } });
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  // As if this ride had earned enough for the road: the server refuses it until it has the ride.
  const said: string[] = [];
  let saved = false;
  await page.route(/\/api\/exploration$/, async (r) => {
    const v = await (await r.fetch()).json();
    await r.fulfill({ json: { ...v, balance: 100, earned: 100 } });
  });
  await page.route('**/api/exploration/unlock', async (r) => {
    said.push(saved ? 'yes' : 'no');
    await r.fulfill(saved ? { json: {} } : { status: 409, json: { error: 'not enough to unlock this road' } });
  });
  await page.route(/\/api\/rides(\?|$)/, async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    const res = await r.fetch();
    saved = true;
    await r.fulfill({ response: res });
  });
  const unsent = () => page.evaluate(() => JSON.parse(localStorage.getItem('neutron.unlocks-unsent') ?? '[]') as string[]);

  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption('free-neutron-valley');
  await page.getByLabel('Village Cycles').click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const on = page.locator('.junction-callout .way.on');
  await expect(on).toContainText('Old drove');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(on).toContainText('Unlocks for');
  await expect(page.getByText('Mill lane unlocked')).toBeVisible({ timeout: 40_000 }); // no fast-forward: that makes it a test ride
  await expect.poll(() => said).toEqual(['no']);

  await page.waitForTimeout(11_000); // a crash copy is kept every 10 s
  await page.reload();
  const save = page.getByRole('button', { name: 'Save it' });
  await expect(save).toBeVisible();
  await expect.poll(() => said.length).toBeGreaterThan(1);
  await page.waitForTimeout(500);
  expect(said).not.toContain('yes');
  expect(await unsent()).toEqual(['mill-lane']);
  await save.click();
  await expect.poll(unsent).toEqual([]);
  expect(said.at(-1)).toBe('yes');
});
