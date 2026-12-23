import { expect, test } from '@playwright/test';

test('weights take a decimal typed key by key, and the heart rate tile leads with the zone', async ({ page, request }) => {
  const before = await (await request.get('/api/profile')).json();
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto('/#settings');
  const type = async (label: string, text: string) => {
    const box = page.getByLabel(label);
    await box.fill('');
    await box.pressSequentially(text);
    await expect(box).toHaveValue(text);
    await box.blur();
  };
  await type('Rider weight (kg)', '70.5');
  await type('Bike weight (kg)', '8,25'); // a comma, as some keyboards give
  await expect(page.getByLabel('Bike weight (kg)')).toHaveValue('8.3');
  await type('Cassette (teeth, smallest first)', '11, 12, 13');
  // Emptied, a weight keeps its last number.
  await page.getByLabel('Height (cm)').fill('');
  await page.getByLabel('Height (cm)').blur();
  await expect(page.getByLabel('Height (cm)')).not.toHaveValue('');
  const save = async () => {
    await page.getByRole('button', { name: 'Save rider' }).click();
    // Beside the button: the setups card has a "Saved." of its own.
    await expect(page.getByRole('button', { name: 'Save rider' }).locator('xpath=..').getByText('Saved.', { exact: true })).toBeVisible();
  };
  await save();
  const { profile } = await (await request.get('/api/profile')).json();
  expect(profile).toMatchObject({ riderMassKg: 70.5, bikeMassKg: 8.3, cassette: [11, 12, 13], heightCm: before.profile.heightCm });

  // No max heart rate: bpm alone. With one: the zone, then bpm.
  const hr = page.locator('.tile', { has: page.getByText('Heart rate', { exact: true }) }).locator('.tile-value');
  const toLine = async () => {
    await page.goto('/#ride');
    if (await page.getByRole('button', { name: 'Use simulator' }).isVisible()) await page.getByRole('button', { name: 'Use simulator' }).click();
    await page.getByRole('button', { name: 'Go to start line' }).click();
  };
  await toLine();
  await expect(hr).toHaveText(/^\d+bpm$/);
  await page.getByRole('button', { name: 'Settings' }).click();
  await type('Max heart rate (bpm), for HR zones', '190');
  await page.getByRole('button', { name: 'Save rider' }).click();
  await page.getByRole('button', { name: 'Back to your ride' }).click();
  await expect(hr).toHaveText(/^Z\d\.\d\d+bpm$/);
  expect(await hr.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true); // fits the tile
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await request.put('/api/profile', { data: before.profile }); // as the other tests found it
});
