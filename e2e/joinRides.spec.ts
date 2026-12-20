import { expect, type Page, test } from '@playwright/test';

/** Ride the simulator for a little over the 10 s it takes to be saved, and end it. */
async function shortRide(page: Page) {
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForTimeout(12_500);
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('saved ✓')).toBeVisible();
}

test('a ride started soon after another can be joined to it, and split again', async ({ page, request }) => {
  // Other tests' rides end only moments ago too: this one needs the list to itself.
  const list = async () => (await (await request.get('/api/rides')).json()).rides as { id: string; summary: { totalTimerS: number } }[];
  for (const r of await list()) await request.delete(`/api/rides/${r.id}`);
  await request.put('/api/exploration', { data: { openAll: true } });
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();

  await shortRide(page);
  await expect(page.getByText('Part of the same ride?')).toHaveCount(0); // nothing to join it to
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await shortRide(page);
  const two = await list();
  expect(two).toHaveLength(2);

  await expect(page.getByText('Part of the same ride?')).toBeVisible();
  await page.getByRole('button', { name: 'Join the two rides' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Join the two rides' }).click();
  await expect(page.getByText(/Joined to the ride before/)).toBeVisible();
  const [one, ...rest] = await list();
  expect(rest).toHaveLength(0);
  expect(one!.summary.totalTimerS).toBe(two[0]!.summary.totalTimerS + two[1]!.summary.totalTimerS);

  await page.getByRole('link', { name: 'Details' }).click();
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Split into 2 rides' }).click();
  await expect.poll(async () => (await list()).map((r) => r.id)).toEqual(two.map((r) => r.id));

  // And from the ride's own page.
  await page.locator('table.rides tr').first().click();
  await page.getByRole('button', { name: 'Join the two rides' }).click();
  await expect(page.getByRole('button', { name: 'Split into 2 rides' })).toBeVisible();
  for (const r of await list()) await request.delete(`/api/rides/${r.id}`);
});
