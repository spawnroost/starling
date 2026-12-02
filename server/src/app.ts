import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { logger } from 'hono/logger';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Auth } from './auth';
import { schema, type Db } from './db';
import type { Env } from './env';
import type { ProblemMeta } from './problems';
import { createRateLimiter } from './rate-limit';
import { addDays, computeStreaks, dayIn, validTimezone } from './stats';

const { solutions, attempts, solves, activity, fileTrees } = schema;

const MAX_CODE = 64 * 1024;
const KEEP_ATTEMPTS = 50;
const MAX_PING_EDITS = 20;

const code = z.string().refine((s) => Buffer.byteLength(s) <= MAX_CODE, 'code too large (max 64 KB)');
const args = z.string().max(4096);
const slugParam = z.string().regex(/^[a-z0-9-]{1,80}$/);
const FILE_SLUG = /^f-[a-z0-9]{10}$/;
const MAX_NODES = 2000;
const treeNode = z.object({
  id: z.string().regex(/^[fd]-[a-z0-9]{10}$/),
  kind: z.enum(['file', 'folder']),
  name: z.string().min(1).max(120),
  parent: z.string().nullable(),
  createdAt: z.number().int(),
});
const treeBody = z
  .object({ nodes: z.array(treeNode).max(MAX_NODES), updatedAt: z.number().int().optional() })
  .superRefine((t, ctx) => {
    const byId = new Map(t.nodes.map((n) => [n.id, n]));
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (byId.size !== t.nodes.length) return bad('duplicate ids');
    for (const n of t.nodes) {
      if ((n.kind === 'file') !== n.id.startsWith('f-')) return bad('id prefix does not match kind');
      if (n.parent !== null && byId.get(n.parent)?.kind !== 'folder') return bad('parent must be a folder in the set');
    }
    for (const n of t.nodes) {
      const seen = new Set<string>();
      for (let cur: string | null = n.id; cur; cur = byId.get(cur)?.parent ?? null) {
        if (seen.has(cur)) return bad('cycle');
        seen.add(cur);
      }
    }
  });
const solutionBody = z.object({ code, args, updatedAt: z.number().int().optional() });
const attemptBody = z.object({ code, args, passed: z.boolean().nullable().optional() });
const solveBody = z.object({ code, args });
const pingBody = z.object({ edits: z.number().int().min(1).optional() }).optional();

export interface AppDeps {
  db: Db;
  auth: Auth;
  env: Env;
  problems: ProblemMeta[];
}

type Vars = { Variables: { userId: string } };

const MAX_BODY = 128 * 1024;
const MAX_TREE_BODY = 256 * 1024; // 2000 nodes do not fit in 128 KB; Caddy's limit is 256 KB
const IP_LIMIT_PER_MIN = 300;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createApp({ db, auth, env, problems }: AppDeps) {
  const app = new Hono<Vars>();
  const allow = createRateLimiter();
  const allowIp = createRateLimiter(IP_LIMIT_PER_MIN);
  // 'scratch' is the old free scratch pad (kept for old clients); f-xxxxxxxxxx slugs are the user's own files.
  const known = new Set([...problems.map((p) => p.slug), 'scratch']);

  const clientIp = (c: Context): string => {
    if (env.TRUST_PROXY) {
      // Caddy appends the real peer address, so the right-most entry is the only one a client cannot forge.
      const last = c.req.header('x-forwarded-for')?.split(',').pop()?.trim();
      if (last) return last;
    }
    try {
      return getConnInfo(c).remote.address ?? 'unknown';
    } catch {
      return 'unknown'; // no socket (in-process requests, tests)
    }
  };

  app.use('*', async (c, next) => (c.req.path === '/api/health' ? next() : logger()(c, next)));
  app.onError((err, c) => {
    console.error(`unhandled error on ${c.req.method} ${c.req.path}:`, err);
    return c.json({ error: 'internal error' }, 500);
  });

  app.get('/api/health', async (c) => {
    try {
      await db.execute(sql`select 1`);
      return c.json({ ok: true });
    } catch (err) {
      console.error('health check failed:', (err as Error).message);
      return c.json({ ok: false }, 503);
    }
  });

  app.use('/api/*', (c, next) => bodyLimit({ maxSize: c.req.path === '/api/tree' ? MAX_TREE_BODY : MAX_BODY, onError: (c) => c.json({ error: 'payload too large' }, 413) })(c, next));
  app.use('/api/*', async (c, next) => (allowIp(clientIp(c)) ? next() : c.json({ error: 'rate limited' }, 429)));

  // CSRF for our own routes: JSON content type (not sendable by a plain cross-site form) and our own Origin.
  // better-auth's /api/auth/* does its own origin check.
  app.use('/api/*', async (c, next) => {
    if (SAFE_METHODS.has(c.req.method) || c.req.path.startsWith('/api/auth/')) return next();
    const type = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') return c.json({ error: 'forbidden' }, 403);
    if (c.req.header('origin') !== env.WEB_ORIGIN) return c.json({ error: 'forbidden' }, 403);
    return next();
  });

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
  /** 400 for a malformed slug, 404 for one that is not a known problem. */
  const slugOf = (c: Context<Vars>): { slug: string } | { res: Response } => {
    const r = slugParam.safeParse(c.req.param('slug'));
    if (!r.success) return { res: c.json({ error: 'invalid' }, 400) };
    if (!known.has(r.data) && !FILE_SLUG.test(r.data)) return { res: c.json({ error: 'unknown problem' }, 404) };
    return { slug: r.data };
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
    const [sols, solved, stats, [treeRow]] = await Promise.all([
      db.select({ slug: solutions.slug, code: solutions.code, args: solutions.args, updatedAt: solutions.updatedAt }).from(solutions).where(eq(solutions.userId, userId)),
      db.select().from(solves).where(eq(solves.userId, userId)),
      computeStats(userId, tzOf(c)),
      db.select().from(fileTrees).where(eq(fileTrees.userId, userId)),
    ]);
    return c.json({
      solutions: sols.map((s) => ({ ...s, updatedAt: s.updatedAt.getTime() })),
      solves: solved.map((s) => ({ slug: s.slug, firstSolvedAt: s.firstSolvedAt.getTime(), lastSolvedAt: s.lastSolvedAt.getTime(), times: s.times })),
      stats,
      tree: treeRow ? { nodes: treeRow.tree as unknown[], updatedAt: treeRow.updatedAt.getTime() } : null,
    });
  });

  app.put('/api/tree', async (c) => {
    const body = await parse(c, treeBody);
    if (!body) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    const at = new Date(Math.min(body.updatedAt ?? Date.now(), Date.now()));
    // Same rule as solutions: only a newer-or-equal write replaces the stored tree.
    await db
      .insert(fileTrees)
      .values({ userId, tree: body.nodes, updatedAt: at })
      .onConflictDoUpdate({ target: fileTrees.userId, set: { tree: body.nodes, updatedAt: at }, setWhere: sql`${fileTrees.updatedAt} <= excluded.updated_at` });
    return c.json({ ok: true });
  });

  app.delete('/api/files/:slug', async (c) => {
    const slug = c.req.param('slug');
    if (!FILE_SLUG.test(slug)) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    await db.delete(solutions).where(and(eq(solutions.userId, userId), eq(solutions.slug, slug)));
    await db.delete(attempts).where(and(eq(attempts.userId, userId), eq(attempts.slug, slug)));
    return c.json({ ok: true });
  });

  app.get('/api/stats', async (c) => c.json(await computeStats(c.get('userId'), tzOf(c))));

  app.put('/api/solutions/:slug', async (c) => {
    const s = slugOf(c);
    if ('res' in s) return s.res;
    const body = await parse(c, solutionBody);
    if (!body) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    const at = new Date(Math.min(body.updatedAt ?? Date.now(), Date.now()));
    // Only a newer-or-equal write replaces an existing row, so replayed offline writes cannot clobber fresher ones.
    await db
      .insert(solutions)
      .values({ userId, slug: s.slug, code: body.code, args: body.args, updatedAt: at })
      .onConflictDoUpdate({ target: [solutions.userId, solutions.slug], set: { code: body.code, args: body.args, updatedAt: at }, setWhere: sql`${solutions.updatedAt} <= excluded.updated_at` });
    return c.json({ ok: true });
  });

  app.get('/api/attempts/:slug', async (c) => {
    const s = slugOf(c);
    if ('res' in s) return s.res;
    const rows = await db.select().from(attempts).where(and(eq(attempts.userId, c.get('userId')), eq(attempts.slug, s.slug))).orderBy(desc(attempts.createdAt)).limit(KEEP_ATTEMPTS);
    return c.json({ attempts: rows.map((r) => ({ id: r.id, code: r.code, args: r.args, passed: r.passed, createdAt: r.createdAt.getTime() })) });
  });

  app.post('/api/attempts/:slug', async (c) => {
    const s = slugOf(c);
    if ('res' in s) return s.res;
    const body = await parse(c, attemptBody);
    if (!body) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    const [last] = await db.select().from(attempts).where(and(eq(attempts.userId, userId), eq(attempts.slug, s.slug))).orderBy(desc(attempts.createdAt)).limit(1);
    if (last && last.code === body.code && last.args === body.args && last.passed === (body.passed ?? null)) return c.json({ id: last.id, created: false });
    const id = randomUUID();
    await db.insert(attempts).values({ id, userId, slug: s.slug, code: body.code, args: body.args, passed: body.passed ?? null });
    await prune(userId, s.slug);
    return c.json({ id, created: true });
  });

  app.post('/api/solves/:slug', async (c) => {
    const s = slugOf(c);
    if ('res' in s) return s.res;
    if (!known.has(s.slug)) return c.json({ error: 'unknown problem' }, 404); // solves are for built-in problems only
    const body = await parse(c, solveBody);
    if (!body) return c.json({ error: 'invalid' }, 400);
    const userId = c.get('userId');
    await db
      .insert(solves)
      .values({ userId, slug: s.slug })
      .onConflictDoUpdate({ target: [solves.userId, solves.slug], set: { lastSolvedAt: new Date(), times: sql`${solves.times} + 1` } });
    await db.insert(attempts).values({ id: randomUUID(), userId, slug: s.slug, code: body.code, args: body.args, passed: true });
    await prune(userId, s.slug);
    await bump(userId, today(c), 'solves');
    return c.json({ ok: true });
  });

  app.post('/api/activity/ping', async (c) => {
    const body = await parse(c, pingBody.unwrap().or(z.undefined()));
    await bump(c.get('userId'), today(c), 'edits', Math.min(body?.edits ?? 1, MAX_PING_EDITS));
    return c.json({ ok: true });
  });

  return app;
}
