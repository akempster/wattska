import { expect, test } from '@playwright/test';
import { computeCareer } from '../packages/core/src/career.ts';

test('achievements pop up one at a time during the ride, and a test ride says they are not kept', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  // A rider with 99 km and nearly level 3 behind them, in an earlier year: all three come within the first kilometre.
  const past = [1, 2, 3, 4, 5].map((n) => ({ id: `past-${n}`, date: `2020-0${n}-01T09:00:00Z`, distanceM: 19_800, movingS: 4500, ascentM: 0, workKj: 0 }));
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
  await expect(note).toContainText('Season opener ×2'); // the year's first ride, for the second time
  await expect(note).toContainText('Test ride: not kept');
  expect(await note.count()).toBe(1);
  // Then the next, on its own, and the level its XP took them to.
  await expect(note).toContainText('First hundred', { timeout: 60_000 });
  await expect(note).toContainText('Level 3', { timeout: 30_000 });
  expect(await note.count()).toBe(1);
  await expect(note).toHaveCount(0, { timeout: 12_000 });
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
});

test('the Career page counts an achievement earned again, and lists when', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const year = new Date().getUTCFullYear();
  const ride = (id: string, date: string) => ({ id, date, distanceM: 120_000, movingS: 14_000, ascentM: 900, workKj: 2500 });
  const career = computeCareer([ride('a', `${year - 1}-03-04T09:00:00Z`), ride('b', new Date().toISOString())]);
  await page.route('**/api/career', (r) => r.fulfill({ json: career }));
  await page.goto('/#career');
  const badge = page.locator('.badge', { hasText: 'Metric century' });
  await expect(badge).toContainText('×2');
  await badge.locator('summary').click();
  await expect(badge.getByRole('link')).toHaveCount(2);
  await expect(badge.getByRole('link').last()).toHaveText(`4 Mar ${year - 1}`);
  await expect(page.locator('.badge', { hasText: 'Big month' }).getByLabel('40%')).toBeVisible();
  await badge.scrollIntoViewIfNeeded();
});

test('beating a personal best pops up, and its Gels are there at once', async ({ page, request }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  // A rider whose best 5 seconds is well under what the simulator pedals at.
  const past = { id: 'past', date: new Date().toISOString(), distanceM: 1000, movingS: 60, ascentM: 0, workKj: 0, curve: { '5': 100 } };
  await page.route('**/api/career/rides', (r) => r.fulfill({ json: { rides: [past], ftpW: null, minCountedS: 5 } }));
  await request.put('/api/exploration', { data: { openAll: false } }); // with everything open there are no Gels
  const { balance } = await (await request.get('/api/exploration')).json(); // other tests leave some
  const before = (await (await request.get('/api/rides')).json()).rides.map((r: { id: string }) => r.id);
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const note = page.locator('.reward-note');
  await expect(note).toContainText(/Best 5 seconds: \d+ W/, { timeout: 70_000 });
  await expect(note).toContainText('Your best was 100 W');
  await expect(note).toContainText('+10 Gels');
  await expect(page.locator('.gel-count')).toContainText(`${balance + 10} Gels`);
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  // Leave no ride behind: other tests count them.
  const added = async () => (await (await request.get('/api/rides')).json()).rides.filter((r: { id: string }) => !before.includes(r.id));
  await expect.poll(async () => (await added()).length).toBe(1);
  for (const r of await added()) await request.delete(`/api/rides/${r.id}`);
});
