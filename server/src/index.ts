import { serve } from '@hono/node-server';
import { createApp } from './app';
import { createAuth } from './auth';
import { createDb } from './db';
import { parseEnv } from './env';
import { loadProblemMeta } from './problems';

const env = parseEnv();
const { db } = createDb(env.DATABASE_URL);
const app = createApp({ db, auth: createAuth(db, env), env, problems: loadProblemMeta(env.PROBLEMS_DIR) });
serve({ fetch: app.fetch, port: env.PORT }, (i) => console.log(`api listening on http://localhost:${i.port}`));
