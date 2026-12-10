// Pure logic for the Projects list (/admin/projects): the filter model, its URL /
// sessionStorage round trip (including the old ?tab= / ?gap= deep links), the
// filter itself, and the "Set visibility…" plan that names which projects cannot
// move and why. No React, no fetch, so it is unit-tested in list-logic.test.ts.
import { VISIBILITIES, type Visibility } from "@/lib/data";
import { VISIBILITY_LABEL } from "@/lib/labels";
import { MISSING_FIELDS, LEAVE_DRAFT_SEMESTER, requiredToLeaveDraft, type MissingField, type MissingKey } from "@/lib/missing-info";
import { projectProgramLabels } from "@/lib/project";
import { semesterRank } from "@/lib/semester";
import type { Project } from "@/lib/types";

export type View = "all" | "mine" | "missing";
export type Whose = "team" | "mine" | "all";

export interface Filters {
  q: string;
  view: View;
  term: string;
  vis: "" | Visibility;
  miss: "" | MissingKey;
  whose: Whose;
  // More filters
  disc: string;
  prog: string;
  ctype: string;
  topic: string;
  org: string;
  lead: string;
  pm: string;
  tpm: string;
  fields: MissingKey[];
  mode: "any" | "all";
}

// "Everyone's" by default, not "My team": another team's rows stay visible on this
// list on purpose, so a mis-filed project is noticed by the people who'd recognise it
// (atlas/CLAUDE.md, approvals section).
export const DEFAULT_FILTERS: Filters = {
  q: "", view: "all", term: "", vis: "", miss: "", whose: "all",
  disc: "", prog: "", ctype: "", topic: "", org: "", lead: "", pm: "", tpm: "",
  fields: [], mode: "any",
};

const VIEWS: readonly View[] = ["all", "mine", "missing"];
const WHOSE: readonly Whose[] = ["team", "mine", "all"];
const MISSING_KEYS = MISSING_FIELDS.map((f) => f.key);
const STRING_KEYS = ["q", "term", "disc", "prog", "ctype", "topic", "org", "lead", "pm", "tpm"] as const;

/** Old saved ?gap= labels (GAP_FIELDS in lib/project.ts) → the seven new fields.
 *  "Course" and "Topics" have no equivalent and open the Missing info view instead. */
const LEGACY_GAP: Record<string, MissingKey | "view"> = {
  description: "summary",
  "github repo": "repo",
  images: "screenshots",
  "tech stack": "tech",
  contributors: "team",
  course: "view",
  topics: "view",
};

const isMissingKey = (v: unknown): v is MissingKey => MISSING_KEYS.includes(v as MissingKey);

/** Validate anything (stored JSON, parsed params) into Filters. Unknown values fall
 *  back to the default: a stale value would hide every row and render nothing to
 *  clear it with. */
export function coerceFilters(raw: Record<string, unknown> | null | undefined): Filters {
  const f: Filters = { ...DEFAULT_FILTERS, fields: [] };
  if (!raw) return f;
  for (const k of STRING_KEYS) if (typeof raw[k] === "string") f[k] = (raw[k] as string).slice(0, 200);
  if (VIEWS.includes(raw.view as View)) f.view = raw.view as View;
  if (WHOSE.includes(raw.whose as Whose)) f.whose = raw.whose as Whose;
  if ((VISIBILITIES as readonly string[]).includes(raw.vis as string)) f.vis = raw.vis as Visibility;
  if (isMissingKey(raw.miss)) f.miss = raw.miss;
  if (raw.mode === "all" || raw.mode === "any") f.mode = raw.mode;
  const fields = Array.isArray(raw.fields) ? raw.fields : typeof raw.fields === "string" ? raw.fields.split(",") : [];
  f.fields = MISSING_KEYS.filter((k) => fields.includes(k));
  return f;
}

/** Filters from the URL, or null when the URL carries none (then sessionStorage wins).
 *  Understands the old deep links: ?tab=needsInfo|drafts|published and ?gap=<label>. */
export function filtersFromParams(params: URLSearchParams): Filters | null {
  const raw: Record<string, unknown> = {};
  let any = false;
  for (const [k, v] of params) {
    if (k === "tab") {
      any = true;
      if (v === "needsInfo") raw.view = "missing";
      else if (v === "drafts") raw.vis = "hidden";
      else if (v === "mine") raw.view = "mine";
    } else if (k === "gap") {
      any = true;
      const legacy = LEGACY_GAP[v.trim().toLowerCase()];
      if (isMissingKey(v)) raw.miss = v;
      else if (legacy === "view") raw.view = "missing";
      else if (legacy) raw.miss = legacy;
    } else if (k in DEFAULT_FILTERS) {
      any = true;
      raw[k] = v;
    }
  }
  return any ? coerceFilters(raw) : null;
}

/** Only the non-default filters, as a query string ("" when everything is default). */
export function filtersToParams(f: Filters): string {
  const p = new URLSearchParams();
  for (const k of Object.keys(DEFAULT_FILTERS) as (keyof Filters)[]) {
    const v = f[k];
    if (k === "fields") {
      if (f.fields.length) p.set("fields", f.fields.join(","));
    } else if (k === "mode") {
      if (f.fields.length > 1 && f.mode !== DEFAULT_FILTERS.mode) p.set("mode", f.mode);
    } else if (v !== DEFAULT_FILTERS[k]) p.set(k, String(v));
  }
  return p.toString();
}

/** Active filters under "More filters", for its "· N" count. */
export function moreFilterCount(f: Filters): number {
  return (["disc", "prog", "ctype", "topic", "org", "lead", "pm", "tpm"] as const).filter((k) => f[k]).length +
    (f.fields.length ? 1 : 0);
}

export function hasFilters(f: Filters): boolean {
  return filtersToParams({ ...f, view: "all" }) !== "";
}

const missLabel = (k: MissingKey) => MISSING_FIELDS.find((f) => f.key === k)?.label ?? k;
const ORG_LABEL: Record<string, string> = { spark: "Spark!", cds: "CDS" };

/** The active filters in words: "Fall 2026 · Public · missing Repository · topic Transit". */
export function describeFilters(f: Filters): string[] {
  const out: string[] = [];
  if (f.q.trim()) out.push(`“${f.q.trim()}”`);
  if (f.term) out.push(f.term);
  if (f.vis) out.push(VISIBILITY_LABEL[f.vis]);
  if (f.miss) out.push(`missing ${missLabel(f.miss)}`);
  if (f.whose === "team") out.push("My team");
  if (f.whose === "mine") out.push("Mine");
  if (f.disc) out.push(`discipline ${f.disc}`);
  if (f.prog) out.push(`program ${f.prog}`);
  if (f.ctype) out.push(`client type ${f.ctype}`);
  if (f.topic) out.push(`topic ${f.topic}`);
  if (f.org) out.push(`owned by ${ORG_LABEL[f.org] ?? f.org}`);
  if (f.lead) out.push(`program lead ${f.lead}`);
  if (f.pm) out.push(`PM ${f.pm}`);
  if (f.tpm) out.push(`TPM ${f.tpm}`);
  if (f.fields.length) {
    out.push(`missing ${f.fields.length > 1 ? (f.mode === "all" ? "all of " : "any of ") : ""}${f.fields.map(missLabel).join(", ")}`);
  }
  return out;
}

export interface FilterContext {
  /** Canonical person name for a stored role name (people directory aliases). */
  canonical: (raw?: string | null) => string;
  isMine: (p: Project) => boolean;
  isTeam: (p: Project) => boolean;
  missing: (p: Project) => readonly MissingField[];
  /** GallerySettings.courseNames, so the Program filter matches its options. */
  courseNames?: Record<string, string>;
}

export function visOf(p: Pick<Project, "visibility" | "published">): Visibility {
  return (VISIBILITIES as readonly string[]).includes(p.visibility ?? "")
    ? (p.visibility as Visibility)
    : p.published ? "internal" : "hidden";
}

export function matchesFilters(p: Project, f: Filters, ctx: FilterContext): boolean {
  if (f.view === "mine" && !ctx.isMine(p)) return false;
  const missing = ctx.missing(p);
  if (f.view === "missing" && missing.length === 0) return false;
  if (f.term && !p.runs.some((r) => r.term === f.term)) return false;
  if (f.vis && visOf(p) !== f.vis) return false;
  const has = (k: MissingKey) => missing.some((m) => m.key === k);
  if (f.miss && !has(f.miss)) return false;
  if (f.whose === "team" && !ctx.isTeam(p)) return false;
  if (f.whose === "mine" && !ctx.isMine(p)) return false;
  if (f.disc && !p.runs.some((r) => (r.discipline || "Misc") === f.disc)) return false;
  if (f.prog && !projectProgramLabels(p, ctx.courseNames).includes(f.prog)) return false;
  if (f.ctype && p.clientType !== f.ctype) return false;
  if (f.topic && !(p.topics ?? []).includes(f.topic)) return false;
  if (f.org && (p.ownerOrg ?? "spark") !== f.org) return false;
  for (const [key, field] of [["lead", "sparkProgramLead"], ["pm", "pm"], ["tpm", "tpm"]] as const) {
    if (f[key] && !p.runs.some((r) => ctx.canonical(r[field]) === f[key])) return false;
  }
  if (f.fields.length) {
    const ok = f.mode === "all" ? f.fields.every(has) : f.fields.some(has);
    if (!ok) return false;
  }
  const q = f.q.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    p.title, ...(p.aliases ?? []), p.partner, p.clientType,
    ...p.runs.flatMap((r) => [r.term, r.course, r.discipline, r.sparkProgramLead ?? "", r.pm ?? "", r.tpm ?? ""]),
  ].join(" ").toLowerCase();
  return hay.includes(q);
}

// ── Display helpers ─────────────────────────────────────────────────────────
const SEASON_SHORT: Record<string, string> = { spring: "SP", summer: "SU", fall: "FA" };

/** "Fall 2026" → "FA 26"; anything unparseable comes back as written. */
export function termShort(term: string): string {
  const m = (term || "").match(/(spring|summer|fall)\s*\d{2}(\d{2})/i);
  return m ? `${SEASON_SHORT[m[1].toLowerCase()]} ${m[2]}` : (term || "").trim();
}

/** A project's semesters, oldest first: "FA 25 · SP 26 · FA 26". */
export function semestersLabel(p: Pick<Project, "runs">): string {
  const terms = [...new Set(p.runs.map((r) => r.term).filter(Boolean))];
  terms.sort((a, b) => semesterRank(a) - semesterRank(b));
  return terms.map(termShort).join(" · ");
}

/** "Maya Chen" → "M. Chen", the queue's short form. One word, or blank, unchanged. */
export function shortName(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.some((p) => p.includes("@"))) return parts.join(" ");
  return `${parts[0][0].toUpperCase()}. ${parts[parts.length - 1]}`;
}

// ── "Set visibility…" ───────────────────────────────────────────────────────
export type VisTarget = Exclude<Visibility, "restricted">;

export interface VisPlan {
  target: VisTarget;
  move: Project[];
  /** Each with the rest of the sentence after its title: "stays Draft: it is missing …". */
  skip: { project: Project; reason: string }[];
}

const article = (label: string) =>
  label === LEAVE_DRAFT_SEMESTER ? "a semester with course and term" : `a ${label}`;

/** "it is missing a Public summary, which is required to leave Draft." */
export function blockedSentence(blockers: readonly string[]): string {
  const items = blockers.map(article);
  const list = items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  return `it is missing ${list}, which ${items.length > 1 ? "are" : "is"} required to leave Draft.`;
}

/**
 * Which selected projects can move to `target`, and why the rest stay. Mirrors the
 * server gate (publishBlockers → requiredToLeaveDraft, applied to any non-draft
 * visibility), so the confirmation never promises a move the PATCH would 422.
 * Restricted is a deliberate choice made under Advanced, so a bulk action never
 * touches it.
 */
export function planVisibility(projects: readonly Project[], target: VisTarget): VisPlan {
  const plan: VisPlan = { target, move: [], skip: [] };
  for (const p of projects) {
    const cur = visOf(p);
    const label = VISIBILITY_LABEL[cur];
    if (cur === target) plan.skip.push({ project: p, reason: `is already ${label}.` });
    else if (cur === "restricted") plan.skip.push({ project: p, reason: "stays Restricted: change it under Advanced on its page." });
    else if (target !== "hidden" && requiredToLeaveDraft(p).length) {
      plan.skip.push({ project: p, reason: `stays ${label}: ${blockedSentence(requiredToLeaveDraft(p))}` });
    } else plan.move.push(p);
  }
  return plan;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Link to a project from this list. A missing-info chip, or any row opened from
 *  the Missing info view, carries ?missing={field} so the project page shows the
 *  "Projects / Missing info / n of N" breadcrumb and "Next project missing …" link.
 *  From Missing info a row follows the field the filters narrowed to, else the
 *  project's first missing one. */
export function projectHref(
  id: string,
  f: Pick<Filters, "view" | "miss" | "fields">,
  missing: readonly MissingField[],
  chip?: MissingField
): string {
  const field =
    chip ??
    (f.view === "missing"
      ? missing.find((m) => m.key === f.miss || f.fields.includes(m.key)) ?? missing[0]
      : undefined);
  const base = `/admin/projects/${encodeURIComponent(id)}`;
  return field ? `${base}?missing=${field.key}#${field.anchor}` : base;
}

/** sessionStorage key for this list's filters, per signed-in admin: someone who
 *  signs in on the same tab after another admin signed out must start from the
 *  defaults, not inherit the previous person's view. */
export const filtersKey = (email: string | null | undefined) =>
  `spark:admin-projects-filters:v2:${(email ?? "").trim().toLowerCase()}`;
