import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const hub = process.env.TWIN_HUB_URL ?? 'http://localhost:7800';

export default defineConfig({
  root: resolve(__dirname),
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: { input: { index: resolve(__dirname, 'index.html'), compare: resolve(__dirname, 'compare.html') } },
  },
  server: {
    port: 5173,
    proxy: { '/api': hub, '/live': { target: hub.replace('http', 'ws'), ws: true } },
  },
});
