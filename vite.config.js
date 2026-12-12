import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { japatypeApi } from './server/vite-plugin.js';

export default defineConfig({
  base: './',
  server: { port: 5173, strictPort: true },
  // The sync API (server/api.js) also runs under `npm run dev` and `npm run preview`.
  plugins: [japatypeApi({ dataDir: fileURLToPath(new URL('./data', import.meta.url)) })],
});
