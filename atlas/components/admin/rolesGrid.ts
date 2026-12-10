// Roles-over-time grid for the person page: one row per role, one column per
// semester from the person's first to their latest, each cell the number of
// projects they held that role on that semester. Summer columns appear only when
// the person did something that summer.
import { semesterRank } from "@/lib/semester";

export type RoleDetail = Record<string, { byTerm: Record<string, string[]> }>;

export interface RolesGrid {
  terms: string[];
  rows: { role: string; cells: number[] }[];
}

const SEASONS = ["Spring", "Summer", "Fall"] as const;

export function rolesGrid(detail: RoleDetail): RolesGrid {
  const used = new Map<number, string>(); // rank → the term string as stored
  for (const { byTerm } of Object.values(detail)) {
    for (const [t, items] of Object.entries(byTerm)) if (items.length && semesterRank(t)) used.set(semesterRank(t), t);
  }
  if (!used.size) return { terms: [], rows: [] };
  const ranks = [...used.keys()];
  const lo = Math.min(...ranks), hi = Math.max(...ranks);
  const terms: string[] = [];
  for (let y = Math.floor(lo / 10); y <= Math.floor(hi / 10); y++) {
    for (const s of SEASONS) {
      const t = `${s} ${y}`;
      const r = semesterRank(t);
      if (r < lo || r > hi || (s === "Summer" && !used.has(r))) continue;
      terms.push(used.get(r) ?? t);
    }
  }
  const rows = Object.entries(detail)
    .map(([role, { byTerm }]) => {
      const byRank = new Map(Object.entries(byTerm).map(([t, items]) => [semesterRank(t), items.length]));
      return { role, cells: terms.map((t) => byRank.get(semesterRank(t)) ?? 0) };
    })
    .filter((r) => r.cells.some(Boolean))
    // Earliest-started role first, the way the person's history reads.
    .sort((a, b) => a.cells.findIndex(Boolean) - b.cells.findIndex(Boolean) || a.role.localeCompare(b.role));
  return { terms, rows };
}

/** "PM in Spring 2026 and Fall 2026; Contributor in Fall 2025" — the grid in words. */
export function rolesSentence({ terms, rows }: RolesGrid): string {
  const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  return rows.map((r) => `${r.role} in ${list(terms.filter((_, i) => r.cells[i]))}`).join("; ");
}

/** "Program Lead" → "Program lead"; acronyms (PM, EIR) stay. */
export const roleLabel = (r: string) =>
  r.split(" ").map((w, i) => (i && w !== w.toUpperCase() ? w.toLowerCase() : w)).join(" ");
