import { resolve } from 'node:path';

export interface Env {
  PORT: number;
  HOST: string;
  TRUST_PROXY: boolean;
  DATABASE_URL: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  WEB_ORIGIN: string;
  NODE_ENV: string;
  PROBLEMS_DIR: string;
}

export function parseEnv(e: Record<string, string | undefined> = process.env): Env {
  const NODE_ENV = e.NODE_ENV ?? 'development';
  const prod = NODE_ENV === 'production';
  const problems: string[] = [];

  if (prod) {
    for (const k of ['DATABASE_URL', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL', 'WEB_ORIGIN']) if (!e[k]) problems.push(`${k} is required in production`);
    if (e.BETTER_AUTH_SECRET && e.BETTER_AUTH_SECRET.length < 32) problems.push('BETTER_AUTH_SECRET must be at least 32 characters (openssl rand -hex 32)');
  } else if (!e.BETTER_AUTH_SECRET) {
    problems.push('BETTER_AUTH_SECRET is required');
  }
  const port = Number(e.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push('PORT must be an integer between 0 and 65535');
  if (problems.length) throw new Error(`Invalid environment (see server/.env.example):\n  - ${problems.join('\n  - ')}`);

  return {
    PORT: port,
    HOST: e.HOST || (prod ? '0.0.0.0' : '127.0.0.1'),
    TRUST_PROXY: e.TRUST_PROXY === '1',
    DATABASE_URL: e.DATABASE_URL ?? 'postgres://dsav:dsav@localhost:5440/dsav',
    BETTER_AUTH_SECRET: e.BETTER_AUTH_SECRET!,
    BETTER_AUTH_URL: e.BETTER_AUTH_URL ?? 'http://localhost:8787',
    WEB_ORIGIN: e.WEB_ORIGIN ?? 'http://localhost:5173',
    NODE_ENV,
    // Dev reads the web app's problem JSONs in place; production expects them copied next to the server (./problems).
    PROBLEMS_DIR: e.PROBLEMS_DIR || (prod ? resolve(process.cwd(), 'problems') : new URL('../../src/problems', import.meta.url).pathname),
  };
}
