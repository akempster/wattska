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
  await page.getByLabel('Village Cycles').check();
  await go.click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const ways = page.locator('.junction-callout');
  await expect(ways).toContainText('Mill lane');
  await expect(ways.locator('.way.on')).toContainText('Old drove');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(ways.locator('.way.on')).toContainText('Unlocks for');
  await page.getByRole('button', { name: '10×' }).click();
  await expect(page.getByText('Mill lane unlocked')).toBeVisible({ timeout: 20_000 });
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
