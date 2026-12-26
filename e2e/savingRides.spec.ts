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
            resolve(keys.result.map((k) => String(k).split(':')[0]!).filter((k) => /^(active-ride|unfinished|pending-.*)$/.test(k)));
          };
        };
      }),
  );

/** Set off, and ride until the crash copy holds enough to be worth saving. */
async function ride(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.getByRole('combobox').first().selectOption('valley-river-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => kept(page), { timeout: 20_000 }).toContain('active-ride');
  await page.waitForTimeout(12_000); // the next crash copy has more than 10 s of riding
}

/** Ride for long enough to be saved, up to the last button. */
async function rideToTheEnd(page: Page): Promise<void> {
  await page.goto('/#ride');
  await ride(page);
  await page.getByRole('button', { name: 'End' }).click();
}

test('a ride that could not be sent goes by itself once the server takes it', async ({ page }) => {
  const before = await rideIds(page);
  await page.route('**/api/rides?*', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
  await rideToTheEnd(page);
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('will be sent once the server answers')).toBeVisible({ timeout: 10_000 });
  const waiting = await kept(page);
  expect(waiting).toEqual(expect.arrayContaining(['pending-upload', 'pending-name', 'pending-route']));
  expect(waiting).not.toContain('active-ride');

  await page.unroute('**/api/rides?*');
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 25_000 });
  expect((await rideIds(page)).length).toBe(before.length + 1);
  await expect.poll(() => kept(page)).toEqual([]);
});

test('a ride waiting when the app starts offline is sent when the network returns', async ({ page }) => {
  const before = await rideIds(page);
  await rideToTheEnd(page);
  await page.route('**/api/**', (r) => r.abort());
  await page.getByRole('button', { name: 'Save & end' }).click();
  await expect(page.getByText('will be sent once the server answers')).toBeVisible({ timeout: 10_000 });
  await page.reload();
  await expect(page.getByText('server offline')).toBeVisible();
  await expect(page.getByText('An unfinished ride')).toHaveCount(0);

  await page.unroute('**/api/**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await rideIds(page)).length, { timeout: 5_000 }).toBe(before.length + 1);
  await expect(page.getByText('server offline')).toHaveCount(0);
  await expect.poll(() => kept(page)).toEqual([]);
});

test('an unfinished ride is kept when another is started, until it is saved or discarded', async ({ page }) => {
  const before = await rideIds(page);
  await page.goto('/#ride');
  for (const _ of ['first', 'second']) {
    await ride(page);
    await page.reload(); // cut short
    await expect(page.getByText('An unfinished ride')).toBeVisible();
  }
  expect(await kept(page)).toEqual(['unfinished', 'unfinished']);
  await page.getByRole('button', { name: 'Save it' }).click();
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('An unfinished ride')).toBeVisible(); // the second one now
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByText('An unfinished ride')).toHaveCount(0);
  expect((await rideIds(page)).length).toBe(before.length + 1);
  await expect.poll(() => kept(page)).toEqual([]);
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
  await page.getByRole('button', { name: 'Save it' }).click();
  await expect(page.getByText('Server: saved ✓')).toBeVisible({ timeout: 10_000 });
  expect((await rideIds(page)).length).toBe(before.length + 1);
  await expect.poll(() => kept(page)).toEqual([]);
});
