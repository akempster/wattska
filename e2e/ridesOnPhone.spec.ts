import { expect, test } from '@playwright/test';

// Long names and long rides, as the widest rows are.
const summary = { startTime: '2026-12-20T18:45:00Z', totalTimerS: 9_912, totalDistanceM: 102_400, avgPowerW: 188, normalizedPowerW: 203, avgHeartRate: 151 };
const ride = (id: string, more: object) => ({ id, file: '', sha256: id, uploadedAt: '', name: 'Wattska Valley: River and coast · 20 km', summary, ...more });

for (const width of [320, 360, 412])
  test(`the Rides page fits a ${width} px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/api/rides', (r) => r.fulfill({ json: { rides: [ride('a', { joined: ['x', 'y'] }), ride('b', { summary: { ...summary, totalTimerS: 65, totalDistanceM: 400 } })] } }));
    await page.goto('/#rides');
    const del = page.locator('table.rides').getByRole('button', { name: 'Delete' });
    await expect(del).toHaveCount(2);
    for (const b of [del.first(), page.getByText('203 NP').first(), page.getByText('151 bpm').first()]) {
      await expect(b).toBeVisible();
      const box = (await b.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
