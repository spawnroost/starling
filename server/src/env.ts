export interface Env {
  PORT: number;
  DATABASE_URL: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  WEB_ORIGIN: string;
  NODE_ENV: string;
  PROBLEMS_DIR: string;
}

export function parseEnv(e: Record<string, string | undefined> = process.env): Env {
  const need = (k: string) => {
    const v = e[k];
    if (!v) throw new Error(`Missing env var ${k} (see server/.env.example)`);
    return v;
  };
  return {
    PORT: Number(e.PORT ?? 8787),
    DATABASE_URL: e.DATABASE_URL ?? 'postgres://dsav:dsav@localhost:5440/dsav',
    BETTER_AUTH_SECRET: need('BETTER_AUTH_SECRET'),
    BETTER_AUTH_URL: e.BETTER_AUTH_URL ?? 'http://localhost:8787',
    WEB_ORIGIN: e.WEB_ORIGIN ?? 'http://localhost:5173',
    NODE_ENV: e.NODE_ENV ?? 'development',
    PROBLEMS_DIR: e.PROBLEMS_DIR ?? new URL('../../src/problems', import.meta.url).pathname,
  };
}
