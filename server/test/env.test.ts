import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env';
import { loadProblemMeta } from '../src/problems';

const good = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db/x', BETTER_AUTH_SECRET: 'x'.repeat(32), BETTER_AUTH_URL: 'https://a.example', WEB_ORIGIN: 'https://a.example' };

describe('parseEnv in production', () => {
  it('accepts a full config and defaults to 0.0.0.0', () => {
    const e = parseEnv(good);
    expect(e.HOST).toBe('0.0.0.0');
    expect(e.TRUST_PROXY).toBe(false);
  });
  it.each(['DATABASE_URL', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL', 'WEB_ORIGIN'])('requires %s', (k) => {
    expect(() => parseEnv({ ...good, [k]: undefined })).toThrow(k);
  });
  it('rejects a short secret', () => {
    expect(() => parseEnv({ ...good, BETTER_AUTH_SECRET: 'short' })).toThrow(/32/);
  });
  it('defaults to 127.0.0.1 outside production', () => {
    expect(parseEnv({ BETTER_AUTH_SECRET: 'x' }).HOST).toBe('127.0.0.1');
  });
});

describe('loadProblemMeta', () => {
  it('throws for a missing dir', () => {
    expect(() => loadProblemMeta('/nonexistent-problems-dir')).toThrow(/PROBLEMS_DIR/);
  });
  it('throws for an empty dir', () => {
    expect(() => loadProblemMeta(mkdtempSync(join(tmpdir(), 'problems-')))).toThrow(/no .json/);
  });
});
