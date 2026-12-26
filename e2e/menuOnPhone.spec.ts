import { expect, test } from '@playwright/test';

for (const width of [320, 412, 820, 821])
  test(`every page is in reach in the menu at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#ride');
    const tops = new Set<number>();
    for (const name of ['Ride', 'Watch', 'Devices', 'Rides', 'Career', 'Settings']) {
      const link = page.locator('nav').getByRole('link', { name, exact: true });
      const box = (await link.boundingBox())!;
      tops.add(Math.round(box.y));
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    expect(tops.size).toBe(1); // in one row
    const nav = page.locator('nav');
    expect(await nav.evaluate((n) => n.scrollWidth - n.clientWidth)).toBe(0);
    await nav.getByRole('link', { name: 'Settings' }).click();
    await expect(nav.locator('a.on')).toHaveText('Settings');
  });
