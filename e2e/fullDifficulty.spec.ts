import { expect, test } from '@playwright/test';

test('a whole lap at 100% difficulty pops up its achievement as the line is crossed', async ({ page }) => {
  await page.route('**/api/career/rides', (r) => r.fulfill({ json: { rides: [], ftpW: null, minCountedS: 5 } }));
  // The setup remembers the difficulty: keep that from the other tests.
  await page.route('**/api/setups', (r) => (r.request().method() === 'PUT' ? r.fulfill({ json: { ...r.request().postDataJSON(), isDefault: false } }) : r.fallback()));
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.locator('label.slider', { hasText: 'Trainer difficulty' }).locator('input').fill('100');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.locator('.hud')).toBeVisible();
  await page.waitForTimeout(7000); // long enough to count as a ride
  const said = page.locator('.reward-note', { hasText: 'True gradient' });
  await page.getByRole('button', { name: '+5 km' }).click();
  await page.getByRole('button', { name: '+5 km' }).click();
  await page.waitForTimeout(6000);
  await expect(said).toHaveCount(0); // not round yet
  await page.getByRole('button', { name: '+1 km' }).click();
  await page.getByRole('button', { name: '+1 km' }).click();
  await expect(said).toBeVisible({ timeout: 60_000 });
  await expect(said).toContainText('Test ride: not kept');
});
