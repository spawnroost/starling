import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Env } from './env';
import { schema, type Db } from './db';

export function createAuth(db: Db, env: Env) {
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.WEB_ORIGIN],
    database: drizzleAdapter(db, { provider: 'pg', schema, usePlural: true }),
    // Email + password is the only sign-in method. No mail service, so no verification.
    emailAndPassword: { enabled: true, minPasswordLength: 8, requireEmailVerification: false },
  });
}
export type Auth = ReturnType<typeof createAuth>;
