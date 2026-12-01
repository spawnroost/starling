import { describe, expect, it } from 'vitest';
import { addDays, computeStreaks, dayIn, validTimezone } from '../src/stats';

describe('dayIn (timezone-aware)', () => {
  const t = new Date('2026-12-02T01:30:00Z');
  it('maps one instant to different local days', () => {
    expect(dayIn('UTC', t)).toBe('2026-12-02');
    expect(dayIn('America/Los_Angeles', t)).toBe('2026-12-01');
    expect(dayIn('Asia/Kolkata', t)).toBe('2026-12-02');
    expect(dayIn('Pacific/Auckland', new Date('2026-12-01T12:00:00Z'))).toBe('2026-12-02');
  });
  it('falls back to UTC on a bad zone', () => {
    expect(validTimezone('Not/AZone')).toBe('UTC');
    expect(dayIn('Not/AZone', t)).toBe('2026-12-02');
  });
});

describe('addDays', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('computeStreaks', () => {
  it('is zero with no activity', () => {
    expect(computeStreaks([], '2026-12-02')).toEqual({ current: 0, longest: 0 });
  });
  it('counts a run ending today', () => {
    expect(computeStreaks(['2026-11-30', '2026-12-01', '2026-12-02'], '2026-12-02')).toEqual({ current: 3, longest: 3 });
  });
  it('keeps the streak alive when only yesterday is active', () => {
    expect(computeStreaks(['2026-11-30', '2026-12-01'], '2026-12-02').current).toBe(2);
  });
  it('breaks after a missed day but remembers the longest', () => {
    const r = computeStreaks(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-12-02'], '2026-12-02');
    expect(r).toEqual({ current: 1, longest: 4 });
    expect(computeStreaks(['2026-11-20', '2026-11-21'], '2026-12-02').current).toBe(0);
  });
  it('ignores duplicates and order, and spans year ends', () => {
    expect(computeStreaks(['2027-01-01', '2026-12-31', '2026-12-31', '2026-12-30'], '2027-01-01')).toEqual({ current: 3, longest: 3 });
  });
  it('depends on the user timezone for "today"', () => {
    const now = new Date('2026-12-02T01:30:00Z'); // still Dec 1 in Los Angeles
    const days = ['2026-11-30', '2026-12-01'];
    expect(computeStreaks(days, dayIn('America/Los_Angeles', now)).current).toBe(2); // today = Dec 1, active
    expect(computeStreaks(days, dayIn('UTC', now)).current).toBe(2); // today = Dec 2, yesterday keeps it alive
    expect(computeStreaks(days, '2026-12-03').current).toBe(0);
  });
});
