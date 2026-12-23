import { defineConfig } from '@playwright/test';

// Several runs at once, each with its own server and data: E2E_SLOT=1, 2… with `--shard=1/3` and so on.
const SLOT = Number(process.env.E2E_SLOT ?? 0);
const WEB = 5199 + SLOT;
const API = 8799 + SLOT;
const DATA = SLOT ? `.e2e-data/slot-${SLOT}` : '.e2e-data';

export default defineConfig({
  testDir: 'e2e',
  outputDir: SLOT ? `test-results/slot-${SLOT}` : 'test-results',
  timeout: 90_000,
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
    env: { PORT: String(WEB), API_PORT: String(API), NEUTRON_DATA_DIR: DATA, NEUTRON_MIN_RIDE_S: '5', NEUTRON_LOGINS: process.env.E2E_LOGINS ?? '1' },
  },
});
