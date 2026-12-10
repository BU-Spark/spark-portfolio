// PM-started close-outs (/closeout): the pure half — no db/session/network, so it is
// unit-testable like lib/closeout.ts.
//
//   cleanStartInput  — untrusted form body → { name, pdUrl } or an error
//   startTerm        — the term a start applies to (currentTerm unless an admin
//                      passed a canonical ?term=)
//   decideStart      — bind to an existing project, or start a project-less request
//   possibleMatches  — up to 5 fuzzy candidates for the sign-off page (never auto)
//   newProjectRun / pmNameFor — what "Approve as new" writes
import { matchKey, splitClientProject, editDistance, normalizeName } from "./gdocs";
import { findMatch, type MatchIndex } from "./import-match";
import { disciplineFromCourse } from "./data";
import { canonicalTerm, currentTerm, termsEqual } from "./semester";
import { LIMITS, isHttpUrl, type CloseoutDraft } from "./closeout";
import type { Project, Run } from "./types";

export const START_LIMITS = { name: LIMITS.title, url: LIMITS.url, body: 2_000 } as const;

const BU_EMAIL_RE = /^[^\s@]+@bu\.edu$/;

/** A session email we accept for /closeout: present, lowercased, @bu.edu. */
export function buEmail(raw: string | null | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  return e.length <= LIMITS.email && BU_EMAIL_RE.test(e) ? e : null;
}

export function cleanStartInput(raw: unknown): { name: string; pdUrl: string } | { error: string } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const name = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim() : "";
  const pdUrl = typeof o.pdUrl === "string" ? o.pdUrl.trim() : "";
  if (!name) return { error: "Enter the project name." };
  if (name.length > START_LIMITS.name) return { error: `Keep the project name under ${START_LIMITS.name} characters.` };
  if (!matchKey(name)) return { error: "Enter the project name." };
  if (pdUrl && (pdUrl.length > START_LIMITS.url || !isHttpUrl(pdUrl))) {
    return { error: "The project description link must be a full http(s):// link." };
  }
  return { name, pdUrl };
}

/** ?term= is honoured only for an admin, and only as a canonical term. */
export function startTerm(requested: string | null | undefined, isAdmin: boolean, now: Date = new Date()): string {
  const t = isAdmin ? canonicalTerm(requested) : "";
  return t || currentTerm(now);
}

export type StartDecision =
  | { kind: "project"; project: Project }
  | { kind: "new"; suggestion: Project | null };

/**
 * Bind the start to an existing project only when ALL of these hold:
 *   - an exact/alias match (fuzzy is a suggestion, never a binding),
 *   - the project has a run for the term (the same rows the admin "Send links"
 *     list offers), and
 *   - the signed-in email is on file for that project+term (its PM, a listed
 *     contributor, or someone a link was already sent to).
 * The last rule is what stops any BU account from opening a project's pre-filled
 * form — it carries the team's contributor emails, which are admin-only data.
 * Everything else becomes a project-less request; the lead attaches or creates.
 *
 * `confirmed`: the project the PM said "Yes, start my wrap-up" to on "Is this it?".
 * It stands in for the exact match, under the same run + on-file rules, and is the
 * suggestion when it can't bind (the start route stores it for the lead).
 */
export function decideStart(args: {
  index: MatchIndex;
  aliases: Record<string, string>;
  name: string;
  term: string;
  email: string;
  onFile: (project: Project) => Set<string>;
  confirmed?: Project | null;
}): StartDecision {
  const m = args.confirmed ? { project: args.confirmed, fuzzy: false } : findMatch(args.index, args.name, args.aliases);
  if (!m) return { kind: "new", suggestion: null };
  if (m.fuzzy) return { kind: "new", suggestion: m.project };
  const hasRun = m.project.runs.some((r) => termsEqual(r.term, args.term));
  if (hasRun && args.onFile(m.project).has(args.email)) return { kind: "project", project: m.project };
  return { kind: "new", suggestion: m.project };
}

/** Up to `n` existing projects that might be the proposed one, best first. */
export function possibleMatches(projects: Project[], name: string, n = 5): Project[] {
  const key = matchKey(name);
  const keyP = matchKey(splitClientProject(name).project);
  if (!key) return [];
  const scored: { p: Project; d: number }[] = [];
  for (const p of projects) {
    const keys = [matchKey(p.title), matchKey(splitClientProject(p.title).project)].filter(Boolean);
    let best = Infinity;
    for (const k of keys) {
      for (const q of [key, keyP]) {
        if (!q) continue;
        if (k === q) best = 0;
        // Containment ("Food Pantry Map" ⊂ "City X: Food Pantry Map v2") is a strong hint.
        else if (q.length >= 5 && (k.includes(q) || q.includes(k)) && k.length >= 5) best = Math.min(best, 1);
        else best = Math.min(best, editDistance(k, q) / Math.max(k.length, q.length) * 10);
      }
    }
    // ≈ 30% of the characters differ at most.
    if (best <= 3) scored.push({ p, d: best });
  }
  return scored.sort((a, b) => a.d - b.d || a.p.title.localeCompare(b.p.title)).slice(0, n).map((s) => s.p);
}

/**
 * The PM's display name for run.pm: their own contributor row (matched on the
 * session email), else the people directory, else null — runs store names, and an
 * email in a name field would be resolved as a person called "x@bu.edu".
 */
export function pmNameFor(
  draft: Pick<CloseoutDraft, "contributors">,
  email: string | null | undefined,
  directory: Iterable<{ name: string; email?: string | null }> = []
): string | null {
  const e = (email ?? "").trim().toLowerCase();
  if (!e) return null;
  const me = draft.contributors.find((c) => c.email.toLowerCase() === e);
  const fromRow = me ? `${me.firstName} ${me.lastName}`.trim() : "";
  if (fromRow) return fromRow;
  for (const p of directory) if ((p.email ?? "").trim().toLowerCase() === e && p.name.trim()) return p.name.trim();
  return null;
}

/** The one run "Approve as new" creates (or "Attach" adds when the term has none). */
export function newProjectRun(draft: Pick<CloseoutDraft, "course" | "pdUrl">, term: string, pm: string | null): Run {
  const course = draft.course.trim();
  return {
    term: canonicalTerm(term) || term,
    course,
    discipline: disciplineFromCourse(course),
    students: [],
    teamId: null,
    pdUrl: draft.pdUrl.trim() || null,
    pm: pm || null,
  };
}

/** Same project the start named, for de-duplicating repeat starts. */
export const sameProposed = (a: string, b: string) => !!matchKey(a) && matchKey(a) === matchKey(b);

/** Emails on file for a project's term: PM (via the people directory), contributors. */
export function onFileEmails(
  project: Pick<Project, "runs">,
  term: string,
  peopleEmailByName: (name: string) => string | null | undefined,
  contributorEmails: string[]
): Set<string> {
  const out = new Set<string>();
  const run = project.runs.find((r) => termsEqual(r.term, term));
  const pm = run?.pm ? peopleEmailByName(normalizeName(run.pm)) : null;
  if (pm) out.add(pm.trim().toLowerCase());
  for (const e of contributorEmails) if (e) out.add(e.trim().toLowerCase());
  return out;
}
