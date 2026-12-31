import { defineConfig } from '@playwright/test';

// Several runs at once, each with its own server and data: E2E_SLOT=1, 2… with `--shard=1/3` and so on.
const SLOT = Number(process.env.E2E_SLOT ?? 0);
const WEB = 5199 + SLOT;
const API = 8799 + SLOT;
const DATA = SLOT ? `.e2e-data/slot-${SLOT}` : '.e2e-data';

export default defineConfig({
  testDir: 'e2e',
  outputDir: SLOT ? `test-results/slot-${SLOT}` : 'test-results',
  // The machines that run the checks are smaller and have no graphics card: a slow answer there isn't a wrong one.
  timeout: process.env.CI ? 180_000 : 90_000,
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB}`,
    // Use the locally installed Chrome; set PW_CHANNEL=chromium to use Playwright's own build.
    channel: process.env.PW_CHANNEL ?? 'chrome',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `rm -rf ${DATA} && node scripts/dev.mjs`,
    url: `http://localhost:${WEB}`,
    reuseExistingServer: false,
    timeout: 60_000,
    // Test rides last seconds, so they count as rides rather than false starts.
    env: { PORT: String(WEB), API_PORT: String(API), WATTSKA_DATA_DIR: DATA, WATTSKA_MIN_RIDE_S: '5', WATTSKA_LOGINS: process.env.E2E_LOGINS ?? '1' },
  },
});
