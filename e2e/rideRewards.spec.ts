import { expect, test } from '@playwright/test';

test('achievements pop up one at a time during the ride, and a test ride says they are not kept', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  // A rider with 99 km and nearly level 3 behind them: both come within the first kilometre.
  const past = [1, 2, 3, 4, 5].map((n) => ({ id: `past-${n}`, date: `2020-0${n}-01T09:00:00Z`, distanceM: 19_800, movingS: 4896, ascentM: 0, workKj: 0 }));
  await page.route('**/api/career/rides', async (r) => {
    const real = await (await r.fetch()).json();
    expect(real).toMatchObject({ minCountedS: 5 });
    await r.fulfill({ json: { ...real, rides: past } });
  });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: '10×' }).click();
  const note = page.locator('.reward-note');
  await expect(note).toBeVisible({ timeout: 60_000 });
  await expect(note).toContainText('First hundred');
  await expect(note).toContainText('Test ride: not kept');
  expect(await note.count()).toBe(1);
  // Then the next, on its own: the 50 XP took them to level 3.
  await expect(note).toContainText('Level 3', { timeout: 30_000 });
  expect(await note.count()).toBe(1);
  await expect(note).toHaveCount(0, { timeout: 12_000 });
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
});
