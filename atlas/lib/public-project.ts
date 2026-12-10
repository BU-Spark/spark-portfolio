// Pure helpers for the public project page (components/ProjectView). No DB, no
// session: they only reshape fields that are already in the public projection.
import { projectDisciplines, projectTerms, termRank } from "./project";
import type { Project } from "./types";

/** "SPRING 2026 · FALL 2026 · DATA SCIENCE · TRANSIT": semesters oldest first, then
 *  disciplines, then topics. Upper-cased here so copy-paste matches what is shown. */
export function publicMetaLine(p: Pick<Project, "runs" | "topics">): string {
  const terms = projectTerms(p as Project)
    .filter((t) => t.trim())
    .sort((a, b) => termRank(b) - termRank(a));
  const parts = [...terms, ...projectDisciplines(p as Project), ...(p.topics ?? [])];
  return [...new Set(parts.map((s) => s.trim().toUpperCase()).filter(Boolean))].join(" · ");
}

/** "https://www.boston.gov/transportation/" → "boston.gov/transportation". */
export function displayUrl(url: string): string {
  return url.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
}
