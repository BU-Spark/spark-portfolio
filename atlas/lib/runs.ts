// Pure per-run helpers: parse, project (public vs admin), merge, and the
// per-semester deliverables (final presentation / final report). No db, no
// session — the parts of the run pipeline that can be unit-tested.
import { disciplineFromCourse } from "./data";
import { canonicalTerm, termsEqual } from "./semester";
import { cleanPersonName, normalizeName } from "./gdocs";
import { ensureRunForTerm } from "./import-match";
import { termRank } from "./project";
import type { Run } from "./types";

// Per-run single-name role fields (Run key → directory label). class_instructors
// (array) + eirIsInstructor (bool) are handled separately.
export const RUN_ROLE_FIELDS: [keyof Run, string][] = [
  ["sparkProgramLead", "Program Lead"],
  ["pm", "PM"],
  ["tpm", "TPM"],
  ["seniorAdvisor", "Senior Advisor"],
  ["techAdvisor", "Tech Advisor"],
  ["eir", "EIR"],
];

/**
 * The runs with one person taken off every role: each role field and class
 * instructor whose name matches one of `keys` (normalizeName of their name, name
 * key and other names, the same match listPeople counts roles by). `removed` is
 * how many places they were taken off.
 */
export function withoutPerson(runs: Run[], keys: Set<string>): { runs: Run[]; removed: number } {
  let removed = 0;
  const hit = (v: unknown) => {
    const name = cleanPersonName(String(v ?? ""));
    return !!name && keys.has(normalizeName(name));
  };
  const next = runs.map((run) => {
    const out: Run = { ...run };
    for (const [field] of RUN_ROLE_FIELDS) {
      if (!hit(out[field])) continue;
      (out[field] as string | null) = null;
      if (field === "eir") out.eirIsInstructor = false;
      removed++;
    }
    if (out.classInstructors?.some(hit)) {
      const kept = out.classInstructors.filter((n) => !hit(n));
      removed += out.classInstructors.length - kept.length;
      out.classInstructors = kept;
    }
    return out;
  });
  return { runs: next, removed };
}

/** Trimmed http(s) URL, or null. These render as public hrefs — never javascript:/data:. */
export function httpUrl(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? s : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => String(v ?? "").trim() || null;

/** One untrusted run from an admin API body → a Run. Callers drop runs without term + course. */
export function parseRunInput(r: Record<string, unknown>): Run {
  const course = String(r.course ?? "").trim();
  return {
    term: canonicalTerm(String(r.term ?? "")),
    course,
    discipline: disciplineFromCourse(course) || String(r.discipline ?? "").trim(),
    students: Array.isArray(r.students) ? (r.students as unknown[]).map(String).filter(Boolean) : [],
    teamId: r.teamId ? String(r.teamId).trim() : null,
    // Admin-only per-semester team roles + PD link (names cleaned on write).
    sparkProgramLead: str(r.sparkProgramLead),
    pm: str(r.pm),
    tpm: str(r.tpm),
    seniorAdvisor: str(r.seniorAdvisor),
    techAdvisor: str(r.techAdvisor),
    eir: str(r.eir),
    eirIsInstructor: r.eirIsInstructor === true,
    classInstructors: Array.isArray(r.classInstructors)
      ? (r.classInstructors as unknown[]).map((s) => String(s).trim()).filter(Boolean)
      : [],
    pdUrl: str(r.pdUrl),
    // Public per-semester deliverables.
    presentationUrl: httpUrl(r.presentationUrl),
    reportUrl: httpUrl(r.reportUrl),
  };
}

/**
 * A stored run as a reader sees it. includePrivate=false (anything feeding public
 * pages) keeps only term/course/discipline + the public deliverables: students,
 * teamId, roles and the PD link never leave the server.
 */
export function projectRun(run: Run, includePrivate: boolean): Run {
  return {
    term: run.term,
    course: run.course,
    discipline: disciplineFromCourse(run.course) || run.discipline,
    students: includePrivate ? run.students ?? [] : [],
    teamId: includePrivate ? run.teamId ?? null : null,
    ...(includePrivate
      ? {
          sparkProgramLead: run.sparkProgramLead ?? null,
          pm: run.pm ?? null,
          tpm: run.tpm ?? null,
          seniorAdvisor: run.seniorAdvisor ?? null,
          techAdvisor: run.techAdvisor ?? null,
          eir: run.eir ?? null,
          eirIsInstructor: run.eirIsInstructor ?? false,
          classInstructors: run.classInstructors ?? [],
          pdUrl: run.pdUrl ?? null,
        }
      : {}),
    presentationUrl: run.presentationUrl ?? null,
    reportUrl: run.reportUrl ?? null,
  };
}

// Combine two runs that name the same (term, course): union students + class
// instructors, prefer the survivor's non-empty role/teamId/discipline/links, OR the
// eir-is-instructor flag.
export function mergeRunLists(survivorRuns: Run[], absorbedRuns: Run[]): Run[] {
  const sameCourse = (a: string, b: string) =>
    (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();
  const role = (x?: string | null, y?: string | null): string | null =>
    (x && x.trim() ? x : y && y.trim() ? y : x ?? y ?? null);
  const out: Run[] = survivorRuns.map((r) => ({ ...r }));
  for (const r of absorbedRuns) {
    const idx = out.findIndex((x) => termsEqual(x.term, r.term) && sameCourse(x.course, r.course));
    if (idx < 0) {
      out.push({ ...r });
      continue;
    }
    const s = out[idx];
    const union = (a: string[] = [], b: string[] = []) => {
      const seen = new Set<string>();
      const res: string[] = [];
      for (const n of [...a, ...b]) {
        const k = normalizeName(n);
        if (n && !seen.has(k)) { seen.add(k); res.push(n); }
      }
      return res;
    };
    out[idx] = {
      ...s,
      students: union(s.students, r.students),
      teamId: (s.teamId && s.teamId.trim() ? s.teamId : r.teamId) ?? null,
      discipline: s.discipline || r.discipline,
      pdUrl: role(s.pdUrl, r.pdUrl),
      presentationUrl: role(s.presentationUrl, r.presentationUrl),
      reportUrl: role(s.reportUrl, r.reportUrl),
      sparkProgramLead: role(s.sparkProgramLead, r.sparkProgramLead),
      pm: role(s.pm, r.pm),
      tpm: role(s.tpm, r.tpm),
      seniorAdvisor: role(s.seniorAdvisor, r.seniorAdvisor),
      techAdvisor: role(s.techAdvisor, r.techAdvisor),
      eir: role(s.eir, r.eir),
      eirIsInstructor: !!s.eirIsInstructor || !!r.eirIsInstructor,
      classInstructors: union(s.classInstructors, r.classInstructors),
    };
  }
  return out;
}

/** Runs that have a final presentation or report (http(s) only), newest first. */
export function deliverableRuns(runs: Run[]): Run[] {
  return runs
    .map((r) => ({ ...r, presentationUrl: httpUrl(r.presentationUrl), reportUrl: httpUrl(r.reportUrl) }))
    .filter((r) => r.presentationUrl || r.reportUrl)
    .sort((a, b) => termRank(a.term) - termRank(b.term));
}

/**
 * The close-out's two links onto the run for its term. `fillOnly` (attaching a
 * PM-started close-out to a project the PM never saw): a blank answer keeps what
 * is on file. Otherwise the answer replaces it, blank clears it. A run is only
 * added for the term when there is a link to put on it. Returns null when nothing
 * changes.
 */
export function applyRunDeliverables(
  runs: Run[],
  term: string,
  links: { presentationUrl: string; reportUrl: string; pdUrl?: string },
  opts: { fillOnly: boolean; course: string }
): Run[] | null {
  if (!term.trim()) return null;
  const p = links.presentationUrl.trim();
  const r = links.reportUrl.trim();
  const pd = (links.pdUrl ?? "").trim();
  const has = runs.some((rn) => termsEqual(rn.term, term));
  if (!has && !p && !r && !pd) return null;
  const { runs: next, idx } = ensureRunForTerm(runs, term, opts.course);
  const cur = next[idx];
  const pick = (v: string, prev?: string | null) => (opts.fillOnly ? v || prev : v) || null;
  // The PD link never clears: an empty one is a draft from before it was asked.
  const updated = { ...cur, presentationUrl: pick(p, cur.presentationUrl), reportUrl: pick(r, cur.reportUrl), pdUrl: (opts.fillOnly ? cur.pdUrl || pd : pd || cur.pdUrl) || null };
  if (
    has &&
    (cur.presentationUrl ?? null) === updated.presentationUrl &&
    (cur.reportUrl ?? null) === updated.reportUrl &&
    (cur.pdUrl ?? null) === updated.pdUrl
  ) {
    return null;
  }
  return next.map((rn, i) => (i === idx ? updated : rn));
}
