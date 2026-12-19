import { expect, test } from '@playwright/test';

test('the ride screen shows the real gear, and flashes each Click press with what it did', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start' }).click();

  // The simulator rides 50×17.
  const gear = page.locator('.tile', { has: page.getByText('Gear', { exact: true }) });
  await expect(gear).toContainText('50×17', { timeout: 30_000 });

  // A stand-in for the Click: the app's own wiring, fed button presses.
  const press = (button: string) =>
    page.evaluate(async (b) => {
      const w = window as unknown as { click?: { fire(b: string): void } };
      if (!w.click) {
        const { attach } = await import('/src/store/devices.ts' as string);
        const ls: Record<string, (v: unknown) => void> = {};
        attach('controller', { name: 'Zwift Click', on: (ev: string, fn: (v: unknown) => void) => (ls[ev] = fn), disconnect: async () => {} });
        w.click = { fire: (button) => ls.button!({ button, raw: '23' }) };
      }
      w.click.fire(b);
    }, button);
  const before = Number((await page.getByText(/^Difficulty \d+%/).textContent())!.match(/\d+/)![0]);
  const flash = page.locator('.shift-flash.press');
  await press('y');
  await expect(flash).toContainText(`Difficulty ${before + 10}%`);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await press('b');
  await expect(flash).toContainText(`Difficulty ${before}%`);
  await press('z');
  await expect(flash).toContainText('Left');
  await expect(flash).toHaveCount(0);

  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
  // Usually under 10 s, so not saved; if it was, take it away again, as other tests count the test rides.
  await expect(page.getByRole('button', { name: 'Save & end' })).toHaveCount(0);
  await page.waitForTimeout(1000);
  const { rides } = await (await page.request.get('/api/test-rides')).json();
  for (const r of rides) await page.request.delete(`/api/test-rides/${r.id}`);
});
