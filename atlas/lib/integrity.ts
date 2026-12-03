// Deterministic data-integrity rules for the weekly sweep
// (app/api/ops/integrity → scripts/integrity-sweep/sweep.mjs → GitHub issues).
//
// PURE, like lib/checks.ts and lib/pd-check.ts. Only rules that are CERTAINLY wrong
// live here: a finding becomes a checkbox in a public issue, so a heuristic that is
// sometimes fine would just train people to ignore the list.
//
// PRIVACY: the repo and its issues are public. `problem` is always a fixed sentence
// built from field labels and terms; it never interpolates a stored value, so no
// name, email or handle can leak into it.
//
// `cause` must match the issue marker (`<!-- atlas-integrity:<cause>:… -->`) of the
// issue that collects it; the mapping lives in scripts/integrity-sweep/sweep.mjs.
import { cleanPersonName } from "./gdocs";
import { cleanTechNote } from "./tech";
import { judgePdFields, parsePd, EMAIL_RE, HOLD_BLURB, HOLD_TECH } from "./pd-check";
import { checkDisciplines } from "./checks";
import { disciplineFromCourse } from "./data";
import { canonicalTerm } from "./semester";
import type { Project, Run } from "./types";

export interface IntegrityFinding {
  cause: string;
  projectId: string;
  field: string;
  problem: string;
}

// ---------------------------------------------------------------- roles ----

const ROLE_FIELDS: [keyof Run, string][] = [
  ["sparkProgramLead", "program lead"],
  ["pm", "PM"],
  ["tpm", "TPM"],
  ["eir", "EIR"],
  ["seniorAdvisor", "senior advisor"],
  ["techAdvisor", "tech advisor"],
];

// cleanPersonName already rejects TBD/N/A and bare role labels; these are the
// placeholder sentences it does not know ("no EIR", "TBD - ask client").
const PLACEHOLDER_START = /^(?:no|none|tbd|tba|n\/a)\b/i;
// A role label in front of a name: "Class Instructor X", "Client X", "Teammate".
const LABEL_GLUED = /^(?:class\s+instructor|instructor|client|teammate|mentor|eir|t?pm)\b|\bteammate\b|\bmentor\s+mentor\b/i;
const TWO_PEOPLE = /\s(?:and|&)\s|\/|;|\n/i;
// A handle in parentheses: "(@x)", "(x123)", "(github: x)" or an all-lowercase
// token. A capitalised parenthetical is a preferred name ("Wei (Amy)") and is fine.
const HANDLE_PAREN = /\((?:@[\w-]+|[^)\s]*\d[^)\s]*|[a-z][a-z0-9_-]*)\)|\([^)]*github[^)]*\)|(?:^|\s)@[\w-]+/;
const HANDLE_GITHUB = /\([^)]*github[^)]*\)/i;

/** Why a single-person role value is not one person's name ([] = fine). */
export function personValueProblems(value: string): string[] {
  const v = (value || "").trim();
  if (!v) return [];
  if (EMAIL_RE.test(v)) return ["holds an email address, not a name"];
  if (!cleanPersonName(v) || PLACEHOLDER_START.test(v)) return ["holds a placeholder, not a person"];
  const out: string[] = [];
  if (LABEL_GLUED.test(v)) out.push("has a role label glued to the name");
  if (TWO_PEOPLE.test(v)) out.push("holds more than one person");
  if (HANDLE_PAREN.test(v) || HANDLE_GITHUB.test(v)) out.push("has a GitHub handle glued to the name");
  return out;
}

const runLabel = (r: Run) => (canonicalTerm(r.term) ? `The ${canonicalTerm(r.term)} run` : "A run with no term");
const runKey = (r: Run, i: number) => `runs[${canonicalTerm(r.term) || `#${i + 1}`}]`;

function roleFindings(p: Project): IntegrityFinding[] {
  const out: IntegrityFinding[] = [];
  p.runs.forEach((r, i) => {
    const values: [string, string, string][] = ROLE_FIELDS.map(([k, label]) => [String(k), label, String(r[k] ?? "")]);
    (r.classInstructors ?? []).forEach((v, j) => values.push([`classInstructors[${j}]`, "class instructor", v]));
    for (const [key, label, v] of values) {
      for (const problem of personValueProblems(v)) {
        // Two advisors on one semester is plausible, not a data error.
        if (problem === "holds more than one person" && /advisor/.test(label)) continue;
        out.push({ cause: "roles", projectId: p.id, field: `${runKey(r, i)}.${key}`,
          problem: `${runLabel(r)}'s ${label} field ${problem}.` });
      }
    }
  });
  return out;
}

// ----------------------------------------------------------------- text ----

// Connection strings with an inline password, provider key prefixes, private keys,
// and "password: <value with a digit or symbol>". A bare "password" mention is a
// logistics note (blurb_text), not a leaked secret.
const CREDENTIAL_RE =
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s/:@]+:[^\s/@]+@|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}|\bsk-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|passwd|pwd|api[_ -]?key|secret)\s*[:=]\s*(?=\S*[\d!#$%^&*])\S{6,}/i;

const EMPTY_PD = parsePd("");

const BLURB_PROBLEMS: Record<string, [cause: string, problem: string]> = {
  "blurb.email": ["contact_in_text", "The public blurb contains an email address."],
  "blurb.logistics": ["blurb_text", "The public blurb contains internal logistics (meeting times, logins, pay or to-dos)."],
  "blurb.template": ["blurb_text", "The public blurb contains leftover template instructions."],
  "blurb.duplicated": ["blurb_text", "The public blurb contains the same text twice."],
};

function textFindings(p: Project): IntegrityFinding[] {
  const out: IntegrityFinding[] = [];
  const add = (cause: string, field: string, problem: string) => out.push({ cause, projectId: p.id, field, problem });
  const blurb = p.blurb || "";
  const techNote = p.techNote || "";

  // Same rules, same codes, as the PD import's sync holds (lib/pd-check.ts).
  for (const f of judgePdFields({ ...EMPTY_PD, blurb, techNote }, { term: "" })) {
    if (blurb && HOLD_BLURB.has(f.code) && BLURB_PROBLEMS[f.code]) {
      const [cause, problem] = BLURB_PROBLEMS[f.code];
      add(cause, "blurb", problem);
    }
    if (techNote && HOLD_TECH.has(f.code)) add("contact_in_text", "tech_note", "The tech note contains contact details (names or emails).");
  }
  if (p.clientDesc && EMAIL_RE.test(p.clientDesc)) {
    add("contact_in_text", "client_desc", "The public client description contains an email address.");
  }

  // Anything the PD tech-note cleaner would strip is, by definition, not tech:
  // template prompts, "/ Design System", TBD lines, comment anchors, meeting notes.
  const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).join("\n").trim();
  if (techNote && lines(cleanTechNote(techNote)) !== lines(techNote)) {
    add("tech_note", "tech_note", "The tech note contains PD template text, placeholders or pasted notes that are not tech.");
  }

  for (const [field, text] of [["blurb", blurb], ["tech_note", techNote], ["client_desc", p.clientDesc || ""]]) {
    if (CREDENTIAL_RE.test(text)) add("credentials", field, `The ${field.replace("_", " ")} contains what looks like a password, key or connection string.`);
  }
  return out;
}

// ----------------------------------------------------------------- tech ----

const TAG_PLACEHOLDER = /^(?:e\.g\.?\b.*|tbd|tba|n\/?a|none|list of tools.*|tech stack.*)$/i;
const techKey = (t: string) => t.toLowerCase().replace(/[\s._-]+/g, "");

function techFindings(p: Project): IntegrityFinding[] {
  const out: IntegrityFinding[] = [];
  const add = (problem: string) => out.push({ cause: "tech", projectId: p.id, field: "tech", problem });
  const tech = (p.tech ?? []).map((t) => (t || "").trim()).filter(Boolean);
  const keys = tech.map(techKey);
  if (new Set(keys).size !== keys.length) add("The tech list has the same tool more than once (possibly under two spellings).");
  if (tech.some((t) => TAG_PLACEHOLDER.test(t))) add("The tech list contains a placeholder or template prompt, not a tool.");
  // The PD template's example line is "e.g. Tableau, PowerBI"; both tags plus that
  // prompt still in the note means the tags came from the example.
  if (keys.includes("tableau") && keys.includes("powerbi") && /e\.g\.?,?\s*tableau/i.test(p.techNote || "")) {
    add("Tableau and Power BI were parsed from the PD template's example line, not the project's tools.");
  }
  return out;
}

// ----------------------------------------------------------------- urls ----

function parseUrl(s: string): URL | null {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

const DRIVE_FOLDER = /^\/drive\/(?:u\/\d+\/)?folders\//;
const isDriveHost = (u: URL) => /^(?:drive|docs)\.google\.com$/i.test(u.hostname);

/** Why a repo URL is malformed ([] = fine). Only GitHub's shape is judged. */
export function repoUrlProblems(raw: string): string[] {
  const s = (raw || "").trim();
  if (!s) return [];
  const u = parseUrl(s);
  if (!u) return ["is not a valid web address"];
  if (!/^(?:www\.)?github\.com$/i.test(u.hostname)) return [];
  const segs = u.pathname.split("/").filter(Boolean);
  const out: string[] = [];
  if (segs.length >= 3) {
    const kind = segs[2].toLowerCase();
    if (["issues", "pull", "pulls"].includes(kind)) out.push("points at an issue or pull request, not the repository");
    else if (["tree", "blob", "commit", "commits", "branches"].includes(kind)) out.push("points at a branch, commit or file, not the repository root");
    else out.push("points inside the repository, not its root");
  }
  if (segs.length >= 2 && /\.git$/i.test(segs[1])) out.push('ends in ".git"');
  return out;
}

function urlFindings(p: Project): IntegrityFinding[] {
  const out: IntegrityFinding[] = [];
  const add = (field: string, problem: string) => out.push({ cause: "urls", projectId: p.id, field, problem });
  for (const why of repoUrlProblems(p.repoUrl || "")) add("repo_url", `repo_url ${why}.`);

  const pd = (field: string, label: string, raw: string | null | undefined) => {
    const s = (raw || "").trim();
    if (!s) return;
    const u = parseUrl(s);
    if (!u) add(field, `${label} is not a valid web address.`);
    else if (isDriveHost(u) && DRIVE_FOLDER.test(u.pathname)) add(field, `${label} is a Drive folder, not the project-description document.`);
  };
  // The top-level pd_url is derived from the latest run, so only report it when
  // no run already carries the same value (otherwise every line doubles).
  if (!p.runs.some((r) => (r.pdUrl || "").trim() === (p.pdUrl || "").trim())) pd("pd_url", "pd_url", p.pdUrl);
  p.runs.forEach((r, i) => pd(`${runKey(r, i)}.pd_url`, `${runLabel(r)}'s pd_url`, r.pdUrl));

  const drive = (p.driveUrl || "").trim();
  if (drive) {
    const u = parseUrl(drive);
    if (!u || !isDriveHost(u)) add("drive_url", "drive_url is not a Google Drive link.");
  }
  return out;
}

// ----------------------------------------------------------------- runs ----

function runFindings(p: Project): IntegrityFinding[] {
  const out: IntegrityFinding[] = [];
  const seen = new Set<string>();
  p.runs.forEach((r, i) => {
    const add = (problem: string) => out.push({ cause: "runs", projectId: p.id, field: runKey(r, i), problem });
    const course = (r.course || "").trim();
    if (!canonicalTerm(r.term)) add("A run has no term or a malformed one (expected \"Fall YYYY\", \"Spring YYYY\" or \"Summer YYYY\").");
    // ponytail: no "unknown course" rule. Course codes changed across years (37 of 43
    // hits on first run were 2018–2021 runs), so an unmapped code isn't a certain error.
    if (checkDisciplines([r]).some((f) => f.code === "discipline.mismatch")) {
      add(`${runLabel(r)}'s discipline contradicts the discipline its course implies.`);
    }
    const k = `${canonicalTerm(r.term)}|${course.toLowerCase()}`;
    if (canonicalTerm(r.term) && seen.has(k)) add(`Two runs share the same term and course (${canonicalTerm(r.term)}).`);
    seen.add(k);
  });
  return out;
}

// ------------------------------------------------------------------ all ----

/** Every certain-only finding for one project, deduped, in a stable order. */
export function projectIntegrity(p: Project): IntegrityFinding[] {
  const all = [...roleFindings(p), ...textFindings(p), ...techFindings(p), ...urlFindings(p), ...runFindings(p)];
  const seen = new Set<string>();
  return all.filter((f) => {
    const k = `${f.cause}|${f.field}|${f.problem}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

export function integrityFindings(projects: Project[]): IntegrityFinding[] {
  return projects.flatMap(projectIntegrity);
}
