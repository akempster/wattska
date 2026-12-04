import { fileURLToPath } from 'node:url';
import { buildInfo } from '../../../scripts/build-info.ts';
import { buildApp } from './app.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const app = await buildApp({
  dataDir: process.env.NEUTRON_DATA_DIR ?? `${here}../../../data`,
  clientDist: process.env.NEUTRON_CLIENT_DIST ?? `${here}../../client/dist`,
  logger: process.env.NEUTRON_LOG !== '0',
  build: buildInfo(),
});

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
await app.listen({ port, host });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
