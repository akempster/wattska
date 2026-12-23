import { execFileSync } from 'node:child_process';
import { expect, type Page, test } from '@playwright/test';

const PW = 'a long enough password';
const account = (page: Page) => page.locator('#account');

async function ride(page: Page): Promise<void> {
  await page.goto('/#ride');
  await page.getByRole('button', { name: 'Use simulator' }).click();
  await page.locator('select:has(option[value="valley-beeches-2"])').selectOption('valley-beeches-2');
  await page.getByRole('button', { name: 'Go to start line' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForTimeout(12_000);
  await page.getByRole('button', { name: 'End' }).click();
  await page.getByRole('button', { name: 'Save & end' }).click();
}

test.skip(process.env.E2E_LOGINS === '0', 'logins are switched off');

test('riders on one device keep to their own data, and one whose sign-in ran out loses nothing', async ({ page, request }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => localStorage.setItem('neutron.e2e.simAsReal', '1'));
  const homeRides = async () => (await (await request.get('/api/rides')).json()).rides.length as number;
  const before = await homeRides();
  // The first account needs the code in the server's log, which this test can't see: the command line gives it one too.
  const code = execFileSync('node', ['apps/server/src/accountCli.ts', 'setup'], { env: { ...process.env, NEUTRON_DATA_DIR: process.env.E2E_SLOT ? `.e2e-data/slot-${process.env.E2E_SLOT}` : '.e2e-data' } }).toString().match(/\w{4}-\w{4}-\w{4}/)![0];

  await page.goto('/#settings/account');
  await account(page).getByLabel('Code from the server log').fill(code);
  await account(page).getByLabel('Username').fill('alice');
  await account(page).getByLabel('New password').fill(PW);
  await account(page).getByRole('button', { name: 'Create account' }).click();
  await expect(account(page)).toContainText('Signed in as alice, the owner');
  await account(page).getByText('Riders and invites').click();
  await account(page).getByLabel('Invite someone').fill('Bob');
  await account(page).getByRole('button', { name: 'Make an invite code' }).click();
  const invite = await account(page).locator('.code').innerText();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/owner.png` });
  await account(page).getByRole('button', { name: 'Sign out' }).click();

  // Bob, on the same device.
  await account(page).getByRole('button', { name: 'I have an invite' }).click();
  await account(page).getByLabel('Code').fill(invite);
  await account(page).getByLabel('Username').fill('bob');
  await account(page).getByLabel('New password').fill(PW);
  await account(page).getByRole('button', { name: 'Create account' }).click();
  await expect(account(page)).toContainText('Signed in as bob');
  await expect(account(page)).not.toContainText('Riders and invites');
  const bob = await page.evaluate(() => JSON.parse(localStorage.getItem('neutron.rider')!).id as string);
  const bobs = async () => ((await (await page.request.get(`/api/r/${bob}/rides`)).json()).rides as unknown[]).length;

  // His sign-in ends while he rides: the ride waits here, and goes to nobody else.
  await page.context().clearCookies();
  await ride(page);
  await expect(page.getByText('bob is no longer signed in')).toBeVisible({ timeout: 20_000 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/again.png` });
  // Not even when the device is used without signing in.
  await page.goto('/#settings/account');
  await account(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(account(page)).toContainText('Signing in is optional');
  await page.waitForTimeout(2000);
  expect(await homeRides()).toBe(before);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/out.png` });

  await account(page).getByLabel('Username').fill('bob');
  await account(page).getByLabel('Password').fill(PW);
  await account(page).getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await expect(account(page)).toContainText('Signed in as bob');
  await expect.poll(bobs, { timeout: 20_000 }).toBe(1);
  expect(await homeRides()).toBe(before);
  await page.goto('/#rides');
  await expect(page.locator('a[href*="/fit"]').first()).toHaveAttribute('href', new RegExp(`^/api/r/${bob}/rides/`));
});
