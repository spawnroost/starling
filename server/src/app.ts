import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Auth } from './auth';
import { schema, type Db } from './db';
import type { Env } from './env';
import type { ProblemMeta } from './problems';
import { createRateLimiter } from './rate-limit';
import { addDays, computeStreaks, dayIn, validTimezone } from './stats';

const { solutions, attempts, solves, activity } = schema;

const MAX_CODE = 64 * 1024;
const KEEP_ATTEMPTS = 50;

const code = z.string().refine((s) => Buffer.byteLength(s) <= MAX_CODE, 'code too large (max 64 KB)');
const args = z.string().max(4096);
const slugParam = z.string().regex(/^[a-z0-9-]{1,80}$/);
const solutionBody = z.object({ code, args, updatedAt: z.number().int().optional() });
const attemptBody = z.object({ code, args, passed: z.boolean().nullable().optional() });
const solveBody = z.object({ code, args });
const pingBody = z.object({ edits: z.number().int().min(1).max(100).optional() }).optional();

export interface AppDeps {
  db: Db;
  auth: Auth;
  env: Env;
  problems: ProblemMeta[];
}

type Vars = { Variables: { userId: string } };

export function createApp({ db, auth, problems }: AppDeps) {
  const app = new Hono<Vars>();
  const allow = createRateLimiter();

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));

  // Everything below needs a session.
  app.use('/api/*', async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: 'unauthorized' }, 401);
    if (!allow(session.user.id)) return c.json({ error: 'rate limited' }, 429);
    c.set('userId', session.user.id);
    return next();
  });

  const parse = async <T extends z.ZodType>(c: Context<Vars>, schema: T): Promise<z.infer<T> | null> => {
    const raw = await c.req.json().catch(() => undefined);
    const r = schema.safeParse(raw);
    return r.success ? r.data : null;
  };
  const tzOf = (c: Context<Vars>) => validTimezone(c.req.header('x-timezone'));
  const today = (c: Context<Vars>) => dayIn(tzOf(c));

  const bump = (userId: string, day: string, field: 'edits' | 'solves', by = 1) =>
    db
      .insert(activity)
      .values({ userId, day, [field]: by })
      .onConflictDoUpdate({ target: [activity.userId, activity.day], set: { [field]: sql`${activity[field]} + ${by}` } });

  const prune = (userId: string, slug: string) =>
    db.delete(attempts).where(
      and(
        eq(attempts.userId, userId),
        eq(attempts.slug, slug),
        notInArray(
          attempts.id,
          db.select({ id: attempts.id }).from(attempts).where(and(eq(attempts.userId, userId), eq(attempts.slug, slug))).orderBy(desc(attempts.createdAt)).limit(KEEP_ATTEMPTS),
        ),
      ),
    );

  const computeStats = async (userId: string, tz: string) => {
    const [days, solved] = await Promise.all([
      db.select({ day: activity.day, edits: activity.edits, solves: activity.solves }).from(activity).where(eq(activity.userId, userId)),
      db.select({ slug: solves.slug }).from(solves).where(eq(solves.userId, userId)),
    ]);
    const now = dayIn(tz);
    const active = days.filter((d) => d.edits + d.solves > 0).map((d) => d.day);
    const { current, longest } = computeStreaks(active, now);
    const since = addDays(now, -364);
    const solvedSet = new Set(solved.map((s) => s.slug));
    const byTag: Record<string, { solved: number; total: number }> = {};
    for (const p of problems) for (const t of p.tags) {
      const e = (byTag[t] ??= { solved: 0, total: 0 });
      e.total++;
      if (solvedSet.has(p.slug)) e.solved++;
    }
    return {
      solvedTotal: solved.length,
      solvedSlugs: [...solvedSet],
      byTag,
      currentStreak: current,
      longestStreak: longest,
      today: now,
      days: days.filter((d) => d.day >= since).map((d) => ({ day: d.day, edits: d.edits, solves: d.solves })),
    };
  };

  app.get('/api/me/progress', async (c) => {
    const userId = c.get('userId');
    const [sols, solved, stats] = await Promise.all([
      db.select({ slug: solutions.slug, code: solutions.code, args: solutions.args, updatedAt: solutions.updatedAt }).from(solutions).where(eq(solutions.userId, userId)),
      db.select().from(solves).where(eq(solves.userId, userId)),
      computeStats(userId, tzOf(c)),
    ]);
    return c.json({
      solutions: sols.map((s) => ({ ...s, updatedAt: s.updatedAt.getTime() })),
      solves: solved.map((s) => ({ slug: s.slug, firstSolvedAt: s.firstSolvedAt.getTime(), lastSolvedAt: s.lastSolvedAt.getTime(), times: s.times })),
      stats,
    });
  });

  app.get('/api/stats', async (c) => c.json(await computeStats(c.get('userId'), tzOf(c))));

  app.put('/api/solutions/:slug', async (c) => {
    const slug = slugParam.safeParse(c.req.param('slug'));
    const body = await parse(c, solutionBody);
    if (!slug.success || !body) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    const at = new Date(Math.min(body.updatedAt ?? Date.now(), Date.now()));
    // Only a newer-or-equal write replaces an existing row, so replayed offline writes cannot clobber fresher ones.
    await db
      .insert(solutions)
      .values({ userId, slug: slug.data, code: body.code, args: body.args, updatedAt: at })
      .onConflictDoUpdate({ target: [solutions.userId, solutions.slug], set: { code: body.code, args: body.args, updatedAt: at }, setWhere: sql`${solutions.updatedAt} <= excluded.updated_at` });
    return c.json({ ok: true });
  });

  app.get('/api/attempts/:slug', async (c) => {
    const slug = slugParam.safeParse(c.req.param('slug'));
    if (!slug.success) return c.json({ error: 'invalid' }, 400);
    const rows = await db.select().from(attempts).where(and(eq(attempts.userId, c.get('userId')), eq(attempts.slug, slug.data))).orderBy(desc(attempts.createdAt)).limit(KEEP_ATTEMPTS);
    return c.json({ attempts: rows.map((r) => ({ id: r.id, code: r.code, args: r.args, passed: r.passed, createdAt: r.createdAt.getTime() })) });
  });

  app.post('/api/attempts/:slug', async (c) => {
    const slug = slugParam.safeParse(c.req.param('slug'));
    const body = await parse(c, attemptBody);
    if (!slug.success || !body) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    const [last] = await db.select().from(attempts).where(and(eq(attempts.userId, userId), eq(attempts.slug, slug.data))).orderBy(desc(attempts.createdAt)).limit(1);
    if (last && last.code === body.code && last.args === body.args && last.passed === (body.passed ?? null)) return c.json({ id: last.id, created: false });
    const id = randomUUID();
    await db.insert(attempts).values({ id, userId, slug: slug.data, code: body.code, args: body.args, passed: body.passed ?? null });
    await prune(userId, slug.data);
    return c.json({ id, created: true });
  });

  app.post('/api/solves/:slug', async (c) => {
    const slug = slugParam.safeParse(c.req.param('slug'));
    const body = await parse(c, solveBody);
    if (!slug.success || !body) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    await db
      .insert(solves)
      .values({ userId, slug: slug.data })
      .onConflictDoUpdate({ target: [solves.userId, solves.slug], set: { lastSolvedAt: new Date(), times: sql`${solves.times} + 1` } });
    await db.insert(attempts).values({ id: randomUUID(), userId, slug: slug.data, code: body.code, args: body.args, passed: true });
    await prune(userId, slug.data);
    await bump(userId, today(c), 'solves');
    return c.json({ ok: true });
  });

  app.post('/api/activity/ping', async (c) => {
    const body = await parse(c, pingBody.unwrap().or(z.undefined()));
    await bump(c.get('userId'), today(c), 'edits', body?.edits ?? 1);
    return c.json({ ok: true });
  });

  return app;
}
