import { expect, test } from '@playwright/test';

// These ride courses that start locked (exploring has its own test).
test.beforeEach(({ request }) => request.put('/api/exploration', { data: { openAll: true } }).then(() => undefined));

/** A new setup is saved on the server, chosen on the Ride page and changes the ride screen. */
test('setups: copy, trim the HUD, ride with it', async ({ page, request }) => {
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
});
