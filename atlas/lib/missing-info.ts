// Missing info: the seven fields every screen flags (README "Missing info"), and the
// rule for leaving Draft. Pure, client- and server-safe.
//
// Leaving Draft (product decision, overrides the mockup): Public summary, Client
// organisation, and at least one semester with both course and term. The first two
// are also missing-info chips; the semester rule is not a chip because every
// project the importer creates has one. publishBlockers() in lib/project.ts and the
// 'draft' / 'publish' rows of listOpenApprovals (lib/db.ts) mirror this — keep the
// three in step.
import { semesterRank } from "./semester";
import type { Project, Run } from "./types";

export type MissingKey = "summary" | "client" | "repo" | "screenshots" | "report" | "tech" | "team";

export interface MissingField {
  key: MissingKey;
  label: string;
  /** Element id of the field on the project page; chips link to `#${anchor}`. */
  anchor: string;
  /** True for the two that also block leaving Draft. */
  requiredToLeaveDraft: boolean;
}

export const MISSING_FIELDS: readonly MissingField[] = [
  { key: "summary", label: "Public summary", anchor: "field-summary", requiredToLeaveDraft: true },
  { key: "client", label: "Client organisation", anchor: "field-client", requiredToLeaveDraft: true },
  { key: "repo", label: "Repository", anchor: "field-repo", requiredToLeaveDraft: false },
  { key: "screenshots", label: "Screenshots", anchor: "field-screenshots", requiredToLeaveDraft: false },
  { key: "report", label: "Final report", anchor: "field-report", requiredToLeaveDraft: false },
  { key: "tech", label: "Tech", anchor: "field-tech", requiredToLeaveDraft: false },
  { key: "team", label: "Team", anchor: "field-team", requiredToLeaveDraft: false },
];

export type MissingInput = Pick<Project, "blurb" | "partner" | "runs" | "tech" | "repoUrl" | "images"> &
  Partial<Pick<Project, "contributorCount">>;

const blank = (v?: string | null) => !v || !v.trim();

// Same pick as primaryRun() in lib/project.ts, inlined because project.ts imports
// this module (publishBlockers) and a cycle is not worth one sort.
function latestRun(runs: Run[]): Run | undefined {
  return [...runs].sort((a, b) => semesterRank(b.term) - semesterRank(a.term))[0];
}

function isMissing(key: MissingKey, p: MissingInput): boolean {
  switch (key) {
    case "summary": return blank(p.blurb);
    case "client": return blank(p.partner);
    case "repo": return blank(p.repoUrl);
    case "screenshots": return !(p.images ?? []).some(Boolean);
    // Per semester: the latest one is the one a wrap-up is chasing.
    case "report": return blank(latestRun(p.runs)?.reportUrl);
    case "tech": return !p.tech || p.tech.length === 0;
    // Admin projection only: contributorCount is undefined on public payloads, so a
    // public read never flags it (students are admin-only).
    case "team": return p.contributorCount === 0;
  }
}

/** The fields this project is missing, in display order. Empty = "Complete". */
export function missingFields(p: MissingInput): MissingField[] {
  return MISSING_FIELDS.filter((f) => isMissing(f.key, p));
}

export const LEAVE_DRAFT_SEMESTER = "A semester with course and term";

/** What stops this project leaving Draft, as labels; empty = it may leave. */
export function requiredToLeaveDraft(p: Pick<Project, "blurb" | "partner" | "runs">): string[] {
  const out: string[] = [];
  if (blank(p.blurb)) out.push("Public summary");
  if (blank(p.partner)) out.push("Client organisation");
  if (!p.runs.some((r) => !blank(r.term) && !blank(r.course))) out.push(LEAVE_DRAFT_SEMESTER);
  return out;
}
