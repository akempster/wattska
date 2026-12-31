import { expect, test } from '@playwright/test';
import { backTo2D } from './view.ts';

test.afterEach(backTo2D);

const PHONES = [[915, 412], [740, 360]] as const;

for (const view of ['3D', '2D'])
  test(`the ride's buttons stay clear of the rider on a sideways phone, in ${view}`, async ({ page }) => {
    await page.setViewportSize({ width: PHONES[0][0], height: PHONES[0][1] });
    await page.goto('/#ride');
    await page.getByRole('button', { name: 'Use simulator' }).click();
    await page.getByRole('button', { name: 'Go to start line' }).click();
    const start = page.getByRole('button', { name: 'Start', exact: true });
    await expect(start).toBeVisible();
    const other = page.getByRole('button', { name: view, exact: true }); // it names the view to switch to
    if (await other.count()) await other.click();
    await expect(other).toHaveCount(0);

    // The rider is just left of the middle in 3D, and near the left edge in 2D. The simulator's own bar lies along the bottom.
    const clear = async () => {
      for (const [width, height] of PHONES) {
        await page.setViewportSize({ width, height });
        const { groups, bar, heights } = await page.locator('.ride-controls').evaluate((c) => {
          const box = (e: Element) => ({ what: e.textContent, ...(e.getBoundingClientRect().toJSON() as DOMRect) });
          return {
            groups: [...c.querySelectorAll('.rc-group > *')].map(box),
            bar: box(c.querySelector('.test-bar')!),
            heights: [...c.querySelectorAll('button')].map((b) => b.getBoundingClientRect().height),
          };
        });
        expect(groups.length).toBeGreaterThan(2);
        for (const b of groups) {
          const at = `${b.what} at ${width} px`;
          if (view === '3D') expect(b.right < width * 0.42 || b.left > width * 0.54, at).toBe(true);
          else expect(b.left, at).toBeGreaterThan(width * 0.19);
          expect(b.left, at).toBeGreaterThanOrEqual(0);
          expect(b.right, at).toBeLessThanOrEqual(width);
          expect(b.bottom, at).toBeLessThanOrEqual(bar.y);
        }
        expect(bar.bottom).toBeLessThanOrEqual(height);
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(35);
      }
    };
    await clear();
    await start.click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await clear();
    // The most buttons there are: paused, at fixed watts, about to end.
    await page.getByRole('button', { name: 'ERG', exact: true }).click();
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByRole('button', { name: 'End', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Keep riding' })).toBeVisible();
    await clear();
  });
