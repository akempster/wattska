import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';
import { buildInfo } from '../../scripts/build-info.ts';

const build = buildInfo();

export default defineConfig({
  plugins: [preact()],
  define: { __NEUTRON_BUILD__: JSON.stringify(build) },
  server: {
    host: true,
    port: Number(process.env.CLIENT_PORT ?? 5173),
    proxy: { '/api': `http://127.0.0.1:${process.env.API_PORT ?? 8787}` },
  },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1500 },
});
