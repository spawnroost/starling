import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createAuth } from '../src/auth';
import { createDb } from '../src/db';
import { parseEnv } from '../src/env';

try {
  process.loadEnvFile(new URL('../.env', import.meta.url).pathname);
} catch {
  /* no .env: fall back to defaults below */
}
process.env.BETTER_AUTH_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.NODE_ENV = 'test';

const env = parseEnv();
const { db, pool } = createDb(env.DATABASE_URL);
const app = createApp({ db, auth: createAuth(db, env), env, problems: [{ slug: 'two-sum-ii', tags: ['two pointers'] }, { slug: 'valid-palindrome', tags: [] }] });

const call = (path: string, init: RequestInit & { cookie?: string } = {}) => {
  const { cookie, ...rest } = init;
  return app.request(path, {
    ...rest,
    headers: { 'content-type': 'application/json', origin: env.WEB_ORIGIN, 'x-timezone': 'Asia/Kolkata', ...(cookie ? { cookie } : {}), ...(rest.headers as object) },
  });
};
const json = (body: unknown) => JSON.stringify(body);

describe('signed out', () => {
  it.each([
    ['GET', '/api/me/progress'],
    ['GET', '/api/stats'],
    ['PUT', '/api/solutions/two-sum-ii'],
    ['GET', '/api/attempts/two-sum-ii'],
    ['POST', '/api/attempts/two-sum-ii'],
    ['POST', '/api/solves/two-sum-ii'],
    ['POST', '/api/activity/ping'],
  ])('%s %s answers 401', async (method, path) => {
    const res = await call(path, { method, body: method === 'GET' ? undefined : '{}' });
    expect(res.status).toBe(401);
  });
  it('has no auth-providers endpoint (email + password only)', async () => {
    expect((await call('/api/auth-providers')).status).toBe(401);
  });
});

describe('health', () => {
  it('answers 200 when the database is up', async () => {
    const res = await call('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('csrf', () => {
  const post = (headers: Record<string, string>) => call('/api/activity/ping', { method: 'POST', body: '{}', headers });
  it('rejects a foreign Origin with 403', async () => {
    expect((await post({ origin: 'https://evil.example' })).status).toBe(403);
  });
  it('rejects a missing Origin with 403', async () => {
    expect((await post({ origin: '' })).status).toBe(403);
  });
  it('rejects a non-JSON content type with 403', async () => {
    expect((await post({ 'content-type': 'text/plain' })).status).toBe(403);
    expect((await post({ 'content-type': 'application/x-www-form-urlencoded' })).status).toBe(403);
  });
  it('lets a matching Origin + JSON through to the session check', async () => {
    expect((await post({})).status).toBe(401);
    expect((await post({ 'content-type': 'application/json; charset=utf-8' })).status).toBe(401);
  });
  it('does not apply to GET', async () => {
    expect((await call('/api/stats', { headers: { origin: 'https://evil.example' } })).status).toBe(401);
  });
});

describe('body limit', () => {
  it('answers 413 JSON above 128 KB', async () => {
    const res = await call('/api/solutions/two-sum-ii', { method: 'PUT', body: json({ code: 'x'.repeat(130 * 1024), args: '' }) });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'payload too large' });
  });
});

describe('email + password', () => {
  const email = () => `p-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;
  it('rejects passwords under 8 characters', async () => {
    const res = await call('/api/auth/sign-up/email', { method: 'POST', body: json({ name: 'S', email: email(), password: 'short' }) });
    expect(res.status).toBe(400);
  });
  it('accepts 8 characters and rejects a wrong password', async () => {
    const e = email();
    expect((await call('/api/auth/sign-up/email', { method: 'POST', body: json({ name: 'S', email: e, password: '12345678' }) })).status).toBe(200);
    expect((await call('/api/auth/sign-in/email', { method: 'POST', body: json({ email: e, password: '87654321' }) })).status).toBe(401);
    expect((await call('/api/auth/sign-in/email', { method: 'POST', body: json({ email: e, password: '12345678' }) })).status).toBe(200);
  });
  it('rejects a duplicate email', async () => {
    const e = email();
    await call('/api/auth/sign-up/email', { method: 'POST', body: json({ name: 'S', email: e, password: '12345678' }) });
    const res = await call('/api/auth/sign-up/email', { method: 'POST', body: json({ name: 'S', email: e, password: '12345678' }) });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('signed in', () => {
  let cookie = '';
  beforeAll(async () => {
    const res = await call('/api/auth/sign-up/email', { method: 'POST', body: json({ name: 'T', email: `t-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`, password: 'password-1234' }) });
    expect(res.status).toBe(200);
    cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    expect(cookie).toContain('session_token');
  });

  it('syncs a solution (newer write wins, stale write ignored)', async () => {
    const t = Date.now() - 10_000;
    expect((await call('/api/solutions/two-sum-ii', { method: 'PUT', cookie, body: json({ code: 'v2', args: 'a = 2', updatedAt: t }) })).status).toBe(200);
    await call('/api/solutions/two-sum-ii', { method: 'PUT', cookie, body: json({ code: 'old', args: 'a = 0', updatedAt: t - 5000 }) });
    const p = (await (await call('/api/me/progress', { cookie })).json()) as { solutions: { slug: string; code: string }[] };
    expect(p.solutions).toEqual([expect.objectContaining({ slug: 'two-sum-ii', code: 'v2' })]);
  });

  it('rejects oversized code', async () => {
    const res = await call('/api/solutions/two-sum-ii', { method: 'PUT', cookie, body: json({ code: 'x'.repeat(70_000), args: '' }) });
    expect(res.status).toBe(400);
  });

  it('snapshots attempts, dedupes, and lists newest first', async () => {
    await call('/api/attempts/two-sum-ii', { method: 'POST', cookie, body: json({ code: 'a', args: '' }) });
    const dup = (await (await call('/api/attempts/two-sum-ii', { method: 'POST', cookie, body: json({ code: 'a', args: '' }) })).json()) as { created: boolean };
    expect(dup.created).toBe(false);
    await call('/api/attempts/two-sum-ii', { method: 'POST', cookie, body: json({ code: 'b', args: '' }) });
    const list = (await (await call('/api/attempts/two-sum-ii', { cookie })).json()) as { attempts: { code: string }[] };
    expect(list.attempts.map((a) => a.code)).toEqual(['b', 'a']);
  });

  it('records a solve, activity, and stats', async () => {
    expect((await call('/api/solves/two-sum-ii', { method: 'POST', cookie, body: json({ code: 'done', args: '' }) })).status).toBe(200);
    await call('/api/activity/ping', { method: 'POST', cookie, body: '{}' });
    const s = (await (await call('/api/stats', { cookie })).json()) as { solvedTotal: number; byTag: Record<string, { solved: number; total: number }>; currentStreak: number; days: { edits: number; solves: number }[] };
    expect(s.solvedTotal).toBe(1);
    expect(s.byTag['two pointers']).toEqual({ solved: 1, total: 1 });
    expect(s.currentStreak).toBe(1);
    expect(s.days[0]).toMatchObject({ edits: 1, solves: 1 });
    const list = (await (await call('/api/attempts/two-sum-ii', { cookie })).json()) as { attempts: { passed: boolean | null }[] };
    expect(list.attempts[0].passed).toBe(true);
  });

  it('keeps only the newest 50 attempts', async () => {
    for (let i = 0; i < 52; i++) await call('/api/attempts/valid-palindrome', { method: 'POST', cookie, body: json({ code: `c${i}`, args: '' }) });
    const list = (await (await call('/api/attempts/valid-palindrome', { cookie })).json()) as { attempts: { code: string }[] };
    expect(list.attempts).toHaveLength(50);
    expect(list.attempts[0].code).toBe('c51');
  });

  it('404s an unknown slug, 400s a malformed one', async () => {
    expect((await call('/api/solutions/not-a-problem', { method: 'PUT', cookie, body: json({ code: 'x', args: '' }) })).status).toBe(404);
    expect((await call('/api/attempts/not-a-problem', { cookie })).status).toBe(404);
    expect((await call('/api/attempts/not-a-problem', { method: 'POST', cookie, body: json({ code: 'x', args: '' }) })).status).toBe(404);
    expect((await call('/api/solves/not-a-problem', { method: 'POST', cookie, body: json({ code: 'x', args: '' }) })).status).toBe(404);
    expect((await call('/api/solutions/Bad_Slug', { method: 'PUT', cookie, body: json({ code: 'x', args: '' }) })).status).toBe(400);
    expect((await call('/api/solutions/scratch', { method: 'PUT', cookie, body: json({ code: 'x', args: '' }) })).status).toBe(200);
  });

  it('caps an activity ping at 20 edits', async () => {
    const before = (await (await call('/api/stats', { cookie })).json()) as { days: { edits: number }[] };
    await call('/api/activity/ping', { method: 'POST', cookie, body: json({ edits: 90 }) });
    const after = (await (await call('/api/stats', { cookie })).json()) as { days: { edits: number }[] };
    expect(after.days[0].edits - before.days[0].edits).toBe(20);
  });

  it('closes the pool', async () => {
    await pool.end();
  });
});
