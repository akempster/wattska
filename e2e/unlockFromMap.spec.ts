import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

/** The core package as the dev server serves it, for code run in the page. */
const CORE = `/@fs${resolve('packages/core/src/index.ts')}`;

test('a locked road can be bought from the start screen: a course note button and price tags on the map', async ({ page, request }) => {
  await request.put('/api/exploration', { data: { openAll: false } });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-river-2"])').selectOption('valley-river-2');

  // Nothing earned yet on a fresh server, so the course's button can't buy it.
  const note = page.locator('.lock-note');
  await expect(note).toContainText('Still needs Mill lane');
  await expect(note.getByRole('button', { name: 'Not enough Gels' })).toBeDisabled();

  // Tap Mill lane's price tag, where the map puts it.
  const canvas = page.locator('.course-map canvas');
  const at = await canvas.evaluate(async (cv: HTMLCanvasElement, corePath: string) => {
    const draw = await import('/src/views/map/draw.ts');
    const core = await import(corePath);
    const w = core.homeWorld();
    const view = await (await fetch('/api/exploration')).json();
    const prices = new Map<string, string>();
    for (const r of w.roads) if (!core.isRoadOpen(w, view, r.id)) prices.set(r.id, `🔒 ${core.roadPrice(w, r.id, view.unlocked.length)}`);
    const v = draw.fitWorld(draw.mapWorld(w).bounds, cv.clientWidth, cv.clientHeight, 26);
    const { tags } = draw.placeLabels(document.createElement('canvas').getContext('2d')!, cv.clientWidth, cv.clientHeight, w, v, { names: true, prices });
    return tags.find((t: { road: string }) => t.road === 'mill-lane')!;
  }, CORE);
  await canvas.click({ position: { x: at.x + 3, y: at.y + 2 } });
  const buy = page.locator('.course-map .lock-note');
  await expect(buy).toContainText('Mill lane');
  await expect(buy.getByRole('button', { name: 'Not enough Gels' })).toBeDisabled();
  await buy.getByRole('button', { name: 'Cancel' }).click();
  await expect(buy).toHaveCount(0);

  // Tapping away from any tag offers nothing.
  await canvas.click({ position: { x: 4, y: 4 } });
  await expect(buy).toHaveCount(0);
});

test('with enough Gels, the course button buys every road it still needs', async ({ page, request }) => {
  await request.put('/api/exploration', { data: { openAll: false } });
  // A fresh server has nothing earned: pretend it has, and answer purchases as the server would.
  const real = await (await request.get('/api/exploration')).json();
  let view = { ...real, balance: 10_000 };
  const bought: string[] = [];
  await page.route('**/api/exploration', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: view }) : r.fallback()));
  await page.route('**/api/exploration/unlock', (r) => {
    const { road } = r.request().postDataJSON();
    bought.push(road);
    view = { ...view, unlocked: [...view.unlocked, road], balance: view.balance - 100 };
    return r.fulfill({ json: view });
  });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-river-2"])').selectOption('valley-river-2');
  await page.locator('.lock-note').getByRole('button', { name: /^Unlock for/ }).click();
  await expect(page.getByRole('button', { name: 'Go to start line' })).toBeEnabled();
  await expect(page.locator('.lock-note')).toHaveCount(0);
  expect(bought).toHaveLength(3);
});
