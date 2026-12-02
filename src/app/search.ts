/** Pure fuzzy matching for the quick-open palette (no DOM, no storage). */

export interface Match {
  score: number;
  /** Indices into the text of the matched characters. */
  positions: number[];
}

// Score bands: exact > prefix > word-start > acronym > contiguous > scattered.
const EXACT = 1000;
const PREFIX = 900;
const WORD = 700;
const ACRONYM = 600;
const CONTIGUOUS = 500;
const SCATTERED = 300;

const isAlnum = (c: string) => /[a-z0-9]/i.test(c);
function wordStart(text: string, i: number): boolean {
  if (i === 0) return true;
  const p = text[i - 1];
  const c = text[i];
  return !isAlnum(p) || (p >= 'a' && p <= 'z' && c >= 'A' && c <= 'Z');
}
const range = (from: number, len: number) => Array.from({ length: len }, (_, k) => from + k);

/** Case-insensitive subsequence match of `query` in `text`; null when it does not match. */
export function fuzzyMatch(query: string, text: string): Match | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q || q.length > t.length) return null;
  if (t === q) return { score: EXACT, positions: range(0, q.length) };
  if (t.startsWith(q)) return { score: PREFIX, positions: range(0, q.length) };

  let first = -1;
  let boundary = -1;
  for (let i = t.indexOf(q); i !== -1; i = t.indexOf(q, i + 1)) {
    if (first < 0) first = i;
    if (wordStart(text, i)) {
      boundary = i;
      break;
    }
  }
  if (boundary >= 0) return { score: WORD - Math.min(boundary, 50) / 10, positions: range(boundary, q.length) };

  // Acronym: every query character starts a word ("lcs" in "Longest Common Subsequence").
  const acro: number[] = [];
  for (let i = 0, from = 0; i < q.length; i++) {
    let j = from;
    while (j < t.length && !(t[j] === q[i] && wordStart(text, j))) j++;
    if (j >= t.length) break;
    acro.push(j);
    from = j + 1;
  }
  if (acro.length === q.length) return { score: ACRONYM, positions: acro };

  if (first >= 0) return { score: CONTIGUOUS - Math.min(first, 50) / 10, positions: range(first, q.length) };

  // Scattered subsequence: greedy left to right, then tightened from the right.
  const pos: number[] = [];
  for (let i = 0, from = 0; i < q.length; i++) {
    const j = t.indexOf(q[i], from);
    if (j < 0) return null;
    pos.push(j);
    from = j + 1;
  }
  // Tighten: walk back from the last match, taking the closest earlier occurrence of each character.
  for (let i = pos.length - 2; i >= 0; i--) {
    const j = t.lastIndexOf(q[i], pos[i + 1] - 1);
    if (j > pos[i]) pos[i] = j;
  }
  const span = pos[pos.length - 1] - pos[0] + 1;
  return { score: Math.max(100, SCATTERED - (span - q.length) * 5), positions: pos };
}

export interface SearchItem {
  id: string;
  kind: 'file' | 'example';
  name: string;
  /** Folder path of a user file, e.g. `dp/knapsack`. */
  path?: string;
  tags?: string[];
  difficulty?: string;
  /** Source code, read lazily; only called for queries of 3+ characters that missed by name. */
  code?: () => string | null | undefined;
}

export interface Snippet {
  /** 1-based line number of the first matching line. */
  line: number;
  text: string;
  hits: number[];
}

export interface Result {
  item: SearchItem;
  tier: 'recent' | 'name' | 'meta' | 'content' | 'all';
  score: number;
  nameHits: number[];
  /** Faint secondary text: the folder path, or the matching (else first) tag, with highlight positions. */
  sub: { text: string; hits: number[] };
  snippet?: Snippet;
}

export const MAX_RESULTS = 50;
export const MIN_CONTENT_QUERY = 3;
const SNIPPET_MAX = 90;

function snippetOf(code: string, q: string): Snippet | null {
  const needle = q.toLowerCase();
  const lines = code.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n];
    const at = raw.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    const lead = raw.length - raw.trimStart().length;
    let start = Math.min(lead, at);
    let text = raw.slice(start).trimEnd();
    let idx = at - start;
    if (text.length > SNIPPET_MAX) {
      const from = Math.max(0, idx - 24);
      text = (from > 0 ? '…' : '') + text.slice(from, from + SNIPPET_MAX);
      idx = idx - from + (from > 0 ? 1 : 0);
      start += from;
    }
    return { line: n + 1, text, hits: range(idx, Math.min(needle.length, Math.max(0, text.length - idx))) };
  }
  return null;
}

const defaultSub = (it: SearchItem) => ({ text: it.kind === 'file' ? (it.path ?? '') : (it.tags?.[0] ?? ''), hits: [] as number[] });

/**
 * Ranks items for a query. Name matches come first, then path/tag matches (scored lower), then,
 * for queries of 3+ characters, code-content matches. Ties go to the shorter name. Capped at `limit`.
 * With an empty query: `recent` ids (most recent first), then the remaining items (files, then examples).
 */
export function search(items: SearchItem[], query: string, recent: readonly string[] = [], limit = MAX_RESULTS): Result[] {
  const q = query.trim();
  if (!q) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const seen = new Set<string>();
    const out: Result[] = [];
    for (const id of recent) {
      const it = byId.get(id);
      if (it && !seen.has(id)) {
        seen.add(id);
        out.push({ item: it, tier: 'recent', score: 0, nameHits: [], sub: defaultSub(it) });
      }
    }
    const rest = items.filter((i) => !seen.has(i.id)).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'file' ? -1 : 1));
    for (const it of rest) out.push({ item: it, tier: 'all', score: 0, nameHits: [], sub: defaultSub(it) });
    return out.slice(0, limit);
  }

  const TIER = { name: 0, meta: 1, content: 2 } as const;
  const out: Result[] = [];
  const unmatched: SearchItem[] = [];
  for (const it of items) {
    const m = fuzzyMatch(q, it.name);
    if (m) {
      out.push({ item: it, tier: 'name', score: m.score, nameHits: m.positions, sub: defaultSub(it) });
      continue;
    }
    let best: { score: number; sub: Result['sub'] } | null = null;
    if (it.kind === 'file' && it.path) {
      const pm = fuzzyMatch(q, it.path);
      if (pm) best = { score: pm.score, sub: { text: it.path, hits: pm.positions } };
    }
    for (const tag of it.tags ?? []) {
      const tm = fuzzyMatch(q, tag);
      if (tm && (!best || tm.score > best.score)) best = { score: tm.score, sub: { text: tag, hits: tm.positions } };
    }
    if (best) out.push({ item: it, tier: 'meta', score: best.score, nameHits: [], sub: best.sub });
    else unmatched.push(it);
  }
  if (q.length >= MIN_CONTENT_QUERY) {
    for (const it of unmatched) {
      const code = it.code?.();
      const snip = code ? snippetOf(code, q) : null;
      if (snip) out.push({ item: it, tier: 'content', score: -snip.line, nameHits: [], sub: defaultSub(it), snippet: snip });
    }
  }
  out.sort((a, b) => TIER[a.tier as keyof typeof TIER] - TIER[b.tier as keyof typeof TIER] || b.score - a.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name));
  return out.slice(0, limit);
}
