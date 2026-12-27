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

  // Turned on its side and back: each time a fresh video of the new shape, as a phone's player may not follow a change within one.
  const track = () => page.locator('video').evaluate((v: HTMLVideoElement) => (v.srcObject as MediaStream | null)?.getTracks()[0]?.id);
  const shape = () => page.locator('video').evaluate((v: HTMLVideoElement) => Math.sign(v.videoWidth - v.videoHeight));
  for (const [size, way] of [[{ width: 400, height: 820 }, -1], [{ width: 820, height: 400 }, 1]] as const) {
    const before = await track();
    await page.setViewportSize(size);
    await expect.poll(async () => (await track()) !== before && (await shape()), { timeout: 20_000 }).toBe(way);
    await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+ · [1-9]/, { timeout: 15_000 });
    await expect(page.locator('.chase-gl')).toHaveCount(0);
  }
  await expect(domestique.getByRole('status')).toHaveText(/ to 1 screen/);

  await other.close();
  await expect(page.locator('.chase-gl')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('a computer left on an old version by an update gets the new one, and then draws', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const to3d = page.getByRole('button', { name: '3D', exact: true });
  if (await to3d.count()) await to3d.click();

  const other = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const domestique = await other.newPage();
  // The server has moved on, and this version's 3D files with it.
  let old = true;
  await domestique.route('**/views/chase/scene.ts*', (r) => (old ? r.fulfill({ status: 404, body: '' }) : r.continue()));
  await domestique.route('**/api/health', async (r) => {
    const h = await (await r.fetch()).json();
    await r.fulfill({ json: { ...h, build: { ...h.build, version: '99.0.0' } } });
  });
  await domestique.goto('/#domestique/low');
  const says = domestique.locator('.says');
  await expect(says).toHaveText(/Waiting for a screen/);
  await page.getByRole('button', { name: 'HD', exact: true }).click();
  await expect(says).toHaveText(/couldn't start/);
  // The rider is told, instead of wondering whether this is HD.
  await expect(page.locator('.chase-q')).toContainText('No HD picture yet', { timeout: 15_000 });

  old = false; // the reload fetches the new version
  await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+/, { timeout: 40_000 });
  await other.close();
});

test('a screen that leaves before it gets a picture is not waited for', async ({ page, browser }) => {
  const other = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const domestique = await other.newPage();
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const to3d = page.getByRole('button', { name: '3D', exact: true });
  if (await to3d.count()) await to3d.click();
  await domestique.route('**/views/chase/scene.ts*', (r) => r.fulfill({ status: 404, body: '' }));
  await domestique.goto('/#domestique/low');
  await page.getByRole('button', { name: 'HD', exact: true }).click();
  await expect(domestique.locator('.says')).toHaveText(/couldn't start/);
  await page.close();
  await expect(domestique.locator('.says')).toHaveText(/Ready/);
  await other.close();
});
