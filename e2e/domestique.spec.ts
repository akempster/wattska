import { expect, test } from '@playwright/test';

// As scripts/domestique.mjs does: give the real address, not a made-up name to look up.
test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });

test('another computer draws the 3D view, and this one takes over if it goes', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const to3d = page.getByRole('button', { name: '3D', exact: true });
  if (await to3d.count()) await to3d.click();
  await expect(page.locator('.chase-gl')).toBeVisible();
  // Nobody to draw it: nothing to choose.
  await expect(page.getByRole('button', { name: 'HD', exact: true })).toHaveCount(0);

  const other = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const domestique = await other.newPage();
  await domestique.goto('/#domestique/low');
  await expect(domestique.getByRole('status')).toHaveText(/Waiting for a screen/);
  // It draws nothing until it's asked.
  await expect(domestique.locator('canvas')).toHaveCount(0);

  await page.getByRole('button', { name: 'HD', exact: true }).click();
  // Two 3D views without a graphics card: slow to get going when the computer is busy.
  await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+/, { timeout: 40_000 });
  await expect(page.locator('.chase-gl')).toHaveCount(0);
  expect(await page.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth / v.videoHeight / (v.clientWidth / v.clientHeight))).toBeCloseTo(1, 1);
  await expect(domestique.getByRole('status')).toHaveText(/^Sending .* to 1 screen/, { timeout: 15_000 });

  await other.close();
  await expect(page.locator('.chase-gl')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});
