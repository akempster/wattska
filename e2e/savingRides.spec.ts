import { expect, type Page, test } from '@playwright/test';

/** A finished ride must be somewhere at every moment: in the crash copy, waiting to be sent, or on the server. */
test.beforeEach(async ({ page, request }) => {
  await request.put('/api/exploration', { data: { openAll: true } });
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
});

const rideIds = async (page: Page): Promise<string[]> => (await (await page.request.get('/api/rides')).json()).rides.map((r: { id: string }) => r.id);

/** The names of what the app has stored that belongs to rides. */
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('neutron', 1);
        open.onsuccess = () => {
          const keys = open.result.transaction('kv').objectStore('kv').getAllKeys();
          keys.onsuccess = () => {
            open.result.close();
            resolve(keys.result.map((k) => String(k).split(':')[0]!).filter((k) => k === 'active-ride' || k.startsWith('pending-')));
          };
        };
      }),
  );

/** Ride for long enough to be saved, up to the last button. */
async function rideToTheEnd(page: Page): Promise<void> {
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption('valley-river-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => kept(page), { timeout: 20_000 }).toContain('active-ride');
  await page.waitForTimeout(12_000); // the next crash copy has more than 10 s of riding
  await page.getByRole('button', { name: 'End' }).click();
}

test('ended without a server, a ride waits on the device and is sent at the next start', async ({ page }) => {
  const before = await rideIds(page);
  await page.route('**/api/rides?*', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
  await rideToTheEnd(page);
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('will retry on next start')).toBeVisible({ timeout: 10_000 });
  const waiting = await kept(page);
  expect(waiting).toEqual(expect.arrayContaining(['pending-upload', 'pending-name', 'pending-route']));
  expect(waiting).not.toContain('active-ride');

  await page.unroute('**/api/rides?*');
  await page.reload();
  await expect.poll(async () => (await rideIds(page)).length, { timeout: 15_000 }).toBe(before.length + 1);
  await expect.poll(() => kept(page)).toEqual([]);
  await expect(page.getByText('An unfinished ride')).toHaveCount(0);
});

test("a ride the device can't store is still there after a restart, and is sent if it can be", async ({ page }) => {
  const before = await rideIds(page);
  await page.route('**/api/rides?*', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
  await rideToTheEnd(page);
  // Storage fills up as the ride ends.
  const fillUp = () =>
    page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v: unknown, k?: IDBValidKey) {
        if (String(k).startsWith('pending-')) throw new DOMException('full', 'QuotaExceededError');
        return put.call(this, v, k);
      };
    });
  await fillUp();
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('download the file below before leaving')).toBeVisible({ timeout: 10_000 });
  expect(await kept(page)).toEqual(['active-ride']);

  // After a restart the ride is offered. Storage is still full, but the server is back.
  await page.unroute('**/api/rides?*');
  await page.reload();
  await expect(page.getByText('An unfinished ride')).toBeVisible();
  await fillUp();
  await page.getByRole('button', { name: /save/i }).first().click();
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });
  expect((await rideIds(page)).length).toBe(before.length + 1);
  await expect.poll(() => kept(page)).toEqual([]);
});
