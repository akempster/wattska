import { expect, test } from '@playwright/test';

// These ride courses that start locked (exploring has its own test).
test.beforeEach(({ request }) => request.put('/api/exploration', { data: { openAll: true } }).then(() => undefined));

/** A new setup is saved on the server, chosen on the Ride page and changes the ride screen. */
test('setups: copy, trim the HUD, ride with it', async ({ page, request }) => {
  const { setups: before } = await (await request.get('/api/setups')).json();
  await page.goto('/#settings/setups');
  await page.getByRole('button', { name: '+ New (copy)' }).click();
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('Short HUD');
  await name.blur();
  for (const tile of ['Speed', 'Distance', 'Lap']) {
    await page.locator('#setups label.check', { hasText: new RegExp(`^\\s*${tile}$`) }).locator('input').uncheck();
  }
  await page.getByRole('button', { name: 'Use on this device' }).click();
  await expect(page.getByText('Saved.')).toBeVisible({ timeout: 5_000 });

  const { setups } = await (await request.get('/api/setups')).json();
  const saved = setups.find((s: { name: string }) => s.name === 'Short HUD');
  expect(saved.hud).toEqual(['power', 'hr', 'cadence', 'grade', 'time']);

  await page.goto('/#ride');
  await expect(page.getByRole('combobox').first()).toHaveValue(saved.id);
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await expect(page.locator('.hud .tile')).toHaveCount(5);
  await page.getByRole('button', { name: 'Back' }).click();
  await request.put('/api/setups', { data: { setups: before } });
});

test('setups: an edit made while an earlier one is still being saved is kept', async ({ page, request }) => {
  const names = async () => ((await (await request.get('/api/setups')).json()).setups as { name: string }[]).map((s) => s.name);
  const { setups: before } = await (await request.get('/api/setups')).json();
  let slow = 0;
  await page.goto('/#settings/setups');
  await expect(page.locator('#setups')).toBeVisible();
  await page.waitForTimeout(1500); // the app's own start-up sync
  await page.route('**/api/setups', async (r) => {
    if (r.request().method() === 'PUT' && slow++ === 0) {
      const res = await r.fetch();
      await new Promise((ok) => setTimeout(ok, 3000));
      return r.fulfill({ response: res });
    }
    return r.fallback();
  });
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('First');
  await name.blur();
  await expect.poll(() => slow).toBe(1); // on its way, not answered yet
  await name.fill('Second');
  await name.blur();
  await page.waitForTimeout(3500);
  await expect(name).toHaveValue('Second');
  await expect.poll(names).toContain('Second');
  await page.reload();
  await expect(name).toHaveValue('Second');
  await request.put('/api/setups', { data: { setups: before } });
});

test('setups: a name being typed is kept when an earlier edit finishes saving', async ({ page, request }) => {
  const { setups: before } = await (await request.get('/api/setups')).json();
  await page.goto('/#settings/setups');
  await expect(page.locator('#setups')).toBeVisible();
  await page.waitForTimeout(1500); // the app's own start-up sync
  let answer = () => {};
  const held = new Promise<void>((ok) => (answer = ok));
  let sent = false;
  await page.route('**/api/setups', async (r) => {
    if (r.request().method() !== 'PUT' || sent) return r.fallback();
    sent = true;
    const res = await r.fetch();
    await held;
    return r.fulfill({ response: res });
  });
  await page.getByRole('button', { name: '+ New (copy)' }).click();
  await expect.poll(() => sent).toBe(true);
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('Half typed');
  answer();
  await expect(page.locator('#setups').getByText('Saved.', { exact: true })).toBeVisible();
  await expect(name).toHaveValue('Half typed');
  await name.blur();
  await expect
    .poll(async () => ((await (await request.get('/api/setups')).json()).setups as { name: string }[]).map((s) => s.name))
    .toContain('Half typed');
  await request.put('/api/setups', { data: { setups: before } });
});
