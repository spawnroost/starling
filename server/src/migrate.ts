import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { createDb } from './db';

const url = process.env.DATABASE_URL ?? (process.env.NODE_ENV === 'production' ? '' : 'postgres://dsav:dsav@localhost:5440/dsav');
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
// MIGRATIONS_DIR overrides the default; the default is ./drizzle relative to the working directory (server/ in dev and in the image).
const folder = process.env.MIGRATIONS_DIR ?? resolve(process.cwd(), 'drizzle');
const { db, pool } = createDb(url);
try {
  await migrate(db, { migrationsFolder: folder });
  console.log('migrations applied');
} catch (err) {
  console.error('migration failed:', (err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
