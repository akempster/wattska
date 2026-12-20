import { expect, test } from '@playwright/test';

test('pause, change settings and devices, and carry on with the same ride', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveCount(0); // not while riding
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();

  const back = page.getByRole('button', { name: 'Back to your ride' });
  await expect(page.getByText(/Ride paused at/)).toBeVisible();
  const slider = page.locator('label.slider', { hasText: 'Difficulty' }).locator('input');
  await slider.fill('85');
  // Keys on this page leave the ride alone.
  await page.locator('h3').first().click();
  await page.keyboard.press('p');
  await page.keyboard.press(' ');

  // Devices: dropping and pairing again mid-ride. The simulator pedals, but the ride stays held.
  await page.locator('nav').getByRole('link', { name: 'Devices' }).click();
  await page.waitForTimeout(1500);
  await expect(page.getByText(/Ride paused at/)).toBeVisible();
  await page.locator('.device-row', { hasText: 'Trainer' }).getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('button', { name: 'Simulator' })).toBeDisabled();

  await back.click();
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(page.getByText('Difficulty 85%')).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

  // Leaving some other way, such as the phone's Back button, pauses it too.
  await page.evaluate(() => (location.hash = 'career'));
  await expect(page.getByText(/Ride paused at/)).toBeVisible();
  await back.click();
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click(); // under 10 s: not saved
  await expect(page.getByText(/Ride paused at/)).toHaveCount(0);
});
