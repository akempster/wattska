import { fileURLToPath } from 'node:url';
import { buildInfo } from '../../../scripts/build-info.ts';
import { buildApp } from './app.ts';
import { mqttFromEnv } from './mqtt.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const build = buildInfo();
const app = await buildApp({
  dataDir: process.env.NEUTRON_DATA_DIR ?? `${here}../../../data`,
  clientDist: process.env.NEUTRON_CLIENT_DIST ?? `${here}../../client/dist`,
  logger: process.env.NEUTRON_LOG !== '0',
  build,
  mqtt: mqttFromEnv(process.env),
  logins:
    process.env.NEUTRON_LOGINS === '1'
      ? { setupCode: (code) => console.log(`\n  Logins are on. To make the first account, use this code in Settings, Account: ${code}\n`) }
      : null,
  // Shortest ride that counts (s); only the end-to-end tests change it.
  ...(process.env.NEUTRON_MIN_RIDE_S ? { minCountedS: Number(process.env.NEUTRON_MIN_RIDE_S) } : {}),
});

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
await app.listen({ port, host });
// One line even with request logging off, so `npm run dev` shows the API is up and which version.
if (process.env.NEUTRON_LOG === '0') console.log(`  neutron server ${build.version} listening on port ${port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
