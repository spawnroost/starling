import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { createAuth } from './auth';
import { createDb } from './db';
import { parseEnv, type Env } from './env';
import { loadProblemMeta, type ProblemMeta } from './problems';

let env: Env;
let problems: ProblemMeta[];
try {
  env = parseEnv();
  problems = loadProblemMeta(env.PROBLEMS_DIR);
} catch (err) {
  console.error(`startup failed: ${(err as Error).message}`);
  process.exit(1);
}

const { db, pool } = createDb(env.DATABASE_URL);
const app = createApp({ db, auth: createAuth(db, env), env, problems });
const server = serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST }, (i) =>
  console.log(`api listening on http://${i.address}:${i.port} (${env.NODE_ENV}, ${problems.length} problems)`),
);

let stopping = false;
const shutdown = (signal: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down`);
  const force = setTimeout(() => {
    console.error('shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000);
  force.unref();
  server.close(async () => {
    await pool.end().catch((err) => console.error('pool.end failed:', err.message));
    process.exit(0);
  });
  (server as Partial<Server>).closeIdleConnections?.();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
