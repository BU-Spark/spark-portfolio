// "My project isn't listed" (/wrap-up/unlisted): is the project the PM typed one we
// already have? Pure, so it is testable.
//
// Only a strong match is offered as "Is this it?": the same project brief link, or
// the exact name / a curated alias. Fuzzy name matches are never shown: the PM
// would see another project's title just for typing something close to it. The
// start itself (/api/closeout/start) still decides whether the wrap-up binds.
import { findMatch, buildIndex } from "./import-match";
import { googleDocId } from "./closeout";
import { termsEqual } from "./semester";
import type { Project } from "./types";

export interface UnlistedMatch {
  project: Project;
  why: "brief" | "name";
  /** The program lead on file for this semester, when there is one. */
  lead: string | null;
}

/** Two links to the same brief: the same Google Doc id, else the same URL. */
export function sameBrief(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim();
  const y = (b ?? "").trim();
  if (!x || !y) return false;
  const dx = googleDocId(x);
  const dy = googleDocId(y);
  if (dx || dy) return dx === dy;
  const norm = (u: string) => u.replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
  return norm(x) === norm(y);
}

/**
 * `projects` must already be scoped to the wrap-up's team (the caller filters by
 * owner_org, as /api/closeout/start does). Restricted projects are never offered.
 */
export function findUnlisted(
  projects: Project[],
  aliases: Record<string, string>,
  name: string,
  pdUrl: string,
  term: string
): UnlistedMatch | null {
  const pool = projects.filter((p) => p.visibility !== "restricted");
  const leadFor = (p: Project) => p.runs.find((r) => termsEqual(r.term, term))?.sparkProgramLead?.trim() || null;
  if (pdUrl) {
    const p = pool.find((q) => sameBrief(q.pdUrl, pdUrl) || q.runs.some((r) => sameBrief(r.pdUrl, pdUrl)));
    if (p) return { project: p, why: "brief", lead: leadFor(p) };
  }
  if (name.trim()) {
    const m = findMatch(buildIndex(pool), name, aliases);
    if (m && !m.fuzzy) return { project: m.project, why: "name", lead: leadFor(m.project) };
  }
  return null;
}
