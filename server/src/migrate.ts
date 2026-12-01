import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './db';

const url = process.env.DATABASE_URL ?? 'postgres://dsav:dsav@localhost:5440/dsav';
const { db, pool } = createDb(url);
await migrate(db, { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
await pool.end();
console.log('migrations applied');
