// The production server: the built app plus the sync API, in one Node 24 process.
//   npm run build && npm start
// Settings come from environment variables:
//   PORT              default 8787
//   HOST              default 0.0.0.0 (all interfaces)
//   DATA_DIR          where japatype.db lives, default ./data
//   JAPATYPE_SIGNUPS  "closed" stops handing out new sync codes
//   JAPATYPE_TRUST_PROXY=1  read the client IP from X-Forwarded-For (only behind your own proxy)
// Put HTTPS in front of it (a reverse proxy, or the hosting platform's).
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { createStatic } from './static.js';

/** An http.Server serving the API under /api and `dist` for everything else. */
export function createApp({ db, dist, ...apiOptions }) {
  const api = createApi({ db, ...apiOptions });
  const files = createStatic(dist);
  return createServer((req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/api' || path.startsWith('/api/')) api(req, res);
    else files(req, res);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '../..');
  const dist = join(root, 'dist');
  if (!existsSync(join(dist, 'index.html'))) {
    console.error('dist/ is missing: run `npm run build` first.');
    process.exit(1);
  }
  const dataDir = resolve(process.env.DATA_DIR || join(root, 'data'));
  const db = openDb(join(dataDir, 'japatype.db'));
  const server = createApp({
    db,
    dist,
    signups: process.env.JAPATYPE_SIGNUPS !== 'closed',
    trustProxy: process.env.JAPATYPE_TRUST_PROXY === '1',
  });
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  server.listen(port, host, () => {
    console.log(`JapaType on http://${host === '0.0.0.0' ? 'localhost' : host}:${port} (data in ${dataDir})`);
  });
  const stop = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    server.closeAllConnections();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
