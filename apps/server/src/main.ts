import { fileURLToPath } from 'node:url';
import { buildInfo } from '../../../scripts/build-info.ts';
import { buildApp } from './app.ts';
import { mqttFromEnv } from './mqtt.ts';
import { loginsSetting, setting, sourceSetting } from './setting.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const logins = loginsSetting();
const sourceUrl = sourceSetting();
const build = buildInfo();
const app = await buildApp({
  dataDir: setting('DATA_DIR') ?? `${here}../../../data`,
  clientDist: setting('CLIENT_DIST') ?? `${here}../../client/dist`,
  logger: setting('LOG') !== '0',
  build,
  sourceUrl,
  mqtt: mqttFromEnv(process.env),
  logins:
    logins !== 'off'
      ? { required: logins === 'required', setupCode: (code) => console.log(`\n  Logins are on. To make the first account, open the app and use this code (in Settings, Account, if signing in is optional): ${code}\n`) }
      : null,
  // Shortest ride that counts (s); only the end-to-end tests change it.
  ...(setting('MIN_RIDE_S') ? { minCountedS: Number(setting('MIN_RIDE_S')) } : {}),
});

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
await app.listen({ port, host });
// One line even with request logging off, so `npm run dev` shows the API is up and which version.
if (setting('LOG') === '0') console.log(`  wattska server ${build.version} listening on port ${port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
