import type { Run } from "@/lib/types";

const isEmpty = (v: unknown) =>
  v == null || v === false || (typeof v === "string" ? !v.trim() : Array.isArray(v) && v.length === 0);

// Indexes of runs missing a term or course that still hold something else (a PD
// link, a PM, students…). Save keeps only term+course runs, so these would be
// dropped silently. A fully empty run (the "+ Add" placeholder) is not listed.
// `discipline` is ignored: it is derived from the course, never typed.
export function incompleteRuns(runs: Run[]): number[] {
  return runs.flatMap((r, i) => {
    if (r.term.trim() && r.course.trim()) return [];
    const { discipline: _derived, ...rest } = r;
    return Object.values(rest).every(isEmpty) ? [] : [i];
  });
}
