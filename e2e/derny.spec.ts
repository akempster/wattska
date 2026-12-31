import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { backTo2D } from './view.ts';

// As scripts/derny.mjs does: give the real address, not a made-up name to look up.
test.use({ launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } });
// Two 3D views and a video, without a graphics card: a small picture, and time for it (a minute, on one processor core).
test.use({ viewport: { width: 640, height: 400 } });
const FIRST_PICTURE_MS = 120_000;
test.beforeEach(() => test.setTimeout(300_000));
test.afterEach(backTo2D);

test('another computer draws the 3D view, and this one takes over if it goes', async ({ page, browser }) => {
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
  const derny = await other.newPage();
  await derny.goto('/#derny/low');
  await expect(derny.getByRole('status')).toHaveText(/Waiting for a screen/);
  // It draws nothing until it's asked.
  await expect(derny.locator('canvas')).toHaveCount(0);

  await page.getByRole('button', { name: 'HD', exact: true }).click();
  await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+/, { timeout: FIRST_PICTURE_MS });
  await expect(page.locator('.chase-gl')).toHaveCount(0);
  expect(await page.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth / v.videoHeight / (v.clientWidth / v.clientHeight))).toBeCloseTo(1, 1);
  await expect(derny.getByRole('status')).toHaveText(/^Sending .* to 1 screen/, { timeout: 45_000 });

  // How it's arriving goes in the ride's trace.
  await expect
    .poll(() => page.evaluate(async (at) => ((await import(at)) as typeof import('../packages/devices/src/index.ts')).tracer.export().entries.filter((e) => e.dev === 'hd').map((e) => e.msg).join('\n'), `/@fs${resolve('packages/devices/src/index.ts')}`), { timeout: 45_000 })
    .toMatch(/drawn by the derny[^]*fps received [1-9]\d* decoded [1-9]\d* shown [1-9][^]*round trip \d+ ms/);

  // Turned on its side and back: each time a fresh video of the new shape, as a phone's player may not follow a change within one.
  const track = () => page.locator('video').evaluate((v: HTMLVideoElement) => (v.srcObject as MediaStream | null)?.getTracks()[0]?.id);
  const shape = () => page.locator('video').evaluate((v: HTMLVideoElement) => Math.sign(v.videoWidth - v.videoHeight));
  for (const [size, way] of [[{ width: 400, height: 820 }, -1], [{ width: 820, height: 400 }, 1]] as const) {
    const before = await track();
    await page.setViewportSize(size);
    await expect.poll(async () => (await track()) !== before && (await shape()), { timeout: 45_000 }).toBe(way);
    await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+ · [1-9]/, { timeout: 45_000 });
    await expect(page.locator('.chase-gl')).toHaveCount(0);
  }
  await expect(derny.getByRole('status')).toHaveText(/ to 1 screen/);

  await other.close();
  await expect(page.locator('.chase-gl')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('a computer left on an old version by an update gets the new one, and then draws', async ({ page, browser }) => {
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const to3d = page.getByRole('button', { name: '3D', exact: true });
  if (await to3d.count()) await to3d.click();

  const other = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const derny = await other.newPage();
  // The server has moved on, and this version's 3D files with it.
  let old = true;
  await derny.route('**/views/chase/scene.ts*', (r) => (old ? r.fulfill({ status: 404, body: '' }) : r.continue()));
  await derny.route('**/api/health', async (r) => {
    const h = await (await r.fetch()).json();
    await r.fulfill({ json: { ...h, build: { ...h.build, version: '99.0.0' } } });
  });
  await derny.goto('/#derny/low');
  const says = derny.locator('.says');
  await expect(says).toHaveText(/Waiting for a screen/);
  await page.getByRole('button', { name: 'HD', exact: true }).click();
  await expect(says).toHaveText(/couldn't start/, { timeout: 45_000 });
  // The rider is told, instead of wondering whether this is HD.
  await expect(page.locator('.chase-q')).toContainText('No HD picture yet', { timeout: 45_000 });

  old = false; // the reload fetches the new version
  await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+/, { timeout: FIRST_PICTURE_MS });
  await other.close();
});

test('a screen that leaves before it gets a picture is not waited for', async ({ page, browser }) => {
  const other = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const derny = await other.newPage();
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const to3d = page.getByRole('button', { name: '3D', exact: true });
  if (await to3d.count()) await to3d.click();
  await derny.route('**/views/chase/scene.ts*', (r) => r.fulfill({ status: 404, body: '' }));
  await derny.goto('/#derny/low');
  await page.getByRole('button', { name: 'HD', exact: true }).click();
  await expect(derny.locator('.says')).toHaveText(/couldn't start/, { timeout: 45_000 });
  await page.close();
  await expect(derny.locator('.says')).toHaveText(/Ready/);
  await other.close();
});

test('in a bike shop the other computer draws the turntable too, and this one takes over if it goes', async ({ page, browser, request }) => {
  // The shop only sells to someone who has set themselves up.
  const { profile } = await (await request.get('/api/profile')).json();
  await request.put('/api/profile', { data: { ...profile, look: undefined } });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption('free-neutron-valley');
  await page.getByLabel('Village Cycles').check();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  const to3d = page.getByRole('button', { name: '3D', exact: true });
  if (await to3d.count()) await to3d.click();
  const other = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const derny = await other.newPage();
  await derny.goto('/#derny/low');
  await page.getByRole('button', { name: 'HD', exact: true }).click();
  await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+/, { timeout: FIRST_PICTURE_MS });

  const enter = page.getByRole('button', { name: /Village Cycles/ });
  const shop = page.getByRole('dialog', { name: 'Village Cycles' });
  const theirs = shop.locator('video');
  await enter.click();
  await expect(theirs).toHaveCSS('opacity', '1', { timeout: 45_000 });
  await expect(derny.locator('.shop-table')).toHaveCount(1);
  await expect(shop.locator('canvas')).toHaveCount(0); // nothing drawn here
  // Trying something on: the video turns the colour of the helmet, without a new one being set up.
  const track = () => theirs.evaluate((v: HTMLVideoElement) => (v.srcObject as MediaStream | null)?.getTracks()[0]?.id);
  const gold = () =>
    theirs.evaluate((v: HTMLVideoElement) => {
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = Math.round((320 * v.videoHeight) / v.videoWidth);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      const { data } = ctx.getImageData(0, 0, c.width, Math.round(c.height * 0.4));
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i]! > 120 && data[i]! > data[i + 2]! * 1.7 && data[i + 1]! > data[i + 2]! * 1.3) n++;
      return n;
    });
  const [before, plain] = [await track(), await gold()];
  await shop.getByRole('group', { name: 'Helmet' }).getByRole('button', { name: 'Gold' }).click();
  await expect.poll(gold, { timeout: 45_000 }).toBeGreaterThan(plain + 15);
  expect(await track()).toBe(before);

  // Back out, the road is back.
  await shop.getByRole('button', { name: 'Back to the road' }).click();
  await expect(derny.locator('.shop-table')).toHaveCount(0);
  await expect(page.locator('.derny-view > video')).toHaveCSS('opacity', '1');
  await expect(page.locator('.chase-q')).toHaveText(/^HD \d+×\d+/);

  await enter.click();
  await expect(theirs).toHaveCSS('opacity', '1', { timeout: 45_000 });
  await other.close();
  await expect(shop.locator('canvas.turntable')).toBeVisible({ timeout: 45_000 });
});
