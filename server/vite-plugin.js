// Runs the sync API inside `vite` (dev) and `vite preview`, so `npm run dev` stays one command.
// It uses its own database, data/dev.db, separate from production's data/japatype.db.
import { join } from 'node:path';
import { openDb } from './db.js';
import { createApi } from './api.js';

export function japatypeApi({ dataDir }) {
  let db = null;
  let api = null;
  const mount = (server) => {
    db ??= openDb(join(dataDir, 'dev.db'));
    api ??= createApi({ db, codesPerHour: 100 });
    server.middlewares.use((req, res, next) => {
      const path = req.url.split('?')[0];
      if (path === '/api' || path.startsWith('/api/')) api(req, res);
      else next();
    });
  };
  return {
    name: 'japatype-api',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}
