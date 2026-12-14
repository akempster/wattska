import { defineConfig } from '@playwright/test';

const WEB = 5199;
const API = 8799;

export default defineConfig({
  testDir: 'e2e',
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
    command: 'rm -rf .e2e-data && node scripts/dev.mjs',
    url: `http://localhost:${WEB}`,
    reuseExistingServer: false,
    timeout: 60_000,
    // Test rides last seconds, so they count as rides rather than false starts.
    env: { PORT: String(WEB), API_PORT: String(API), NEUTRON_DATA_DIR: '.e2e-data', NEUTRON_MIN_RIDE_S: '5' },
  },
});
