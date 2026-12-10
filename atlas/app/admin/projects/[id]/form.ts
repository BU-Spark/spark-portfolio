// The project page's form model, kept pure (no React, no db) so the save rules
// are testable: what the page edits, what it sends, and what blocks a save.
import { disciplineFromCourse } from "@/lib/data";
import { semesterRank } from "@/lib/semester";
import { missingFields, requiredToLeaveDraft, type MissingKey } from "@/lib/missing-info";
import type { Contributor, Project, ProjectContact, ProjectDataset, Run } from "@/lib/types";
import { incompleteRuns } from "./incompleteRuns";

export interface EditState {
  ownerOrg: string;
  status: string;
  title: string;
  blurb: string;
  partner: string;
  contacts: ProjectContact[];
  clientType: string;
  repoUrl: string;
  prodUrl: string;
  clientUrl: string;
  clientDesc: string;
  codePrivate: boolean;
  driveUrl: string;
  techNote: string;
  blurbLocked: boolean;
  tech: string[];
  topics: string[];
  aliases: string[];
  datasets: ProjectDataset[];
  /** Compact: stored keys or resolved /api/img URLs, no gaps, at most 4. */
  images: string[];
  featured: boolean;
  /** Mirrors the server; changed only through the header (and Advanced → Restricted). */
  visibility: string;
  surfaces: string[];
  runs: Run[];
}

export interface ContribRow {
  term: string;
  firstName: string;
  lastName: string;
  githubUsername: string;
  email: string;
}

export const MAX_SCREENSHOTS = 4;

export const BLANK_RUN: Run = {
  term: "",
  course: "",
  discipline: "",
  students: [],
  teamId: null,
  sparkProgramLead: null,
  pm: null,
  tpm: null,
  seniorAdvisor: null,
  techAdvisor: null,
  eir: null,
  eirIsInstructor: false,
  classInstructors: [],
  pdUrl: null,
  presentationUrl: null,
  reportUrl: null,
};

/** Blank or a well-formed http(s) URL. */
export function urlOk(v: string | null | undefined): boolean {
  const s = (v ?? "").trim();
  if (!s) return true;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

// Images come back resolved ("/api/img/<key>"); storing that would double-wrap
// on the next read, so save the bare key again. New uploads are already keys.
export function toStoredKey(value: string): string {
  if (!value.startsWith("/api/img/")) return value;
  return value
    .slice("/api/img/".length)
    .split("/")
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    })
    .join("/");
}

export function toEditState(p: Project): EditState {
  return {
    ownerOrg: p.ownerOrg ?? "spark",
    status: p.status ?? "complete",
    title: p.title ?? "",
    blurb: p.blurb ?? "",
    partner: p.partner ?? "",
    contacts: p.contacts ?? [],
    clientType: p.clientType ?? "",
    repoUrl: p.repoUrl ?? "",
    prodUrl: p.prodUrl ?? "",
    clientUrl: p.clientUrl ?? "",
    clientDesc: p.clientDesc ?? "",
    codePrivate: !!p.codePrivate,
    driveUrl: p.driveUrl ?? "",
    techNote: p.techNote ?? "",
    blurbLocked: !!p.blurbLocked,
    tech: p.tech ?? [],
    topics: p.topics ?? [],
    aliases: p.aliases ?? [],
    datasets: (p.datasets ?? []).map((d) => ({ label: d.label ?? "", url: d.url ?? "", ...(d.uncertain ? { uncertain: true } : {}) })),
    images: (p.images ?? []).filter((v): v is string => !!v).slice(0, MAX_SCREENSHOTS),
    featured: !!p.featured,
    visibility: p.visibility ?? (p.published === false ? "hidden" : "internal"),
    surfaces: p.surfaces?.length ? p.surfaces : ["spark"],
    runs: p.runs.length
      ? p.runs.map((r) => ({
          ...BLANK_RUN,
          ...r,
          term: r.term ?? "",
          course: r.course ?? "",
          discipline: disciplineFromCourse(r.course ?? "") || (r.discipline ?? ""),
          students: r.students ?? [],
          eirIsInstructor: !!r.eirIsInstructor,
          classInstructors: r.classInstructors ?? [],
        }))
      : [{ ...BLANK_RUN }],
  };
}

export function toContribRows(list: Contributor[]): ContribRow[] {
  return [...list]
    .sort((a, b) => (a.term ?? "").localeCompare(b.term ?? ""))
    .map((c) => ({
      term: c.term ?? "",
      firstName: c.firstName ?? "",
      lastName: c.lastName ?? "",
      githubUsername: c.githubUsername ?? "",
      email: c.email ?? "",
    }));
}

/** Index of the newest semester (ties keep the first, like rowToProject). -1 when none. */
export function latestRunIndex(runs: Run[]): number {
  let best = -1;
  let bestRank = -Infinity;
  runs.forEach((r, i) => {
    const rk = semesterRank(r.term);
    if (rk > bestRank) {
      bestRank = rk;
      best = i;
    }
  });
  return best;
}

/** Per-card problem that blocks Save, keyed by card index. */
export function runProblems(runs: Run[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const i of incompleteRuns(runs)) {
    const r = runs[i];
    out.set(
      i,
      !r.term.trim()
        ? `This card has ${r.course.trim() ? "a course" : "details"} but no semester. Choose a semester or delete the card.`
        : "This card has a semester but no course. Add the course or delete the card."
    );
  }
  const seen = new Map<string, number>();
  runs.forEach((r, i) => {
    if (!r.term.trim() || !r.course.trim()) return;
    const key = `${r.term.trim().toLowerCase()}|${r.course.trim().toLowerCase()}`;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, i);
    else out.set(i, "Another card has the same semester and course. Delete one of them.");
  });
  return out;
}

const URL_FIELDS: [keyof EditState, string, string][] = [
  ["repoUrl", "Repository", "field-repo"],
  ["prodUrl", "Live site or demo", "p-live"],
  ["clientUrl", "Client website", "p-cw"],
  ["driveUrl", "Drive folder", "p-drive"],
];

/** The first thing that blocks Save, with the element id to jump to. Null = may save. */
export function saveProblem(form: EditState): { message: string; anchor: string } | null {
  if (!form.title.trim()) return { message: "The project needs a title.", anchor: "p-name" };
  for (const [k, label, anchor] of URL_FIELDS) {
    if (!urlOk(form[k] as string)) return { message: `${label} must be a link starting with http:// or https://.`, anchor };
  }
  for (const [i, d] of form.datasets.entries()) {
    if (!urlOk(d.url)) return { message: `Dataset ${i + 1} link must start with http:// or https://.`, anchor: `ds-${i}-url` };
  }
  for (const [i, r] of form.runs.entries()) {
    for (const [k, label] of [["pdUrl", "Project brief (PD)"], ["presentationUrl", "Final presentation"], ["reportUrl", "Final report"]] as const) {
      if (!urlOk(r[k])) return { message: `${label} on a semester card must start with http:// or https://.`, anchor: `run-${i}-${k}` };
    }
  }
  const problems = runProblems(form.runs);
  if (problems.size) {
    const n = problems.size;
    const first = Math.min(...problems.keys());
    return { message: `${n} semester card${n > 1 ? "s need" : " needs"} fixing.`, anchor: `run-${first}-term` };
  }
  if (!form.runs.some((r) => r.term.trim() && r.course.trim())) {
    return { message: "Add at least one semester with a course.", anchor: "semesters" };
  }
  return null;
}

/**
 * What the save bar's error line shows now. A blocked save's reason is
 * recomputed from the live form (fix or delete the bad card and it clears); a
 * failed request's message is kept until the next save. With no unsaved edits
 * left there is nothing "not saved", so nothing shows.
 */
export function saveBarError(
  form: EditState,
  { dirty, attempted, requestError }: { dirty: boolean; attempted: boolean; requestError: string | null }
): { message: string; anchor: string | null } | null {
  if (!dirty) return null;
  if (requestError) return { message: requestError, anchor: null };
  const problem = attempted ? saveProblem(form) : null;
  return problem ? { message: problem.message.replace(/\.$/, ""), anchor: problem.anchor } : null;
}

/** The PATCH body for a save. `base` is the last saved state. */
export function buildPayload(form: EditState, base: EditState | null, isSuper: boolean): Record<string, unknown> {
  const runs = form.runs
    .map((r) => ({
      ...r,
      term: r.term.trim(),
      course: r.course.trim(),
      discipline: disciplineFromCourse(r.course.trim()) || r.discipline || "",
      teamId: r.teamId ? String(r.teamId).trim() : null,
      pdUrl: r.pdUrl ? r.pdUrl.trim() : null,
      presentationUrl: r.presentationUrl ? r.presentationUrl.trim() : null,
      reportUrl: r.reportUrl ? r.reportUrl.trim() : null,
    }))
    .filter((r) => r.term && r.course);
  // Sending a non-draft visibility re-runs the server's leave-Draft gate against
  // the merged record, which is what stops a save from blanking the Public summary
  // of a BU-visible project. Skip it when the SAVED record already fails the gate,
  // or every unrelated save of that legacy project would be refused.
  const visible = form.visibility === "internal" || form.visibility === "public";
  const sendVisibility = visible && !!base && requiredToLeaveDraft(base).length === 0;
  return {
    title: form.title,
    blurb: form.blurb,
    partner: form.partner,
    contacts: form.contacts,
    clientType: form.clientType,
    repoUrl: form.repoUrl,
    prodUrl: form.prodUrl,
    clientUrl: form.clientUrl || null,
    clientDesc: form.clientDesc || null,
    codePrivate: form.codePrivate,
    driveUrl: form.driveUrl,
    techNote: form.techNote,
    blurbLocked: form.blurbLocked,
    tech: form.tech,
    topics: form.topics,
    aliases: form.aliases,
    datasets: form.datasets.filter((d) => d.label.trim()),
    images: form.images.filter(Boolean).map(toStoredKey),
    featured: form.featured,
    surfaces: form.surfaces,
    runs,
    ...(sendVisibility ? { visibility: form.visibility } : {}),
    // Pipeline status is read-only below super admin (Advanced); send it only when
    // it actually moved, so an ordinary save never touches it.
    ...(base && base.status !== form.status ? { status: form.status } : {}),
    ...(isSuper && base && base.ownerOrg !== form.ownerOrg ? { ownerOrg: form.ownerOrg } : {}),
  };
}

const LABELS: Partial<Record<keyof EditState, string>> = {
  title: "Title",
  partner: "Client organisation",
  clientType: "Client type",
  topics: "Topics",
  blurb: "Public summary",
  blurbLocked: "Summary lock",
  tech: "Tech",
  techNote: "Tech note",
  repoUrl: "Repository",
  codePrivate: "Code is private",
  prodUrl: "Live site or demo",
  clientUrl: "Client website",
  clientDesc: "About the client",
  driveUrl: "Drive folder",
  datasets: "Datasets",
  runs: "Semesters & team",
  images: "Screenshots",
  contacts: "Client contacts",
  aliases: "Other names",
  surfaces: "Galleries",
  ownerOrg: "Owning team",
  status: "Pipeline status",
  featured: "Featured",
};

/** Field labels that differ from the saved state, for "You changed X and Y". */
export function changedLabels(form: EditState, base: EditState | null, contribsChanged: boolean): string[] {
  if (!base) return [];
  const out = (Object.keys(LABELS) as (keyof EditState)[])
    .filter((k) => JSON.stringify(form[k]) !== JSON.stringify(base[k]))
    .map((k) => LABELS[k]!);
  if (contribsChanged) out.push("Contributors");
  return out;
}

/**
 * A semester's term changed from `from` to `to`: move that semester's contributors
 * with it, unless another card still uses `from` (then they stay where they were).
 */
export function remapContribTerm(rows: ContribRow[], runs: Run[], cardIndex: number, from: string, to: string): ContribRow[] {
  if (!from.trim() || from === to) return rows;
  const stillUsed = runs.some((r, i) => i !== cardIndex && r.term === from);
  if (stillUsed) return rows;
  return rows.map((c) => (c.term === from ? { ...c, term: to } : c));
}

/** Where the "Next project missing {field}" link goes, among projects the actor can fix. */
export function pickNextMissing(
  projects: Pick<Project, "id" | "title" | "visibility" | "blurb" | "partner" | "runs" | "tech" | "repoUrl" | "images" | "contributorCount">[],
  currentId: string,
  key: MissingKey
): { position: number; total: number; next: { id: string; title: string } | null } {
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);
  const list = projects
    // Restricted is "admins only, on purpose" and leaves Missing info.
    .filter((p) => p.visibility !== "restricted" && missingFields(p).some((f) => f.key === key))
    .sort(byTitle);
  const idx = list.findIndex((p) => p.id === currentId);
  const current = projects.find((p) => p.id === currentId);
  const after = current ? list.filter((p) => p.id !== currentId && byTitle(p, current) > 0) : list;
  const next = after[0] ?? list.find((p) => p.id !== currentId) ?? null;
  return { position: idx + 1, total: list.length, next: next && { id: next.id, title: next.title } };
}
