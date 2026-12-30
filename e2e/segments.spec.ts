import { expect, test } from '@playwright/test';

const shot = process.env.SHOT;

test('a timed climb: its sign, the race against your best, how it went, and the top ten', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 412, height: 915 });
  // A best of 20 minutes, at an even pace: the simulator is far quicker.
  const best = Array.from({ length: 58 }, (_, i) => (1200 * (i + 1)) / 58);
  await page.route('**/api/segments', async (r) => {
    const { segments } = await (await r.fetch()).json();
    const s = segments.find((x: { id: string }) => x.id === 'climb-old-drove');
    Object.assign(s, { count: 2, best, top: [{ rideId: 'past', date: '2026-12-01T09:00:00Z', s: 1200, avgPowerW: 120 }, { rideId: 'older', date: '2026-11-01T09:00:00Z', s: 1290, avgPowerW: 110 }] });
    await r.fulfill({ json: { segments } });
  });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const c = page.locator('.segment-callout');
  await expect(c).toContainText(/Old drove climb in \d+ m: 2\.9 km at 3\.\d %.*best 20:00/, { timeout: 30_000 });
  if (shot) await page.screenshot({ path: `${shot}/climb-ahead.png` });
  await page.getByRole('button', { name: '10×' }).click();
  await expect(c).toContainText(/Old drove climb.*−\d+(:\d\d| s).*to go/, { timeout: 60_000 });
  // The ordinary climb callout gives way to it.
  await expect(page.locator('.climb-callout', { hasText: 'to the top' })).toHaveCount(0);
  if (shot) await page.screenshot({ path: `${shot}/climb-on.png` });
  await expect(c).toContainText(/New best, by \d+:\d\d · test ride: not kept/, { timeout: 100_000 });
  if (shot) await page.screenshot({ path: `${shot}/climb-done.png` });
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();

  await page.goto('/#career');
  const row = page.locator('.segment-boards details', { hasText: 'Old drove climb' });
  await expect(row).toContainText('20:00');
  await expect(row).toContainText('ridden 2 times');
  await row.locator('summary').click();
  await expect(row.getByRole('listitem')).toHaveCount(2);
  await expect(row.getByRole('link').first()).toHaveText('1 Dec 2026');
  await row.scrollIntoViewIfNeeded();
  if (shot) await page.screenshot({ path: `${shot}/career.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
