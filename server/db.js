// The server's SQLite database (node:sqlite, built into Node 24). Schema changes are numbered
// migrations, tracked with PRAGMA user_version.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = [
  // 1: sync codes, and the attempts each code's devices uploaded
  `CREATE TABLE codes (
     id INTEGER PRIMARY KEY,
     hash TEXT NOT NULL UNIQUE,      -- SHA-256 of the normalized code; the code itself isn't kept
     created_at INTEGER NOT NULL
   );
   CREATE TABLE attempts (
     seq INTEGER PRIMARY KEY AUTOINCREMENT, -- paging cursor; AUTOINCREMENT never reuses a value
     code_id INTEGER NOT NULL REFERENCES codes (id),
     id TEXT NOT NULL,               -- made by the device, unique per code
     device TEXT NOT NULL,
     ts INTEGER NOT NULL,
     row TEXT NOT NULL,              -- the whole row as JSON
     received_at INTEGER NOT NULL,
     UNIQUE (code_id, id)
   );
   CREATE INDEX attempts_by_code ON attempts (code_id, seq);`,
];

/** Open (and create or migrate) the database at `path`, or ':memory:'. */
export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  if (version > MIGRATIONS.length) {
    throw new Error(`${path} was made by a newer version of JapaType (schema ${version})`);
  }
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return db;
}
