import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';
// @ts-ignore -- plain ESM module shared with the production server
import { createApi, serverPort } from './server/api.mjs';


// base: './' keeps every asset path relative, so dist/ works when served from any root.
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    {
      name: 'penny-pincher-api',
      configureServer(server) {
        const api = createApi({ projectDir: __dirname, envDataDir: process.env.PENNY_DATA_DIR });
        server.middlewares.use((req, res, next) => api(req, res, next));
      },
    },
  ],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  server: { port: serverPort(process.env), strictPort: true, watch: { ignored: ['**/data/**'] } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);
