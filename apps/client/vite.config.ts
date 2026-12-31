import prefresh from '@prefresh/vite';
import { defineConfig } from 'vite';
import { buildInfo } from '../../scripts/build-info.ts';

const build = buildInfo();

export default defineConfig({
  // Swaps changed components in place while developing.
  plugins: [prefresh()],
  // As in tsconfig.json, which Prefresh doesn't read: without it, the app fails while developing ("h is not defined").
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  define: { __WATTSKA_BUILD__: JSON.stringify(build) },
  server: {
    host: true,
    port: Number(process.env.CLIENT_PORT ?? 5173),
    // The Host stays the app's own, as behind a real reverse proxy: the server compares it with the page's.
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? 8787}`, changeOrigin: false } },
  },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1500 },
});
