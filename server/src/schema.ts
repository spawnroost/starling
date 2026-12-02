import { boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

// ---- better-auth tables (plural names) ----
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  createdAt: ts('created_at').defaultNow().notNull(),
  updatedAt: ts('updated_at').defaultNow().$onUpdate(() => new Date()).notNull(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: ts('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().$onUpdate(() => new Date()).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: ts('access_token_expires_at'),
    refreshTokenExpiresAt: ts('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().$onUpdate(() => new Date()).notNull(),
  },
  (t) => [index('accounts_user_id_idx').on(t.userId)],
);

export const verifications = pgTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: ts('expires_at').notNull(),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().$onUpdate(() => new Date()).notNull(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);

// ---- app tables ----
const userRef = () => text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' });

export const solutions = pgTable(
  'solutions',
  {
    userId: userRef(),
    slug: text('slug').notNull(),
    code: text('code').notNull(),
    args: text('args').notNull().default(''),
    updatedAt: ts('updated_at').defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.slug] })],
);

export const attempts = pgTable(
  'attempts',
  {
    id: text('id').primaryKey(),
    userId: userRef(),
    slug: text('slug').notNull(),
    code: text('code').notNull(),
    args: text('args').notNull().default(''),
    passed: boolean('passed'),
    createdAt: ts('created_at').defaultNow().notNull(),
  },
  (t) => [index('attempts_user_slug_idx').on(t.userId, t.slug, t.createdAt)],
);

export const solves = pgTable(
  'solves',
  {
    userId: userRef(),
    slug: text('slug').notNull(),
    firstSolvedAt: ts('first_solved_at').defaultNow().notNull(),
    lastSolvedAt: ts('last_solved_at').defaultNow().notNull(),
    times: integer('times').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.userId, t.slug] })],
);

export const activity = pgTable(
  'activity',
  {
    userId: userRef(),
    day: date('day', { mode: 'string' }).notNull(),
    edits: integer('edits').notNull().default(0),
    solves: integer('solves').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

export const fileTrees = pgTable('file_trees', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  tree: jsonb('tree').notNull(),
  updatedAt: ts('updated_at').defaultNow().notNull(),
});
