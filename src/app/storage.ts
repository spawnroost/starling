import { local } from './local';
import { noteEdit } from './sync';

/**
 * Local-first store. Writes hit browser storage immediately (sessionStorage for guests,
 * localStorage when signed in; see local.ts). When signed in, `noteEdit`
 * schedules the debounced server sync, idle snapshot and activity ping (see sync.ts).
 */
export const store = {
  code: (slug: string) => local.code(slug),
  saveCode: (slug: string, v: string) => {
    local.setCode(slug, v);
    noteEdit(slug);
  },
  args: (slug: string) => local.args(slug),
  saveArgs: (slug: string, v: string) => {
    local.setArgs(slug, v);
    noteEdit(slug);
  },
  problem: () => local.problem(),
  saveProblem: (slug: string) => local.saveProblem(slug),
  recent: () => local.recent(),
  pushRecent: (slug: string) => local.pushRecent(slug),
  sidebar: () => local.sidebar(),
  saveSidebar: (v: { open: boolean; w: number }) => local.saveSidebar(v),
  theme: () => local.theme(),
  saveTheme: (t: string) => local.saveTheme(t),
};

export { markSolved } from './sync';
