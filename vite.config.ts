import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
// @ts-ignore -- plain ESM module shared with the production server
import { createApi } from './server/api.mjs';

const dataDir = path.resolve(process.env.PENNY_DATA_DIR || path.join(__dirname, 'data'));

// base: './' keeps every asset path relative, so dist/ works when served from any root.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'penny-pincher-api',
      configureServer(server) {
        const api = createApi({ dataDir });
        server.middlewares.use((req, res, next) => api(req, res, next));
      },
    },
  ],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  server: { port: Number(process.env.PORT) || 5190, strictPort: true, watch: { ignored: ['**/data/**'] } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);
