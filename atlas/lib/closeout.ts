// End-of-semester PM close-out: the pure half (no db/session/network), so it is
// testable — same split as lib/checks.ts and lib/pd-check.ts.
//
//   coerceDraft      — untrusted JSON → a draft of the right shape (never trust it)
//   validateCloseout — what blocks a submit / an approve, per field
//   diffCloseout     — old → new per field, contributors as added/removed/changed
//   canApprove       — only the chosen program lead, or a super admin
//   cleanProgramLeads — the settings list, validated
//   mergeClientContacts — the PM's client contacts onto projects.contacts
import { syncHolds } from "./pd-check";
import { publishBlockers } from "./project";
import { LEAVE_DRAFT_SEMESTER } from "./missing-info";
import type { ProjectContact, Run } from "./types";

// Where a PM asks for a fix nobody can make from the form. Not "reply to the email":
// a PM who started from /wrap-up never got one. Same inbox as email.ts's REPLY_TO.
const CONTACT_EMAIL = "buspark@bu.edu";

/** A client-side contact (admin-only data, kept on projects.contacts). */
export interface CloseoutClientContact {
  name: string;
  email: string;
  role: string; // optional title, "" when blank
}

/** "" = not answered (code_private is left as it is). */
export type CodePublic = "" | "yes" | "no";

export interface CloseoutContributor {
  firstName: string;
  lastName: string;
  githubUsername: string;
  email: string;
}

export interface CloseoutDraft {
  blurb: string;
  tech: string[];
  topics: string[];
  repoUrl: string;
  prodUrl: string;
  contributors: CloseoutContributor[];
  programLead: string; // the chosen lead's email
  // A project-less (PM-started, "new project") close-out only — "" otherwise.
  title: string;
  partner: string;
  course: string;
  pdUrl: string;
  // Client + final links. Added after the first close-outs went out — see
  // answeredClientQuestions for how an older draft is told apart.
  clientContacts: CloseoutClientContact[];
  clientUrl: string;
  clientDesc: string;
  codePublic: CodePublic;
  presentationUrl: string;
  reportUrl: string;
  /** The PM ticked "the PD is shared as Anyone with the link can view". */
  pdPublic: boolean;
  /** 1 = saved by a form that showed the client cards (see answeredClientQuestions). */
  clientFieldsV: 0 | 1;
}

export interface ProgramLead {
  name: string;
  email: string;
}

export interface Problem {
  field: string; // "blurb", "topics", "contributors.3.email", "project", …
  message: string;
  severity: "blocker" | "warning";
}

export const LIMITS = {
  // ponytail: no real cap on the two blurbs; 8000 only bounds storage, under CEIL_STR so it is reported, not cut.
  blurb: 8000,
  techTags: 30,
  techTag: 60,
  topics: 20,
  url: 500,
  contributors: 40,
  name: 80,
  github: 39, // GitHub's own maximum
  email: 254,
  programLeads: 20,
  title: 200,
  partner: 200,
  course: 40,
  clientContacts: 10,
  role: 80,
  clientDesc: 8000,
} as const;

// Hard ceilings applied while coercing, well above the validation caps, so the
// stored draft is bounded but an over-cap value is still REPORTED, not silently cut.
const CEIL_STR = 10_000;
const CEIL_ARR = 200;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GITHUB_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

const str = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, CEIL_STR) : "");
const strList = (v: unknown): string[] =>
  Array.isArray(v)
    ? [...new Set(v.slice(0, CEIL_ARR).map(str).filter(Boolean))]
    : [];

/** "https://github.com/foo", "@foo", "foo" → "foo". */
export function normalizeGithub(v: string): string {
  return v
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "");
}

export function emptyDraft(): CloseoutDraft {
  return {
    blurb: "", tech: [], topics: [], repoUrl: "", prodUrl: "", contributors: [], programLead: "",
    title: "", partner: "", course: "", pdUrl: "",
    clientContacts: [], clientUrl: "", clientDesc: "", codePublic: "", presentationUrl: "", reportUrl: "", pdPublic: false, clientFieldsV: 0,
  };
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | "" =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : "";

/** Fields the signing program lead may edit on the sign-off screen. */
export const LEAD_EDITABLE = [
  "title", "partner", "course", "blurb", "tech", "topics", "repoUrl", "prodUrl",
  "clientUrl", "clientDesc", "presentationUrl", "reportUrl", "pdUrl",
] as const satisfies readonly (keyof CloseoutDraft)[];

/** The lead-editable keys whose value differs between two drafts, in form order. */
export function leadEditedKeys(before: CloseoutDraft, after: CloseoutDraft): string[] {
  return LEAD_EDITABLE.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

/** Untrusted input → a well-formed draft. Unknown keys are dropped. */
export function coerceDraft(raw: unknown): CloseoutDraft {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const contributors = Array.isArray(o.contributors)
    ? o.contributors.slice(0, CEIL_ARR).map((c) => {
        const r = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
        return {
          firstName: str(r.firstName),
          lastName: str(r.lastName),
          githubUsername: normalizeGithub(str(r.githubUsername)),
          email: str(r.email).toLowerCase(),
        };
      })
      // A row with nothing in it is an unfilled "add row", not a contributor.
      .filter((c) => c.firstName || c.lastName || c.githubUsername || c.email)
    : [];
  const clientContacts = Array.isArray(o.clientContacts)
    ? o.clientContacts
        .slice(0, CEIL_ARR)
        .map((c) => {
          const r = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
          return { name: str(r.name), email: str(r.email).toLowerCase(), role: str(r.role) };
        })
        .filter((c) => c.name || c.email || c.role)
    : [];
  return {
    blurb: str(o.blurb),
    tech: strList(o.tech),
    topics: strList(o.topics),
    repoUrl: str(o.repoUrl),
    prodUrl: str(o.prodUrl),
    contributors,
    programLead: str(o.programLead).toLowerCase(),
    title: str(o.title),
    partner: str(o.partner),
    course: str(o.course),
    pdUrl: str(o.pdUrl),
    clientContacts,
    clientUrl: str(o.clientUrl),
    clientDesc: str(o.clientDesc),
    codePublic: oneOf(o.codePublic, ["yes", "no"] as const),
    presentationUrl: str(o.presentationUrl),
    reportUrl: str(o.reportUrl),
    pdPublic: o.pdPublic === true,
    // An old stored draft may still carry galleryOk (the dropped gallery question):
    // it is read only as proof the client cards were shown, then discarded.
    clientFieldsV: o.clientFieldsV === 1 || oneOf(o.galleryOk, ["yes", "no", "unsure"] as const) ? 1 : 0,
  };
}

/**
 * Every PM save stamps clientFieldsV: 1 (readCloseoutBody), and drafts from before
 * the stamp answered the then-required galleryOk, which coerceDraft maps to 1. A
 * draft with neither was submitted BEFORE the client fields existed: its empty
 * client fields mean "never asked", not "cleared", so the diff and the approve
 * leave those project fields alone.
 */
export const answeredClientQuestions = (d: CloseoutDraft) => d.clientFieldsV === 1;

export function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export interface ValidateContext {
  topicVocabulary: readonly string[];
  /** Omit to skip the lead check (approve time: the approver IS the check). */
  programLeads?: readonly ProgramLead[];
  /** The project's runs, for publishBlockers. The PM can't edit these. */
  runs: Run[];
  /** A project-less request: title/partner/course come from the draft and are
   *  required, and the term's run is the one approval will create. */
  newProject?: { term: string };
  /** The PM's own save/submit: the PD link and the sharing tick are required. Off at
   *  approve time, so a draft submitted before this rule can still be signed off. */
  requirePd?: boolean;
}

export function validateCloseout(d: CloseoutDraft, ctx: ValidateContext): Problem[] {
  const out: Problem[] = [];
  const block = (field: string, message: string) => out.push({ field, message, severity: "blocker" });
  const warn = (field: string, message: string) => out.push({ field, message, severity: "warning" });

  // Description: the same rules the PD sync refuses to write, plus the publish gate.
  if (d.blurb.length > LIMITS.blurb) block("blurb", `Keep the public summary under ${LIMITS.blurb} characters.`);
  for (const m of syncHolds(d.blurb, "").blurb) block("blurb", m);
  if (ctx.newProject) {
    for (const [f, label, max] of [
      ["title", "the project name", LIMITS.title],
      ["partner", "the client organisation", LIMITS.partner],
      ["course", "the course", LIMITS.course],
    ] as const) {
      if (!d[f]) block(f, `Add ${label}.`);
      else if (d[f].length > max) block(f, `Keep ${label} under ${max} characters.`);
    }
  }
  if (d.pdUrl) {
    if (d.pdUrl.length > LIMITS.url) block("pdUrl", `Keep the link under ${LIMITS.url} characters.`);
    else if (!isHttpUrl(d.pdUrl)) block("pdUrl", "Must be a full http(s):// link.");
  } else if (ctx.requirePd) block("pdUrl", "Add the link to your project brief (PD).");
  if (ctx.requirePd && !d.pdPublic) {
    block("pdPublic", "Confirm the project brief (PD) is shared as \"Anyone with the link\" can view.");
  }
  const runs = ctx.newProject ? [{ term: ctx.newProject.term, course: d.course, discipline: "", students: [] }] : ctx.runs;
  for (const b of publishBlockers({ blurb: d.blurb, partner: d.partner, runs })) {
    if (b === "Public summary") block("blurb", "Add a public summary of the project.");
    // Client organisation is the lead's to fix at sign-off for an existing project,
    // and a new one is already blocked on it above, so it never blocks the PM here.
    else if (b === LEAVE_DRAFT_SEMESTER && !ctx.newProject) block("project", `This project has no course & term on record. Email ${CONTACT_EMAIL} with the project name and we'll fix it.`);
  }

  if (d.tech.length > LIMITS.techTags) block("tech", `At most ${LIMITS.techTags} technologies.`);
  if (d.tech.some((t) => t.length > LIMITS.techTag)) block("tech", `Each technology must be under ${LIMITS.techTag} characters.`);

  if (d.topics.length > LIMITS.topics) block("topics", `At most ${LIMITS.topics} topics.`);
  const vocab = new Set(ctx.topicVocabulary);
  const unknown = d.topics.filter((t) => !vocab.has(t));
  if (unknown.length) block("topics", `Not a listed topic: ${unknown.join(", ")}.`);

  for (const f of ["repoUrl", "prodUrl", "clientUrl", "presentationUrl", "reportUrl"] as const) {
    const v = d[f];
    if (!v) continue;
    if (v.length > LIMITS.url) block(f, `Keep the link under ${LIMITS.url} characters.`);
    else if (!isHttpUrl(v)) block(f, "Must be a full http(s):// link.");
  }
  if (!d.repoUrl) warn("repoUrl", "No repository link.");

  if (d.contributors.length > LIMITS.contributors) {
    block("contributors", `At most ${LIMITS.contributors} contributors.`);
  }
  if (!d.contributors.length) warn("contributors", "No contributors listed.");
  d.contributors.forEach((c, i) => {
    const f = `contributors.${i}`;
    if (!c.firstName && !c.lastName) block(`${f}.name`, "Name is required.");
    if (c.firstName.length > LIMITS.name || c.lastName.length > LIMITS.name) {
      block(`${f}.name`, `Names must be under ${LIMITS.name} characters.`);
    }
    if (c.githubUsername && (c.githubUsername.length > LIMITS.github || !GITHUB_RE.test(c.githubUsername))) {
      block(`${f}.githubUsername`, "Not a valid GitHub username.");
    }
    if (c.email) {
      if (c.email.length > LIMITS.email || !EMAIL_RE.test(c.email)) block(`${f}.email`, "Not a valid email address.");
      else if (!c.email.endsWith("@bu.edu")) warn(`${f}.email`, "Not a BU email address.");
    }
  });

  // Client contacts: admin-only, any email domain.
  if (d.clientContacts.length > LIMITS.clientContacts) {
    block("clientContacts", `At most ${LIMITS.clientContacts} client contacts.`);
  }
  d.clientContacts.forEach((c, i) => {
    const f = `clientContacts.${i}`;
    if (!c.name) block(`${f}.name`, "Name is required.");
    else if (c.name.length > LIMITS.name) block(`${f}.name`, `Names must be under ${LIMITS.name} characters.`);
    if (c.role.length > LIMITS.role) block(`${f}.role`, `Keep the role under ${LIMITS.role} characters.`);
    if (!c.email) warn(`${f}.email`, "No email address for this contact.");
    else if (c.email.length > LIMITS.email || !EMAIL_RE.test(c.email)) block(`${f}.email`, "Not a valid email address.");
  });

  // About the client is shown publicly.
  if (d.clientDesc.length > LIMITS.clientDesc) {
    block("clientDesc", `Keep "About the client" under ${LIMITS.clientDesc} characters.`);
  }
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(d.clientDesc)) {
    block("clientDesc", "Remove email addresses — this is shown publicly.");
  }

  if (ctx.programLeads) {
    if (!ctx.programLeads.length) {
      block("programLead", `No program leads are set up yet. Email ${CONTACT_EMAIL} with the project name and we'll fix it.`);
    } else if (!d.programLead) {
      block("programLead", "Pick your program lead.");
    } else if (!ctx.programLeads.some((l) => l.email.toLowerCase() === d.programLead)) {
      block("programLead", "Pick a program lead from the list.");
    }
  }
  return out;
}

export const hasBlockers = (ps: Problem[]) => ps.some((p) => p.severity === "blocker");

/** Only the lead the PM chose, or a super admin, may sign off. */
export function canApprove(actor: { email: string; isSuper: boolean }, programLead: string | null | undefined): boolean {
  if (actor.isSuper) return true;
  const lead = (programLead ?? "").trim().toLowerCase();
  return !!lead && actor.email.trim().toLowerCase() === lead;
}

// ── Diff ────────────────────────────────────────────────────────────────────

export interface ProjectFields {
  blurb: string;
  tech: string[];
  topics: string[];
  repoUrl: string;
  prodUrl: string;
  contacts?: ProjectContact[];
  clientUrl?: string;
  clientDesc?: string;
  codePrivate?: boolean;
  presentationUrl?: string;
  reportUrl?: string;
  pdUrl?: string;
}

export interface FieldChange {
  field: keyof ProjectFields;
  before: string | string[];
  after: string | string[];
}

export interface CloseoutDiff {
  fields: FieldChange[];
  contributors: {
    added: CloseoutContributor[];
    removed: CloseoutContributor[];
    changed: { before: CloseoutContributor; after: CloseoutContributor }[];
  };
}

const lc = (s: string) => s.trim().toLowerCase();
const fullName = (c: CloseoutContributor) => lc(`${c.firstName} ${c.lastName}`);

// Same person if a stable handle matches (email, then GitHub), else the name.
function samePerson(a: CloseoutContributor, b: CloseoutContributor): boolean {
  if (a.email && b.email) return lc(a.email) === lc(b.email);
  if (a.githubUsername && b.githubUsername) return lc(a.githubUsername) === lc(b.githubUsername);
  return !!fullName(a).trim() && fullName(a) === fullName(b);
}

const rowEqual = (a: CloseoutContributor, b: CloseoutContributor) =>
  a.firstName === b.firstName &&
  a.lastName === b.lastName &&
  lc(a.githubUsername) === lc(b.githubUsername) &&
  lc(a.email) === lc(b.email);

export function diffCloseout(
  before: ProjectFields,
  beforeContributors: CloseoutContributor[],
  after: CloseoutDraft
): CloseoutDiff {
  const fields: FieldChange[] = [];
  for (const f of ["blurb", "repoUrl", "prodUrl"] as const) {
    if ((before[f] ?? "").trim() !== after[f]) fields.push({ field: f, before: before[f] ?? "", after: after[f] });
  }
  for (const f of ["tech", "topics"] as const) {
    if (JSON.stringify(before[f] ?? []) !== JSON.stringify(after[f])) {
      fields.push({ field: f, before: before[f] ?? [], after: after[f] });
    }
  }
  if (answeredClientQuestions(after)) {
    const line = (c: { name: string; email: string; role?: string }) =>
      [c.name, c.email && `<${c.email}>`, c.role && `(${c.role})`].filter(Boolean).join(" ");
    const was = (before.contacts ?? []).map(line);
    const now = after.clientContacts.map(line);
    if (JSON.stringify(was) !== JSON.stringify(now)) fields.push({ field: "contacts", before: was, after: now });
    for (const f of ["clientUrl", "clientDesc", "presentationUrl", "reportUrl"] as const) {
      if ((before[f] ?? "").trim() !== after[f]) fields.push({ field: f, before: before[f] ?? "", after: after[f] });
    }
    // Fill/replace only: an empty PD link (a draft from before it was asked) clears nothing.
    if (after.pdUrl && (before.pdUrl ?? "").trim() !== after.pdUrl) {
      fields.push({ field: "pdUrl", before: before.pdUrl ?? "", after: after.pdUrl });
    }
    if (after.codePublic) {
      const code = (priv: boolean) => (priv ? "Private (available on request)" : "Public");
      const priv = after.codePublic === "no";
      if (!!before.codePrivate !== priv) fields.push({ field: "codePrivate", before: code(!!before.codePrivate), after: code(priv) });
    }
  }

  const unmatched = [...beforeContributors];
  const added: CloseoutContributor[] = [];
  const changed: { before: CloseoutContributor; after: CloseoutContributor }[] = [];
  for (const a of after.contributors) {
    const i = unmatched.findIndex((b) => samePerson(a, b));
    if (i < 0) {
      added.push(a);
      continue;
    }
    const [b] = unmatched.splice(i, 1);
    if (!rowEqual(a, b)) changed.push({ before: b, after: a });
  }
  return { fields, contributors: { added, removed: unmatched, changed } };
}

/**
 * The PM's client contacts → projects.contacts. An existing entry with the same
 * email keeps any extra fields it carries; the form's name/email/role win.
 * keepUnmatched (attaching a PM-started close-out to an existing project): the PM
 * never saw that project's contacts, so nobody is dropped — new people are added.
 */
export function mergeClientContacts(
  existing: ProjectContact[],
  next: CloseoutClientContact[],
  keepUnmatched = false
): ProjectContact[] {
  const byEmail = new Map(existing.filter((c) => c.email).map((c) => [lc(c.email), c]));
  const out: ProjectContact[] = next.map((c) => {
    const prev = c.email ? byEmail.get(lc(c.email)) : undefined;
    const rest: Partial<ProjectContact> = { ...prev };
    delete rest.role; // the form owns the role
    return { ...rest, name: c.name, email: c.email, ...(c.role ? { role: c.role } : {}) };
  });
  if (keepUnmatched) {
    const emails = new Set(next.map((c) => lc(c.email)).filter(Boolean));
    const names = new Set(next.map((c) => lc(c.name)));
    for (const c of existing) {
      if (c.email ? emails.has(lc(c.email)) : names.has(lc(c.name ?? ""))) continue;
      out.push(c);
    }
  }
  return out;
}

// ── Settings ────────────────────────────────────────────────────────────────

export function cleanProgramLeads(raw: unknown): { leads: ProgramLead[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "Program leads must be a list." };
  const leads: ProgramLead[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const o = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const email = typeof o.email === "string" ? o.email.trim().toLowerCase() : "";
    if (!name && !email) continue; // an unfilled row
    if (!name || name.length > LIMITS.name) return { error: `Each program lead needs a name (under ${LIMITS.name} characters).` };
    if (!EMAIL_RE.test(email) || email.length > LIMITS.email) return { error: `"${name}" needs a valid email address.` };
    if (seen.has(email)) return { error: `${email} is listed twice.` };
    seen.add(email);
    leads.push({ name, email });
  }
  if (leads.length > LIMITS.programLeads) return { error: `At most ${LIMITS.programLeads} program leads.` };
  return { leads };
}

// ── PD sharing ──────────────────────────────────────────────────────────────

export type PdSharing = "public" | "restricted" | "missing" | "unknown";

/** The Google Doc id when the link is a docs.google.com document, else null. */
export function googleDocId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname !== "docs.google.com") return null;
    return u.pathname.match(/^\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{20,})/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * What an anonymous GET of /document/d/<id>/export?format=txt says about sharing
 * (verified 2026-12-04): a public doc 307s to docstext.googleusercontent.com, a
 * restricted one is 401 (or a redirect to the sign-in page), a bad id is 404.
 */
export function pdSharingFromResponse(status: number, location: string | null): PdSharing {
  if (status === 200) return "public";
  if (status >= 300 && status < 400) {
    if (/googleusercontent\.com/.test(location ?? "")) return "public";
    if (/accounts\.google\.com/.test(location ?? "")) return "restricted";
    return "unknown";
  }
  if (status === 401 || status === 403) return "restricted";
  if (status === 404) return "missing";
  return "unknown";
}

/** The problem (if any) to show for a checked PD. "unknown" never blocks. */
export function pdSharingProblem(s: PdSharing | "not-doc"): Problem | null {
  const field = "pdUrl";
  if (s === "restricted") {
    return { field, severity: "blocker", message: "This PD isn't public yet. In the doc: Share → General access → \"Anyone with the link\" → Viewer." };
  }
  if (s === "missing") return { field, severity: "blocker", message: "No Google Doc at this link — check you copied the whole link." };
  if (s === "not-doc") return { field, severity: "warning", message: "Not a Google Docs link, so its sharing can't be checked. Make sure anyone with the link can view it." };
  if (s === "unknown") return { field, severity: "warning", message: "Couldn't check this PD's sharing right now. Make sure anyone with the link can view it." };
  return null;
}
