import { ArrowLeft, Flame, CircleCheck, Trophy } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Button, IconButton, Panel } from '../design';
import { allProblems } from '../problems';
import type { Stats } from './api';
import { refreshStats, useSync } from './sync';

const DAY = 86_400_000;
const utc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function level(n: number) {
  return n <= 0 ? 0 : n < 5 ? 1 : n < 20 ? 2 : n < 60 ? 3 : 4;
}

function Calendar({ stats }: { stats: Stats }) {
  const cells = useMemo(() => {
    const by = new Map(stats.days.map((d) => [d.day, d]));
    const end = utc(stats.today);
    const start0 = end - 364 * DAY;
    const start = start0 - new Date(start0).getUTCDay() * DAY; // back to the Sunday of that week
    const out: { day: string; edits: number; solves: number; col: number; row: number }[] = [];
    for (let t = start, i = 0; t <= end; t += DAY, i++) {
      const day = iso(t);
      const d = by.get(day);
      out.push({ day, edits: d?.edits ?? 0, solves: d?.solves ?? 0, col: Math.floor(i / 7), row: i % 7 });
    }
    return out;
  }, [stats]);
  const cols = (cells.at(-1)?.col ?? 0) + 1;
  const months = useMemo(() => {
    const m: { col: number; label: string }[] = [];
    let last = -1;
    for (const c of cells) {
      if (c.row !== 0) continue;
      const mo = +c.day.slice(5, 7);
      if (mo !== last) {
        last = mo;
        if (m.length && c.col - m[m.length - 1].col < 3) m.pop(); // too close to the previous label
        m.push({ col: c.col, label: new Date(utc(c.day)).toLocaleString(undefined, { month: 'short', timeZone: 'UTC' }) });
      }
    }
    return m;
  }, [cells]);

  return (
    <div className="cal" style={{ ['--cols' as string]: cols }}>
      <div className="cal__months">
        {months.map((m) => (
          <span key={m.col} style={{ gridColumn: m.col + 1 }}>{m.label}</span>
        ))}
      </div>
      <div className="cal__grid" role="img" aria-label="Activity over the last year">
        {cells.map((c) => (
          <i key={c.day} className={`cal__cell cal__cell--${level(c.edits + c.solves * 10)}`} style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }} title={`${c.day}: ${c.edits} edits, ${c.solves} solves`} />
        ))}
      </div>
      <div className="cal__legend">
        Less {[0, 1, 2, 3, 4].map((l) => <i key={l} className={`cal__cell cal__cell--${l}`} />)} More
      </div>
    </div>
  );
}

export function Progress({ onBack, onSignIn }: { onBack: () => void; onSignIn: () => void }) {
  const { user, stats, solved } = useSync();
  useEffect(() => void refreshStats(), [user]);

  const total = allProblems.filter((p) => p.slug !== 'scratch').length;
  const tags = stats ? Object.entries(stats.byTag).sort((a, b) => b[1].solved - a[1].solved || a[0].localeCompare(b[0])) : [];
  const solvedCount = stats?.solvedTotal ?? [...solved].filter((s) => s !== 'scratch').length;

  return (
    <Panel title="Progress" actions={<IconButton size="sm" label="Back to editor" icon={<ArrowLeft />} onClick={onBack} />}>
      <div className="progress">
        {!user && (
          <div className="progress__cta">
            <span>Sign in to track streaks, a yearly activity calendar and solves by pattern.</span>
            <Button size="sm" variant="primary" onClick={onSignIn}>Sign in</Button>
          </div>
        )}
        <div className="stat-row">
          <div className="stat"><CircleCheck /><b>{solvedCount}<small> / {total}</small></b><span>Solved</span></div>
          <div className="stat"><Flame /><b>{stats?.currentStreak ?? 0}<small> days</small></b><span>Current streak</span></div>
          <div className="stat"><Trophy /><b>{stats?.longestStreak ?? 0}<small> days</small></b><span>Longest streak</span></div>
        </div>
        {stats && (
          <>
            <h3 className="progress__h">Solved by pattern</h3>
            <ul className="tags">
              {tags.map(([tag, v]) => (
                <li key={tag}>
                  <span>{tag}</span>
                  <div className="tags__bar"><i style={{ width: `${v.total ? (v.solved / v.total) * 100 : 0}%` }} /></div>
                  <em>{v.solved}/{v.total}</em>
                </li>
              ))}
              {tags.length === 0 && <li className="progress__none">No patterns yet.</li>}
            </ul>
            <h3 className="progress__h">Activity, last 365 days</h3>
            <Calendar stats={stats} />
          </>
        )}
        {user && !stats && <p className="empty">Loading…</p>}
      </div>
    </Panel>
  );
}
