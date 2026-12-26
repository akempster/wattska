import { expect, test } from '@playwright/test';

test('an imported route says when it is finished, and there is road ahead after it', async ({ page, request }) => {
  // 1.1 km, bending east and climbing.
  const pts = Array.from({ length: 111 }, (_, i) => `<trkpt lat="${50 + (i * 9.2) / 111195}" lon="${1 + (i * i * 0.04) / 71500}"><ele>${50 + i * 0.3}</ele></trkpt>`);
  const r = await request.post('/api/routes', { headers: { 'content-type': 'application/gpx+xml' }, data: `<gpx><trk><name>To the end</name><trkseg>${pts.join('')}</trkseg></trk></gpx>` });
  const { route } = await r.json();
  // Your own routes are locked until everything is unlocked.
  await page.goto('/#settings/exploring');
  await page.getByLabel('Unlock everything').check();
  await expect.poll(async () => (await (await request.get('/api/exploration')).json()).openAll).toBe(true);
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption(route.id);
  await expect(page.getByText('Past the end you can ride on')).toBeVisible();
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: '+1 km' }).click();
  await expect(page.getByText(/^Finish in/)).toBeVisible();
  await page.getByRole('button', { name: '10×' }).click();
  await expect(page.getByText('Route finished')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '1×', exact: true }).click();
  const km = async () => parseFloat((await page.locator('.test-at').textContent())!);
  const there = await km();
  expect(there).toBeGreaterThanOrEqual(route.lengthM / 1000 - 0.01);
  await expect.poll(km, { timeout: 15_000 }).toBeGreaterThan(there + 0.02);
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('saved with the test rides ✓')).toBeVisible();
  const { rides } = await (await request.get('/api/test-rides')).json();
  for (const x of rides) await request.delete(`/api/test-rides/${x.id}`); // other tests count them
  await page.goto('/#settings/exploring');
  await page.getByLabel('Unlock everything').uncheck();
  await expect.poll(async () => (await (await request.get('/api/exploration')).json()).openAll).toBe(false);
  await request.delete(`/api/routes/${route.id}`);
});
