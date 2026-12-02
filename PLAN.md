# Starling (DSA visualizer): plan (created 2026-12-01)

Name: **Starling** (decided 2026-12-02). Repo: github.com/spawnroost/starling (renamed from jsxrunner; old code deleted 2026-12-02). Planned URL: starling.spawnroost.com.

A web app where you write LeetCode-style JS and the visualization updates live as you type, line by line. Focus: an editor that feels snappy like Zed, plus clear animations. No game layer.

## Why build it (gap in existing tools)
- Python Tutor: runs your code, but the visuals are plain boxes and arrows. It doesn't know the patterns (no "window", "pointer", "pivot") and has no game layer.
- algorithm-visualizer.org: looks nice, but you have to hand-write tracer calls.
- VisuAlgo: only canned algorithms, and it can't run your code.
- **Ours:** live as you type (no Run button), runs your own code with no tracer calls, recognizes DS patterns, uses rich animations.

## Stack
- Vite + React + TypeScript; animation with Framer Motion + SVG.
- CodeMirror 6 (lighter and faster than Monaco), minimal chrome, Zed-like theme and keybindings.
- Execution: a Web Worker. `@babel/standalone` rewrites user code to snapshot variables after every statement. There's a step cap of about 5k steps to catch infinite loops, plus a timeout.
- Storage: localStorage first (your code per problem, settings). A backend comes later, if ever.
- Deploy: a static build, so Vercel, Cloudflare Pages, or the OVH VPS.

## Languages
JS only for now. Keep the trace format language-neutral (plain JSON snapshots) so renderers never care what language produced it. A later language only needs its own tracer: Python via Pyodide + `sys.settrace` (moderate). Java/C++ would need a backend or WASM compilers plus debugger-based tracing (hard), so skip them.

## Core: the trace engine
1. Instrument: after each statement, emit `{line, scopes:{var: deepClone(value)}, callStack}`.
2. Infer the type of each variable: an array, an integer used as an index into an array (shown as a pointer), a Map/Set/object (shown as a table), `{val,next}` (a linked list), `{val,left,right}` (a tree), an adjacency list (a graph), or a 2D array (a grid/DP table).
3. Renderers per type (the arrows between nodes come from the trace data):
   - Array: cells with pointer arrows (i/j/left/right/mid). A window shown as a highlighted span when there are two pointers.
   - Hash map: rows that glow when a key is read or written.
   - Stack/queue: vertical or horizontal blocks that push or pop with animation.
   - Linked list: nodes with arrows that redirect smoothly (so "reverse" looks like reversing).
   - Tree: auto-layout; the visited path lights up; DFS/BFS order is shown.
   - Graph: force layout; frontier, visited and edges get colors.
   - DP grid: cells fill in with arrows to the cells each value depends on.
   - Recursion: a call-stack panel plus a recursion-tree view.
   - Deque / monotonic stack/queue: blocks at both ends; popped elements visibly "beaten" by the incoming value.
   - Heap / priority queue: shown as both a tree and its backing array, with sift-up/down swaps animated across both. Detect a heap from arrays that `heapPush`/`heapPop` helpers touch (we ship a tiny `MinHeap`/`MaxHeap` helper class, since JS has none).
   - Trie: a tree of characters; end-of-word nodes marked; insert/search path lights up.
   - Union-Find (DSU): a forest of parent pointers plus the `parent[]` array; union and path compression are animated.
   - Doubly linked list / LRU: nodes with arrows both ways, plus a hash map pointing into the list.
   - Intervals: horizontal bars on a number line (merge, insert, meeting rooms, sweep line).
   - Matrix / grid traversal: cells that colour as BFS/DFS/flood fill visits them (islands, rotting oranges).
   - Segment tree / Fenwick tree (BIT): the tree over the array ranges each node covers; query/update paths light up.
   - Bits: a row of 0/1 cells for integers used with bitwise ops.
   - Sorting: bar view for arrays being sorted (swaps/compares highlighted), with array cells as the alternate view.
   - Detection fallback: anything not recognized shows as a clean collapsible JSON tree, never a crash. A per-variable "view as…" menu lets the user override the inferred type.
4. Player: play/pause, step forward and back, speed, a timeline scrubber, and the current line highlighted in the editor.

## Trace engine spec (decided before M1)
- **Instrument (Babel plugin, in the worker):** turn every loop/if body into a block. After each statement, insert `__t(line, () => ({...vars}))`, where `vars` are the bindings visible at that point (from Babel scope, excluding `__*` and functions). Also add a `__t` at loop-test time so each iteration shows up even when the body is empty. For `return`, record the value before returning. Wrap function bodies in `__enter(name, args)` / `try{}finally{__exit()}` to keep a call stack.
- **Snapshot serialisation:** a WeakMap gives every object a stable id (`o1`, `o2`…) for the whole run, so renderers can animate by identity. The format is plain JSON: primitives as-is; `{k:'arr',id,v:[…]}`, `{k:'obj',id,v:{…}}`, `{k:'map',id,v:[[k,v]…]}`, `{k:'set',id,v:[…]}`, and a repeat or cyclic object becomes `{k:'ref',id}`. Depth cap 6, size cap 200 items, then `{k:'trunc'}`.
- **Step:** `{line, vars, stack:[{fn,line}], ret?}`. Stop at 5000 steps with a "step limit" error; the main thread terminates the worker after 1000 ms. Hand-rolled runtime errors are kept as `{error, line}` alongside the steps made so far.
- **Static hints (from the same Babel pass):** `indexOf: {i:'nums', j:'nums'}` from computed member expressions `arr[i]`, `arr[i±k]` and `s[i]` / `s.charAt(i)`. Pointer inference uses these first, then a name heuristic (`i,j,k,l,r,left,right,lo,hi,mid,start,end,slow,fast`) where the integer is in range of one array/string in scope.
- **Map glow:** diff consecutive snapshots by object id → `changed: Set<path>`. Reads are skipped in M1.
- **Harness:** the user code defines a function. The test-case bar holds args as JS literals (`numbers = [2,7,11,15], target = 9`); the worker calls the first top-level function with those args in order.

## Live mode (the core feel)
- Every edit re-runs in the worker, debounced ~120 ms; the previous run is killed if it is still going. Target under 50 ms from typing to a fresh picture for normal inputs.
- Cursor-linked view: put the cursor on a line and the visual shows the state when that line ran. A small iteration scrubber appears for lines inside loops (iteration 3 of 8).
- Inline values: faint end-of-line hints like `left = 3  best = 3` (as Quokka does).
- Broken code mid-typing: keep the last good picture, dim it, show the error under that line. Never flash or blank the view.
- Inputs: an editable test-case bar above the visual (`s = "abcabcbb"`); a run of the whole case list shows pass/fail.
- Play/step controls stay available for watching a full run.

## Design (professional look from M1 on)
- A small in-house design system in `src/design/`: tokens (colour, spacing, radius, type scale, motion durations/easings) as CSS variables plus a few primitives (Button, IconButton, Panel, Tabs, Slider, Kbd, Tooltip). Every renderer uses tokens only, with no ad-hoc colours.
- Dark theme first (Zed-like), with a light theme from the same tokens. Fonts: Inter for UI, JetBrains Mono for code and values.
- Semantic colours shared by all renderers: pointer, active/compare, visited, frontier, window, success, error. A pointer's colour stays the same across views.
- Motion: one spring preset for movement and a short fade for value changes. Respect `prefers-reduced-motion`.
- Icons: lucide-react. Radix primitives where accessibility matters (tooltips, menus, slider).
- Layout: resizable split (editor | visual), with test-case bar and player along the bottom of the visual pane.

## Problem format
`problems/<slug>.json`: title, description, function signature, test cases, pattern tags, Seed it with the problems from ~/projects/dsa/PLAN.md. A free scratch mode needs no problem at all.

## Milestones (rough effort)
- **M1 (1–2 sessions):** design tokens + primitives, editor + worker + trace engine + live re-run on typing + array/pointer/map renderers + JSON fallback + step player. Two Sum II, Valid Palindrome and Longest Substring visualize correctly.
- **M2 (1 session):** stack/queue/deque/monotonic, linked list (single + doubly), test cases, problem list.
- **M3 (1–2 sessions):** tree, graph, grid/DP, matrix traversal, recursion view.
- **M4 (1–2 sessions):** heap (+ helper class), trie, union-find, intervals, segment/Fenwick tree, bits, sorting bars, "view as…" override.
- **M5 (1 session):** live-mode polish (cursor-linked view, inline values, error handling, speed tuning) and a Big-O check.
- **M6 (polish + deploy):** design pass, sounds, mobile layout. Pick a name and make a logo (SVG mark + favicon + OG image), then deploy on spawnroost.

## Accounts & sync (decided 2026-12-02, built as M1.5 before M2)
Follows the spawnroost pattern (`~/projects/spawnroost-handoff.md`, reference app `~/projects/perch`): our own API, its own Postgres, Docker Compose behind the shared Caddy edge on the OVH VPS.
- **Layout:** the frontend stays at the repo root; a new `server/` package holds Hono + `@hono/node-server`, better-auth, Drizzle + `pg`, on port 8787. Vite dev proxies `/api` → `localhost:8787`. Local Postgres via `docker-compose.dev.yml` on host port **5440** (5432 is taken).
- **Auth:** better-auth, email + password only (min 8 characters, no email verification since there is no mail service), in every environment. No OAuth providers. Signed out (guest), code and args live in sessionStorage (kept across a refresh, lost when the tab closes) with no history, progress, attempts, activity pings or server calls beyond the session check.
- **Tables** (besides better-auth's):
  - `solutions(user_id, slug, code, args, updated_at)`, PK (user_id, slug).
  - `attempts(id, user_id, slug, code, args, passed bool null, created_at)`: a snapshot is taken when the code has changed since the last snapshot and the editor has been idle for 30 s, and always on a solve. Keep the newest 50 per (user, slug).
  - `solves(user_id, slug, first_solved_at, last_solved_at, times)`.
  - `activity(user_id, day date, edits int, solves int)`, PK (user_id, day). Stats and streaks are computed from this, in the user's timezone (sent as a header).
- **API** (all under `/api`, session cookie, zod-validated, code ≤ 64 KB):
  - `GET /me/progress`: all of the user's solutions, solves, and stats.
  - `PUT /solutions/:slug`.
  - `GET|POST /attempts/:slug`.
  - `POST /solves/:slug`.
  - `POST /activity/ping`.
  - `GET /stats`: solved total and per pattern tag, current/longest streak, last 365 days.
  - A simple in-memory rate limit per user.
- **Client sync:** signed in, `store` is local-first (localStorage cache, written instantly) plus a debounced 1.5 s PUT. On sign-in, this tab's guest code is merged into the account (per slug, newer `updated_at` wins) and the sessionStorage copies are cleared. On sign-out, all account-cached `dsav.*` code/args/queue keys are removed from localStorage and the editor resets to starter code. Offline: queue in localStorage and flush on reconnect.
- **UI:** a header avatar menu (sign in / out) and a "Progress" page (solved count by pattern, streak, a GitHub-style activity calendar). A History drawer per problem lists attempts with time and pass/fail; selecting one previews it read-only, and "Restore" loads it into the editor. A ✓ in the problem picker marks solved problems.
- **Solved:** set when all test cases pass. Test cases arrive in M2, so M1.5 ships the API plus a client `markSolved(slug)` hook, and M2 calls it.
- **Deploy (later step):** `deploy/` with Dockerfile, compose (api + postgres + static web), Caddy site file, and backup to R2 like Perch. Not part of M1.5.
  - Deploy notes from the pre-deploy fixes: the image runs `npm ci --omit=dev`, `npm run build` (esbuild → `dist/index.js` and `dist/migrate.js`), `node dist/migrate.js` and then `node dist/index.js`. COPY `src/problems` → `/app/problems` (PROBLEMS_DIR). Set HOST=0.0.0.0 and TRUST_PROXY=1, and do not publish the API port. Required env: DATABASE_URL, BETTER_AUTH_SECRET (≥32), BETTER_AUTH_URL and WEB_ORIGIN (both https://starling.spawnroost.com). Caddy: CSP, a request body limit, gzip/zstd, immutable `/assets`.

## Delegation
Opus: plan, trace-engine design, final review. Sonnet: build each milestone from this file. Haiku: seeding problem JSON files.

## File manager (decided 2026-12-02, built before M2)
Goal: users create/organize their own programs in folders; built-in problems become a read-only "Examples" folder.

**Data model**
- A user file is a slug `f-<10 random [a-z0-9]>`; a folder id is `d-<10 random>`. File code/args reuse the existing per-slug storage, sync queue, solutions/attempts tables (no new code path).
- The tree is one JSON doc per user: `{ nodes: Node[], updatedAt }`, `Node = { id, kind: 'file'|'folder', name, parent: string|null, createdAt }`. Last-writer-wins on `updatedAt` (same rule as solutions).
- Guests: tree in sessionStorage (like guest code). On sign-in (`adoptGuest`) guest nodes are unioned into the account tree (by id), then synced.
- Old `scratch` slug: on load, if local has `scratch` code, create file "Scratch" with a new f- slug, copy code/args, clear `scratch`. Server keeps accepting `scratch` for old clients.

**Server** (`server/src`)
- New table `file_trees (user_id pk -> users cascade, tree jsonb not null, updated_at)`; generate a drizzle migration (`npm run db:generate --prefix server`).
- `GET /api/me/progress` also returns `tree: { nodes, updatedAt } | null`.
- `PUT /api/tree` body `{ nodes, updatedAt }` zod-validated (≤ 2000 nodes, name 1–120 chars, ids match `^[fd]-[a-z0-9]{10}$`, parent null or a folder id in the set, no cycles); upsert only when newer-or-equal (setWhere like solutions).
- `slugOf`: accept known problems, `scratch`, and `^f-[a-z0-9]{10}$`. `POST /api/solves/:slug` stays problem-only (404 for f- slugs).
- `DELETE /api/files/:slug` (f- only): deletes that user's solutions + attempts rows for the slug.
- Tests in `server/test/api.test.ts` for the above.

**Client**
- `src/app/files.ts`: tree store (useSyncExternalStore), ops: create file/folder (in a folder), rename, move (reject moving a folder into itself/descendant), delete (recursive; clears local code/args and enqueues `{t:'delfile', slug}` per file), duplicate example -> new file with the example's current code/args. Pure tree helpers unit-tested (`files.test.ts`).
- `local.ts`: `tree()/setTree()` in codeArea; include `dsav.tree` in ACCOUNT_KEY clearing. `Op` gains `{t:'tree', tree, at}` (newest replaces older in queue) and `{t:'delfile', slug}`.
- `sync.ts`: merge() pulls/pushes tree by updatedAt; adoptGuest/endSession carry the tree like code. `entryOf` + `findProblem` must resolve f- slugs: `resolveProblem(slug)` -> Problem `{ slug, title: node.name, description: '', args: '', code: NEW_FILE_TEMPLATE }`; unknown slug -> first example.
- UI: collapsible left **Sidebar** (resizable, ~220px, collapsed state in localStorage) replacing the header Problem `<Select>`.
  - "Examples" section: built-in problems, difficulty badge + solved mark, read-only (no rename/delete/move).
  - "My files" section: header buttons New file / New folder; tree with chevrons; click opens; inline rename input (Enter saves, Esc cancels; also F2 and double-click); row hover actions + right-click menu: Rename, New file here, New folder here, Delete; drag-and-drop to move files/folders (drop on folder or on section root). Delete confirms with the in-app `Modal` from `../design`, never window.confirm.
  - New file gets an inline rename right away; default name "untitled", unique within folder.
  - Workspace for an example: add a "Copy to My files" IconButton. For user files: no difficulty badge, no description line, Reset resets to the new-file template.
  - Selected item highlighted; `store.saveProblem` stores the open slug (works for f- slugs).
- Use existing design tokens/primitives (`src/design`), lucide icons, match current look. Accessible: tree uses role=tree/treeitem, arrow-key navigation.

## M2 spec (2026-12-02)
Built in two parts. Each part: unit tests for new pure logic, `npx tsc --noEmit -p .`, `npm test`, `npm run build` green. Keep the existing look (tokens in src/design/tokens.css, framer-motion SPRING/FADE as in src/viz/Renderers.tsx). Respect reduced motion.

### Part A: stack / queue / deque / monotonic + linked lists
**Static hints (src/engine/instrument.ts -> Hints):** `hints.ops[name]`: the array methods the code calls on each variable (`push`, `pop`, `shift`, `unshift`), and `hints.popInWhile[name]` when `x.pop()`/`x.shift()` sits inside a `while` loop body or test. `hints.nodeParams`: params the code reads `.next`/`.prev` on (`head.next`, `cur = head; cur.next` counts via simple alias of a param).

**Classification (src/viz/infer.ts, new helper file if large):** an array variable becomes
- `stack`: ops ⊆ {push, pop} with pop present, or name matches /^(stack|stk|st)$/i;
- `queue`: push + shift, or name /^(queue|q)$/i;
- `deque`: uses both ends on the same side set (shift+pop, or unshift+pop/shift), or name /^(deque|dq)$/i;
- `monotonic` flag (stack or deque) when popInWhile and, at every step where length ≥ 2, the contents are sorted (strictly or not) in one direction; compare the elements themselves, or, if every element is an integer index valid for an array the code indexes by them (e.g. `nums[stack[stack.length-1]]`, `temps[st.at(-1)]`), compare the indexed values and show them under each slot. Label "monotonic ↑" / "monotonic ↓".
Otherwise arrays stay sequences as today. Pointers never attach to stack/queue cards.

**Renderers (src/viz/Renderers.tsx + viz.css):**
- Stack card: vertical, top at top, `top` tag on the top slot, empty state "empty". Pushed slot slides in from above; popped item fades/lifts out (AnimatePresence keyed by position+value). Long stacks scroll; show count.
- Queue card: horizontal, `front` tag at left, `back` at right; enqueue slides in at back, dequeue slides out at front.
- Deque card: horizontal with `front`/`back`, either end animates.
- Monotonic: badge in card head; if values are indices, show `nums[i]` value small under each slot.
- Step explanation (src/viz/explain.ts) gets push/pop/shift/unshift phrasing ("push 3 onto stack", "pop 5 (stack top)") when a step's diff shows it; add tests in explain.test.ts.

**Linked lists:**
- Serializer (src/engine/serialize.ts): following a `next`/`prev` field does not increase depth (still capped by MAX_ITEMS nodes per chain and by `seen` -> `ref` for cycles), so 50-node lists serialize fully.
- Worker globals: `ListNode(val = 0, next = null)` (LeetCode-compatible, usable with `new`), and `DoublyListNode(val, prev, next)`. If the user's code defines its own ListNode, theirs wins.
- Args: for a param in `hints.nodeParams`, an array literal argument is converted to a linked list before the call (`head = [1,2,3]`); `null`/`[]` -> null. Optional cycle syntax: `head = [3,2,0,-4], pos = 1` links the tail to index `pos` when the function has no `pos` param (LeetCode 141 style); document in the problem description.
- Return value that is a list node displays as `[1,2,3]` (and `[...]↺` for cycles) in result/test comparison (helper `listToArray` in src/viz/values.ts with cycle guard).
- View: collect every object at the step that has a `next` (or `prev`) field (any class name, also plain objects) by id; build chains (follow next; a chain starts at a node no other collected node points to; leftovers are cycles). Render a "linked list" card per connected component: boxes `val` with arrows, `null` terminator, a curved back-arrow for a cycle, double arrows when `prev` links agree, a dashed arrow when `prev` disagrees. Variables whose value is a node (head, cur, prev, next, slow, fast, dummy, tail…) are drawn as coloured pointer tags under their node (reuse pointer colours/lanes); `null`-valued node vars show as a tag on the null terminator. Reversal in progress shows as two chains (e.g. `prev` chain and `cur` chain) in separate rows of one card. Nodes keep stable positions across steps where possible (layout by id order of first appearance in the trace) so motion reads as relinking, not reshuffling.
- These objects must not also appear as generic tree/table views.

### Part B: test cases + problem list
- Problem JSON gains `tests: { args: string, expected: string, anyOrder?: boolean }[]` (expected is a JS literal, parsed like args values). Add 3–5 tests to each existing example.
- Workspace: a "Run tests" button (examples only for now) runs every test through the engine without changing the shown trace (a separate run per test, reusing the worker; timeouts/errors reported per test). Results panel: per test ✓/✗, input, expected, got; clicking a test loads its args into the Input box. All pass -> `markSolved(slug)` (sync.ts) and enqueue an attempt with passed=true; any fail -> attempt passed=false (signed-in only, as today).
- Deep-equal comparison helper (pure, tested): numbers, strings, arrays, nested arrays, objects, linked lists via listToArray, `anyOrder` sorts top-level arrays (and inner arrays' order kept).
- New examples (JSON files with slug/title/difficulty/tags/description/args/code/tests; starter code is a working solution so it visualizes out of the box): Valid Parentheses (stack), Daily Temperatures (monotonic stack of indices), Sliding Window Maximum (monotonic deque), Number of Recent Calls-style queue or "Moving Average from Data Stream" as a function, Reverse Linked List, Linked List Cycle (fast/slow, pos syntax), Merge Two Sorted Lists (two list params), Middle of the Linked List.
- Sidebar Examples: group by first tag (collapsible), show difficulty + solved mark; server `problems.ts` reads the same JSON so tags/stats keep working (check it ignores `tests`).

## M3 spec (2026-12-02)
Built in two parts, same rules as M2: unit tests for new pure logic; `npx tsc --noEmit -p .`, `npm test`, `npm run build` green; tokens from src/design/tokens.css, SPRING/FADE motion, reduced motion respected. Each new view must also stop the same variable showing as a JSON tree/table.

### Part A: binary trees + recursion view
**Engine**
- Serializer: `left`/`right`/`children` join LINK_KEYS-style handling: following them does not add depth (capped by MAX_ITEMS nodes and `seen` -> `ref`), so a 7-level, 100-node tree serializes fully.
- Frame gains `id: number` (a per-run counter bumped in `__enter`), so two sibling calls at the same depth (fib(n-1) then fib(n-2)) are distinguishable. Keep old traces/tests working.
- Worker global `TreeNode(val = 0, left = null, right = null)` (LeetCode-compatible, `new`-able; user's own wins), like ListNode.
- Hints: `hints.treeParams`: params the code reads `.left`/`.right` on (same alias rule as nodeParams). An array literal arg for such a param is LeetCode level-order (`root = [3,9,20,null,null,15,7]`) -> TreeNode tree; `[]`/`null` -> null. Return value that is a tree node shows as level-order array (trailing nulls trimmed) in results/test compare (`treeToArray` in values.ts, cycle guard).

**Tree view (src/viz/trees.ts + renderer)**
- Collect every object at the step with `left`/`right` (or `children` array) by id; roots = nodes no other collected node points to. One "tree" card per root (skip nodes that are also linked-list nodes).
- Layout: tidy layered layout (in-order x for binary, leaf-count x for n-ary); positions keyed by node id so edits animate as moves. SVG edges, nodes as circles with `val`.
- Variables holding a node (root, node, cur, p, q, parent…) -> coloured pointer tags on that node (pointer colours). Recursion: every frame on the stack that has a node-valued param marks it; the current frame's node is "active", ancestors on the stack are the "path" (highlight edges root->active). 
- Visited: a node is "visited" once any frame has entered with it as an argument earlier in the trace (or a queue/stack var held it and it was removed); show visit order numbers small beside nodes (DFS/BFS order). Queue/stack of nodes (BFS `queue = [root]`) renders its slots as node values, and those nodes get the "frontier" colour.
- Changed links (a `left`/`right` id changed vs prev step, e.g. invert tree) animate.

**Recursion view**
- When the trace has any recursive call (same fn on the stack twice), show a "Calls" panel: (1) call stack, top first, each row `fn(args)` from Frame.args, current highlighted; (2) recursion tree built from frame ids across the whole trace: node per call labelled `fn(args)`, returned value under it once returned (from the step with `ret` in that frame), the current call highlighted, calls not yet made hidden (so it grows as you scrub), finished calls dimmed. Memo hits (a call that returns without making calls and has a matching earlier call with the same args) get a "memo" badge. Cap 300 nodes; beyond that show "…N more".
- Panel is collapsible, sits under the main cards; layout via the same tidy-tree helper as tree view.

**Examples (JSON with tests, working starter code):** Maximum Depth of Binary Tree (recursive DFS), Invert Binary Tree, Binary Tree Level Order Traversal (BFS queue), Validate BST (recursion with bounds), Fibonacci with memo (recursion tree + memo badges), Subsets (backtracking).

### Part B: grids / DP / matrix traversal + graphs
**Grid / DP (src/viz/grids.ts + renderer)**
- An array of arrays whose rows are all flat (numbers/strings/booleans/null), ≥1 row, -> "grid" card: cells in a table with row/col index headers. 1D arrays named /^(dp|memo|cache|f)$/i or with a dependency hint below get the DP styling too (cells empty until first written: `undefined`/`null`/initial fill value shown faint).
- Pointers: hints `indexOf2D[name] = { grid, axis: 'row'|'col' }` from `g[r][c]` member chains (also `g[r+dr][c+dc]` -> derived). Row/col pointer pairs draw as a highlighted cell plus row/col tags on the headers; `[r, c]` arrays popped from a queue/stack also mark a cell (current).
- Changed cells flash (diff by id + index path). Dependency arrows: instrument records, for each assignment `X[i][j] = expr` (or `X[i] = expr`), the offsets of reads of the same array in `expr` (`dp[i-1][j]`, `dp[i][j-1]`, `dp[i-1][j-1]`) -> `hints.deps[name] = [[-1,0],[0,-1],…]`. On a step that wrote cell (i,j), draw arrows from those cells to it.
- Matrix traversal: a `visited` Set of `"r,c"` strings, a boolean grid of the same shape, or writes that change grid cells in place (e.g. '1' -> '0' / 2 for rotting oranges) colour cells as visited; cells inside a queue/stack var of `[r,c]` pairs get the frontier colour. Count of visited shown in the card head.
- Strings of length ≥2 in rows of a grid (`["abc","def"]`) are not split; only arrays of arrays.

**Graph (src/viz/graphs.ts + renderer)**
- Detect: (a) `graph`/`adj`/`g` or any array of arrays of ints where every int is a valid index (adjacency list); (b) Map/object whose values are arrays of keys of the same map (adj map); (c) `edges` = array of [u,v] (or [u,v,w]) pairs plus an int `n` param -> build adjacency for display. Names /^(adj|graph|g|edges|neighbors)$/ win ties with grid.
- Layout: deterministic force layout (seeded, ~200 iterations, computed once per trace from the union of edges across steps) so nodes never jump between steps. Directed if the adjacency is not symmetric (arrows), weights shown on edges.
- State colours: current node (a var named node/u/v/cur/curr holding a node key, or the current frame's param), frontier (in a queue/stack/heap var), visited (in a visited Set/array/boolean array/indegree-0 processed), edges being explored (the `u -> v` pair when both vars are set) highlighted. Distances/indegree arrays indexed by node show as small labels under nodes.
- Cap: 60 nodes drawn, otherwise fall back to the adjacency table.

**Examples:** Number of Islands (DFS flood fill), Rotting Oranges (multi-source BFS), Unique Paths (2D DP with deps), Longest Common Subsequence (2D DP), Climbing Stairs (1D dp), Course Schedule (topological sort, edges + n), Clone Graph is skipped; use Number of Connected Components (edges + n, BFS) instead.

## M4 spec (2026-12-02)
Built in two parts, same rules as M2/M3: unit tests for new pure logic; `npx tsc --noEmit -p .`, `npm test`, `npm run build` green; tokens from src/design/tokens.css, SPRING/FADE motion, reduced motion respected. Each new view stops the same variable also showing as a sequence/table/JSON tree. New detection lives in its own src/viz/<thing>.ts with tests; infer.ts only dispatches.

### Part A: heap, trie, union-find, intervals
**Engine**
- Serializer: objects made by a class (constructor ≠ Object) carry `c: '<ClassName>'` in `{k:'obj'}`; renderers may use it, nothing depends on it being present. Keep old traces/tests working.
- Worker globals `MinHeap` / `MaxHeap` (user's own wins, like ListNode): `new MinHeap(cmp?)` / `new MaxHeap(cmp?)`, backing array field `heap`, methods `push(x)`, `pop()`, `peek()`, `size()`, `isEmpty()`; items may be numbers or arrays (compared by `[0]`, then `[1]`) unless `cmp` is given. Each sift swap goes through a traced internal `__heapSwap(i,j)` record so the view can animate swaps: store the last swaps of a step as `step.heapOps = [{id, i, j}]` (collected in the worker between `__t` calls; capped 64).
- Hints: `hints.heapVars`: vars assigned `new MinHeap/MaxHeap/PriorityQueue(...)` or a user class whose name matches /heap|priority/i.

**Heap view (src/viz/heaps.ts + renderer)**
- Detect: a `c` of MinHeap/MaxHeap, a hinted heap var (use its first array field: `heap`/`data`/`arr`/`items`/`h`), or an array var named /^(heap|pq|minHeap|maxHeap|h)$/i that satisfies the heap property (min or max) at every step where it is non-empty.
- Card "heap (min|max) · size n": complete binary tree on top (reuse the tidy layout from trees.ts) and the backing array below, cells index-aligned; hovering/active index highlights the same item in both. Swaps from `heapOps` animate as nodes trading places in both views (keyed by item identity: position before the step). Peek (index 0) gets a `top` tag. Items that are arrays show as `[d, node]` compactly.
- explain.ts: "push 5 into heap", "pop 1 (heap top)", "sift: swap 3 ↔ 7".

**Trie view (src/viz/tries.ts + renderer)**
- Detect: an object/Map tree where every node has a children container (`children` object/Map/array of 26, or keys that are single chars) plus an optional end flag (`isEnd`/`end`/`isWord`/`word`/`$`); also plain nested objects whose keys are all single chars (`{a:{b:{$:true}}}`). Root = a var holding such a node, or `this.root` of a class instance.
- Card: tree of character nodes (root shown as •), end-of-word nodes with a ring and the word (if stored) small beneath. A var walking it (`node`/`cur`/`curr`/`p`) is a pointer tag; the path root→cur lights up; nodes created this step fade in. Cap 200 nodes, then "…N more".

**Union-Find view (src/viz/dsu.ts + renderer)**
- Detect: an int array named /^(parent|par|p|root|fa)$/i (or a class field `parent`) where every value is a valid index, and the code calls a function named /^find$/i (hint `hints.fns` = declared function/method names). Optional `rank`/`size` array of the same length shown as labels.
- Card: forest of parent pointers (child→parent arrows, roots on top, self-loop not drawn, roots ringed), plus the `parent[]` array below. Changed parent entries flash; when an entry changes to a root several levels up (path compression) animate the node moving up; a union draws the new root edge in the "active" colour for that step. Show component count in the head.
- explain.ts: "union 3 ∪ 5 (root 5 → 3)", "find(4) compresses path".

**Intervals view (src/viz/intervals.ts + renderer)**
- Detect: an array of [start, end] numeric pairs with start ≤ end (≥1 item) named /intervals|meetings|merged|res|result|ans|out|events/i, or any such param. A second array of the same shape in scope (merged/result) is drawn as a second lane on the same axis.
- Card: number line with ticks (auto range over all steps for that var, so the axis never jumps), one bar per interval stacked in rows (greedy row packing), labelled `[s,e]`; the interval at a pointer index (`i`) highlighted; a var named `cur`/`last`/`prev` that is a pair highlights the bar matching it; overlapping bars of the current pair tinted "compare". A numeric var named /^(end|time|t|x|sweep)$/i draws a vertical sweep line.

**Examples (JSON with tests, working starter code):** Kth Largest Element (MinHeap of size k), Merge K Sorted Lists (MinHeap of nodes) or Top K Frequent Elements (heap of [count, num]), Implement Trie (as a function running ops), Number of Provinces or Redundant Connection (union-find), Merge Intervals, Meeting Rooms II (sort + heap of end times).

### Part B: segment/Fenwick tree, bits, sorting bars, "view as…"
**Segment / Fenwick (src/viz/rangetrees.ts + renderer)**
- Segment tree: an array named /^(seg|tree|st|segTree)$/i of length 2n/4n (n = another array in scope) and code with a recursive fn with params like (node, l, r) or (i, lo, hi). Draw the tree over ranges: node i covers [l,r] (computed by the standard 1-indexed or 0-indexed recursion layout, whichever fits the observed writes), label `sum`/value and range `[l..r]` small; frames on the stack with a node param light the query/update path; fully covered nodes in the current query get "success", partial "compare".
- Fenwick: an array named /^(bit|fenwick|tree|fw)$/i of length n+1 with code that uses `i & -i` or `i & (-i)` (hint `hints.lowbit`). Draw index boxes with each index's covered range as a bracket under the base array; the current `i` path (i += i&-i or i -= i&-i) highlighted.

**Bits (src/viz/bits.ts)**
- Hint `hints.bitVars`: vars used as operands of `& | ^ ~ << >> >>>`. An integer var in it shows as a row of 0/1 cells (width = max bit length over the trace, min 8, max 32), with the decimal value; bits changed since the previous step flash; a mask var (`mask`, `1 << k`) drawn aligned under the value var it is ANDed with. Negative numbers show two's complement 32-bit.

**Sorting bars**
- An array of numbers that is written in place (swap/assign by index) across steps, ≤ 64 items, and the code has nested loops or a recursive fn (sort shape), or name /^(arr|nums|a)$/ inside a fn named /sort/i -> sequence card gets a "bars" mode (default when detected): bar heights scaled to values (negatives below a baseline), pointer colours on compared indices, a swap animates bars exchanging position (keyed by identity: track value movement between steps); sorted suffix/prefix (positions that will not change again for the rest of the trace) tinted "success". Toggle bars ↔ cells in the card head.

**"View as…" override**
- Every card head gets a small menu (Radix DropdownMenu, install `@radix-ui/react-dropdown-menu`) listing views valid for that variable's value: cells, bars, stack, queue, deque, heap, grid, graph, intervals, bits, table, JSON. Choice stored per (source fn name + var name) in localStorage key `starling.viewAs`, applied in buildView before inference; "auto" resets. Invalid choices for the current value fall back to auto with a faint note.

**Examples:** Range Sum Query - Mutable (segment tree), Range Sum Query with BIT (same problem, Fenwick solution as a second example), Counting Bits or Single Number (bits), Number of 1 Bits, Bubble Sort and Quick Sort (sorting bars; plain functions returning the array, tests compare sorted output).
