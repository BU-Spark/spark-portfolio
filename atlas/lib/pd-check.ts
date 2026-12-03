// PD compatibility check for "Import from PDs" (/admin/import/pd).
//
// PURE — no db, no session, no network — like lib/checks.ts, and for the same
// reasons: it is testable, and everything here is a judgement about text we were
// handed. Two layers, kept apart on purpose:
//   • parsePd(text)        — read the plain-text export into the fields Atlas stores
//                            (reusing the importer's own extractors, so the preview
//                            is exactly what runImport would write) plus the
//                            contact-table rows the checks need.
//   • judgePdFields(f, …)  — judge those fields. No raw text, so a later PM-facing
//                            view can run it over a stored project's fields.
// checkPd() adds the few checks that only make sense on the raw text (missing
// headings, comment anchors, template prompts, stale meeting notes).
import {
  descriptionSection,
  extractPdBlurb,
  extractTechStack,
  extractContacts,
  extractDriveFolder,
  splitClientProject,
  cleanPersonName,
  normalizeName,
  BLURB_STOP_PATTERNS,
  type PdContacts,
} from "./gdocs";
import { parseTechStack } from "./tech";
import { checkBlurb, type Severity } from "./checks";
import { disciplineFromCourse } from "./data";
import { termsEqual, currentTerm } from "./semester";

export type PdSeverity = Severity | "info";
export type PdSection =
  | "Header" | "Description" | "Tech Stack" | "Contact Information" | "Links" | "Meeting Notes" | "Input";

export interface PdFinding {
  code: string;
  severity: PdSeverity;
  section: PdSection;
  message: string;
  /** Plain-English instruction for the PD author. */
  fix: string;
  /** The offending text, ≤120 chars. */
  quote?: string;
}

export interface PdHeader {
  title: string;
  client: string;
  project: string;
  term: string;
  /** DS / UX / SWE / DV / ML / JMCL …, "" when the PD doesn't say. */
  track: string;
  course: string;
}

/** One row of the PD's Contact Information table, as written. */
export interface PdContactRow {
  role: string;
  first: string;
  last: string;
  email: string | null;
  /** A name cell held more than one line/person. */
  multi: boolean;
}

/** What Atlas would store from a PD, plus the contact rows the checks read. */
export interface PdFields {
  title: string;
  partner: string;
  term: string;
  course: string;
  discipline: string;
  track: string;
  blurb: string;
  techNote: string;
  tech: string[];
  roles: PdContacts;
  contacts: PdContactRow[];
  pdUrl: string;
  repoUrl: string;
  driveUrl: string;
}

export type PdVerdict = "ok" | "warn" | "fix";

const MAX_QUOTE = 120;
export function quote(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_QUOTE ? `${t.slice(0, MAX_QUOTE - 1)}…` : t;
}

const normText = (text: string) => (text || "").replace(/﻿/g, "").replace(/\r\n?/g, "\n");

// ---------------------------------------------------------------- header ----

const TERM_RE = /\b(spring|summer|fall)\b\]?\s*\[?\s*(\d{4})/i;
const SKIP_LINE = [
  /^page$/i,
  /^\[[^\]]*\]$/, // "[MOVED TO …]"
  /^project description:?$/i,
  /^spark!?\s*x-?lab project description$/i,
  /^link to\b/i,
  /^notion\b/i,
  /^https?:\/\//i,
];

function normalizeCourse(seg: string): string {
  const t = seg.replace(/[[\]]/g, "").replace(/^course\s*\/\s*track\s*:?\s*/i, "").trim();
  if (!t || /^(cds|hub|spark)$/i.test(t)) return "";
  const m = t.match(/\b([A-Z]{2})\s?(\d{3})\b/i);
  if (m) return m[1].toUpperCase() + m[2];
  if (/^\d{3}\b/.test(t)) return `DS${t.slice(0, 3)}`; // "SPARK – CDS – 594"
  return t;
}

const TRACKS: [RegExp, string][] = [
  [/data vi[sz]/i, "DV"],
  [/data science/i, "DS"],
  [/machine learning/i, "ML"],
  [/justice media/i, "JMCL"],
  [/\bUX\b/, "UX"],
  [/\bS(?:W)?E\b/, "SWE"],
];
const TRACK_OF_DISCIPLINE: Record<string, string> = {
  UX: "UX", SWE: "SWE", "Data Science": "DS", ML: "ML", "Data Visualization": "DV",
};

/**
 * Read the PD header block: title ("Client: Project"), term, track and course.
 * Tolerates a BOM, a leading "Project Description"/"Page" line, bracketed terms
 * ("[Spring 2026]") and the "SPARK – CDS – COURSE/TRACK: DS488/688" line.
 */
export function parsePdHeader(text: string): PdHeader {
  const lines: string[] = [];
  for (const raw of normText(text).split("\n")) {
    const l = raw.trim();
    if (/^_{5,}$/.test(l) || /^client (?:name|description)/i.test(l)) break;
    if (l) lines.push(l);
    if (lines.length >= 8) break;
  }
  let title = "", client = "", term = "", course = "", track = "";
  let sawSpark = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^spark\b(?!!)/i.test(l) && /[–—-]/.test(l)) {
      if (!sawSpark) {
        const segs = l.split(/\s*[–—]\s*|\s+-\s+/);
        course = normalizeCourse(segs[segs.length - 1] || "");
        sawSpark = true;
      }
      continue;
    }
    const tm = l.match(TERM_RE);
    if (tm && (!title || /project description|^\[?(spring|summer|fall)/i.test(l))) {
      if (!term) {
        term = `${tm[1][0].toUpperCase()}${tm[1].slice(1).toLowerCase()} ${tm[2]}`;
        track = TRACKS.filter(([re]) => re.test(l.slice((tm.index ?? 0) + tm[0].length)))
          .map(([, t]) => t)
          .join("/");
      }
      continue;
    }
    if (title || SKIP_LINE.some((re) => re.test(l))) continue;
    const t = l.replace(/\s*project description\s*$/i, "").trim();
    if (!t) continue;
    title = t;
    const paren = (lines[i + 1] || "").match(/^\((.+)\)$/);
    if (paren) {
      client = paren[1].trim();
      i++;
    }
  }
  const split = splitClientProject(title);
  if (!client) client = split.client;
  if (!track) track = TRACK_OF_DISCIPLINE[disciplineFromCourse(course)] ?? "";
  return { title, client, project: split.project || title, term, track, course };
}

// ---------------------------------------------------------- contact table ----

const ROLE_CELL =
  /^(?:(?:additional )?client\b.*|pm|tpm|(?:technical )?project manager|program lead|spark!?\s*(?:advisor|support).*|eir.*|mentor|(?:class\s+)?instructor|teammate.*|tech(?:nical)?\.?\s*advisor|senior advisor|.*fellow|professor.*|faculty.*)$/i;
const isEmail = (s: string) => /\S+@\S+\.\S+/.test(s);
const BLANK_CELL = /^(?:n\/?a|none|[-–—.]+)$/i;
/** Cell text that is a to-do, not a person ("TBD", "ADD"). */
const TODO_NAME = /^(?:tbd|tba|add|\?+|xx+)$/i;

/**
 * Parse the "Contact Information" table. The .txt export writes one cell per line
 * with a leading tab and continuation lines without one, so rows are taken
 * positionally (Role / First / Last / Email) — that is what makes an empty cell or a
 * placeholder name visible. Pasted text loses the tabs; then rows are anchored on
 * recognised role labels instead (lower fidelity, see the input.pasted note).
 */
export function parseContactTable(text: string): PdContactRow[] {
  const lines = normText(text).split("\n");
  // "Contact Information", "\t* \tContact Information:", "Contact Information: (from …)".
  const head = lines.findIndex((l) => /^[\s*•-]*(?:project )?contact information\b\s*:?.{0,40}$/i.test(l));
  if (head < 0) return [];
  const hdrEnd = lines.findIndex((l, i) => i > head && /^\s*email\s*$/i.test(l));
  const start = hdrEnd > head && hdrEnd - head <= 6 ? hdrEnd + 1 : head + 1;
  const body: string[] = [];
  let blanks = 0;
  for (let i = start; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*_{5,}/.test(l) || /^\s*(?:client meeting|meeting notes|semester wrap|notes section)/i.test(l)) break;
    if (!l.trim()) {
      blanks++;
    } else {
      // Prose after the table, separated by a gap and not a cell.
      if (blanks >= 2 && !l.startsWith("\t")) break;
      blanks = 0;
    }
    body.push(l);
  }
  const tabbed = body.some((l) => l.startsWith("\t"));
  const rows: PdContactRow[] = [];
  const mk = (role: string, nameCells: string[], email: string | null): PdContactRow => {
    // "N/A" / "none" means nobody in that role — a blank cell, not a name.
    const [first = "", last = ""] = nameCells.map((c) => c.trim()).map((c) => (BLANK_CELL.test(c) ? "" : c));
    const multi = nameCells.some((c) => c.trim().split("\n").filter((x) => x.trim()).length > 1);
    return {
      role: role.trim(),
      first: first.split("\n")[0].trim(),
      last: last.split("\n")[0].trim(),
      email,
      multi,
    };
  };
  if (tabbed) {
    const cells: string[] = [];
    for (const l of body) {
      if (l.startsWith("\t")) cells.push(l.slice(1));
      else if (cells.length) cells[cells.length - 1] += `\n${l}`;
      else if (l.trim()) cells.push(l);
    }
    for (let i = 0; i + 1 < cells.length; i += 4) {
      const [role, first = "", last = "", email = ""] = cells.slice(i, i + 4).map((c) => c.trim());
      if (!role) continue;
      const em = email.split(/\s+/).find(isEmail) ?? (isEmail(last) ? last : null);
      rows.push(mk(role, [first, isEmail(last) ? "" : last], em));
    }
  } else {
    let cur: { role: string; parts: string[] } | null = null;
    const flush = () => {
      if (!cur) return;
      const email = cur.parts.find(isEmail)?.split(/\s+/).find(isEmail) ?? null;
      rows.push(mk(cur.role, cur.parts.filter((p) => !isEmail(p)).slice(0, 2), email));
    };
    for (const l of body.map((x) => x.trim()).filter(Boolean)) {
      if (ROLE_CELL.test(l) && !(cur && cur.parts.length === 0 && /^mentor|teammate/i.test(l))) {
        flush();
        cur = { role: l, parts: [] };
      } else if (cur) cur.parts.push(l);
    }
    flush();
  }
  return rows;
}

// ------------------------------------------------------------------ parse ----

function firstRepo(text: string): { url: string; branch: string } {
  const m = text.match(/https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(\/tree\/[^\s)]+)?/i);
  if (!m) return { url: "", branch: "" };
  return { url: `https://github.com/${m[1]}/${m[2].replace(/\.git$/, "")}`, branch: m[3] ? m[0] : "" };
}

/** Everything Atlas would store from this PD. `pdUrl` is the admin-supplied link. */
export function parsePd(text: string, pdUrl = ""): PdFields {
  const t = normText(text);
  const h = parsePdHeader(t);
  const techRaw = extractTechStack(t);
  const tech = techRaw ? parseTechStack(techRaw) : { tags: [], raw: "" };
  return {
    title: h.title,
    partner: h.client,
    term: h.term,
    course: h.course,
    discipline: disciplineFromCourse(h.course),
    track: h.track,
    blurb: extractPdBlurb(t),
    techNote: tech.raw,
    tech: tech.tags,
    roles: extractContacts(t),
    contacts: parseContactTable(t),
    pdUrl: pdUrl.trim(),
    repoUrl: firstRepo(t).url,
    driveUrl: extractDriveFolder(t),
  };
}

// ------------------------------------------------------------------ judge ----

/** The line around `idx` in `s`, for quoting. */
function lineAt(s: string, idx: number): string {
  const a = s.lastIndexOf("\n", idx) + 1;
  const b = s.indexOf("\n", idx);
  const line = s.slice(a, b < 0 ? s.length : b);
  if (line.length <= MAX_QUOTE) return line;
  const off = Math.max(0, idx - a - 40);
  return line.slice(off);
}

const STUDENT_FACING = /\b(?:students? will|you will|your team)\b/i;
const LOGISTICS: RegExp[] = [
  /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i,
  /\bconfirm with (?:the )?client\b/i,
  /\$\s?\d+(?:\.\d+)?\s*(?:\/|per)\s*(?:hr|hour)\b/i,
  /\b(?:pay rate|hourly rate|stipend)\b/i,
  // A credential being handed out ("password: …"), not an app feature ("login with
  // phone numbers"), which the bare words also matched.
  /\b(?:login|log-in|password|credentials)\s*[:=]/i,
  /\bto be provided by\b/i,
];
const BLURB_TEMPLATE = /\b(?:insert|briefly describe|describe the project|provide a (?:brief )?(?:summary|description))\b|lorem ipsum/i;
export const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]+/;
const PM_ROLE = /^(?:pm|project manager)$/i;
const TPM_ROLE = /^(?:tpm|technical project manager)$/i;

/**
 * Judge the fields Atlas would store. Pure and text-free, so it also runs on a
 * stored project's fields. `term` is the semester being imported into.
 */
export function judgePdFields(f: PdFields, opts: { term: string; source?: "file" | "paste" }): PdFinding[] {
  const out: PdFinding[] = [];
  const add = (x: PdFinding) => out.push(x);

  // Header
  if (!f.title) {
    add({ code: "structure.no_title", severity: "blocker", section: "Header",
      message: "No project title at the top of the PD.",
      fix: "Put the title on the first line, as \"Client: Project name\"." });
  }
  if (!f.term) {
    add({ code: "term.missing", severity: "warning", section: "Header",
      message: "The PD does not say which semester it is for.",
      fix: `Add a line under the title like "${opts.term} Project Description".` });
  } else if (opts.term && !termsEqual(f.term, opts.term)) {
    add({ code: "term.mismatch", severity: "blocker", section: "Header", quote: f.term,
      message: `The PD says ${f.term}, but you are importing into ${opts.term}. Probably an old PD reused.`,
      fix: `Update the PD for ${opts.term} (header line and content), or pick ${f.term} if that is right.` });
  }

  // Course
  if (!f.course) {
    add({ code: "course.missing", severity: "warning", section: "Header",
      message: "No course code in the header.",
      fix: "Fill in the course on the SPARK line, e.g. \"SPARK – CDS – DS519\"." });
  } else if (!f.discipline && /internship/i.test(f.course)) {
    // Internships are a program, not a subject — no discipline by design.
    add({ code: "course.discipline", severity: "info", section: "Header",
      message: "Internship → no course discipline (by design).", fix: "" });
  } else if (!f.discipline) {
    add({ code: "course.unmapped", severity: "warning", section: "Header", quote: f.course,
      message: `Course "${f.course}" is not one Atlas recognises, so no discipline is set.`,
      fix: "Use the course code (e.g. DS488, DS519, DS539, DS549, DS594, XC473)." });
  } else {
    add({ code: "course.discipline", severity: "info", section: "Header",
      message: `${f.course} → discipline "${f.discipline}".`, fix: "" });
  }

  // Description
  for (const b of checkBlurb(f.blurb)) {
    add({ code: b.code, severity: b.severity, section: "Description", message: b.message,
      quote: b.code === "blurb.missing" ? undefined : f.blurb,
      fix: "Write 2–4 sentences under the Description heading saying what the project is and why." });
  }
  const blurb = f.blurb || "";
  const sf = blurb.match(STUDENT_FACING);
  if (sf) {
    add({ code: "blurb.student_facing", severity: "warning", section: "Description",
      quote: quote(lineAt(blurb, sf.index ?? 0)),
      message: "The description talks to students; it becomes the public project summary.",
      fix: "Rewrite in the third person about the project (\"The team built…\"), not instructions to students." });
  }
  for (const re of LOGISTICS) {
    const m = blurb.match(re);
    if (!m) continue;
    add({ code: "blurb.logistics", severity: "warning", section: "Description",
      quote: quote(lineAt(blurb, m.index ?? 0)),
      message: "Internal logistics in the description (meeting times, logins, pay, to-dos).",
      fix: "Move this out of the Description section, e.g. to Client Availability or notes." });
    break;
  }
  const tm = blurb.match(BLURB_TEMPLATE);
  if (tm) {
    add({ code: "blurb.template", severity: "warning", section: "Description",
      quote: quote(lineAt(blurb, tm.index ?? 0)),
      message: "Leftover template instructions in the description.",
      fix: "Replace the template prompt with the actual description." });
  }
  const em = blurb.match(EMAIL_RE);
  if (em) {
    add({ code: "blurb.email", severity: "warning", section: "Description", quote: em[0],
      message: "An email address in the description, which is shown publicly.",
      fix: "Remove email addresses from the Description; contacts belong in the contact table." });
  }
  const seen = new Set<string>();
  for (const s of blurb.split(/(?<=[.!?])\s+|\n+/)) {
    const k = s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (k.length < 40) continue;
    if (seen.has(k)) {
      add({ code: "blurb.duplicated", severity: "warning", section: "Description", quote: quote(s),
        message: "The same text appears twice in the description (a double paste?).",
        fix: "Delete the repeated copy." });
      break;
    }
    seen.add(k);
  }

  // Tech. Judged on the CLEANED note (what Atlas stores): cleanTechNote already cuts
  // a contact table that follows the section, so only what survives is reported.
  const bleed = f.techNote.split("\n").find((l) => /\b(?:first name|last name)\b/i.test(l) || EMAIL_RE.test(l));
  if (bleed) {
    add({ code: "tech.contacts_bleed", severity: "warning", section: "Tech Stack", quote: quote(bleed),
      message: "Contact details ended up in the tech stack section.",
      fix: "Move names/emails out of the tech stack section; keep it to tools only." });
  }
  if (f.tech.length) {
    add({ code: "tech.tags", severity: "info", section: "Tech Stack",
      message: `Tech tags: ${f.tech.join(", ")}.`, fix: "" });
  } else if (f.techNote) {
    add({ code: "tech.no_tags", severity: "warning", section: "Tech Stack", quote: quote(f.techNote),
      message: "The tech stack section has text but no recognisable tools.",
      fix: "List the tools as bullets, one per line (e.g. Python, React, Figma)." });
  } else {
    add({ code: "tech.missing", severity: "warning", section: "Tech Stack",
      message: "No tech stack.",
      fix: "Fill in the Preferred Tech Stack section (or write \"TBD with client\" until it is known)." });
  }

  // Contacts
  {
    const clients = f.contacts.filter((r) => /client/i.test(r.role));
    if (!clients.length) {
      // Only a blocker when a contact table WAS read and has no Client row. No table
      // at all usually means pasted text or a reworded heading — a parse gap, not a
      // PD that can't be imported.
      const sure = f.contacts.length > 0 && opts.source !== "paste";
      add({ code: "contacts.no_client", severity: sure ? "blocker" : "warning", section: "Contact Information",
        message: "No Client row in the contact table.",
        fix: "Add a Client row with the client contact's first name, last name and email." });
    } else if (!clients.some((r) => r.first || r.last)) {
      add({ code: "contacts.client_blank", severity: "warning", section: "Contact Information",
        quote: clients[0].role, message: "The Client row is empty.",
        fix: "Fill in the client contact's name and email." });
    }
    for (const [re, label] of [[PM_ROLE, "PM"], [TPM_ROLE, "TPM"]] as const) {
      const rows = f.contacts.filter((r) => re.test(r.role));
      if ((label === "PM" && !rows.length) || (rows.length && !rows.some((r) => r.first || r.last))) {
        add({ code: "contacts.staff_empty", severity: "warning", section: "Contact Information",
          quote: label, message: `No ${label} named yet.`,
          fix: `Fill in the ${label} row (name + email) when assigned.` });
      }
    }
    for (const r of f.contacts) {
      const name = [r.first, r.last].filter(Boolean).join(" ");
      if (!name) continue;
      const q = quote(`${r.role}: ${name}${r.email ? ` ${r.email}` : ""}`);
      if (!cleanPersonName(name) || TODO_NAME.test(r.first) || TODO_NAME.test(r.last)) {
        add({ code: "contacts.placeholder", severity: "warning", section: "Contact Information", quote: q,
          message: `"${name}" is a placeholder, not a person.`,
          fix: `Replace the placeholder in the ${r.role} row with a real name, or leave it blank.` });
        continue;
      }
      if (r.multi || /\s(?:and|&)\s|[/,]/.test(name)) {
        add({ code: "contacts.two_people", severity: "warning", section: "Contact Information", quote: q,
          message: `More than one person in a single ${r.role} cell.`,
          fix: `Give each person their own ${r.role} row.` });
      }
      // A parenthetical preferred name ("Wei (Amy)") is fine; handles are not.
      if (/github|@|\d/i.test(name)) {
        add({ code: "contacts.handle_in_name", severity: "warning", section: "Contact Information", quote: q,
          message: "A GitHub handle or other non-name text in a name cell.",
          fix: "Keep only the first and last name in the name cells." });
      }
      if (!r.last && !/\s/.test(r.first)) {
        add({ code: "contacts.first_name_only", severity: "warning", section: "Contact Information", quote: q,
          message: `Only a first name for the ${r.role}.`,
          fix: `Add the ${r.role}'s last name.` });
      }
      if (!r.email) {
        add({ code: "contacts.no_email", severity: "warning", section: "Contact Information", quote: q,
          message: `No email for the ${r.role}.`, fix: `Add the ${r.role}'s email.` });
      }
    }

    // Partner
    const partner = normalizeName(f.partner);
    if (partner && clients.some((r) => normalizeName(`${r.first} ${r.last}`) === partner)) {
      add({ code: "partner.is_person", severity: "warning", section: "Header", quote: f.partner,
        message: "The client organisation reads as the contact person's name.",
        fix: "Start the title with the organisation, e.g. \"Organisation name: Project\"." });
    }
  }
  if (!f.partner) {
    add({ code: "partner.missing", severity: "warning", section: "Header", quote: f.title || undefined,
      message: "No client organisation in the title.",
      fix: "Title the PD \"Client organisation: Project name\"." });
  }

  // Links
  if (/drive\.google\.com\/drive\/folders\//i.test(f.pdUrl)) {
    add({ code: "links.pd_is_folder", severity: "warning", section: "Links", quote: quote(f.pdUrl),
      message: "The PD link is a Drive folder, not the PD document.",
      fix: "Link the PD Google Doc itself." });
  }
  if (/github\.com\/[^/]+\/[^/]+\/tree\//i.test(f.repoUrl)) {
    add({ code: "links.repo_branch", severity: "warning", section: "Links", quote: quote(f.repoUrl),
      message: "The repo link points at a branch, not the repository.",
      fix: "Link the repository root (https://github.com/org/repo)." });
  }
  if (f.driveUrl) {
    add({ code: "links.drive", severity: "info", section: "Links", quote: quote(f.driveUrl),
      message: "Project Drive folder found (stored admin-only).", fix: "" });
  }
  return out;
}

// ------------------------------------------------------------- raw checks ----

const TECH_TEMPLATE =
  /list of tools\s*\/?\s*tech stack preferred by client|any branding or design assets|if a client works with/i;
const DATE_RES: [RegExp, (m: RegExpMatchArray) => Date | null][] = [
  [/\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/g, (m) => {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    return +m[1] >= 1 && +m[1] <= 12 ? new Date(y, +m[1] - 1, 1) : null;
  }],
  [/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi, (m) =>
    new Date(+m[2], "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(m[1].slice(0, 3).toLowerCase()) / 3, 1)],
  [/\b(20\d{2})-(\d{2})-\d{2}\b/g, (m) => new Date(+m[1], +m[2] - 1, 1)],
];

/** Findings only the raw text can show. */
function rawFindings(t: string, term: string): PdFinding[] {
  const out: PdFinding[] = [];
  const { body, hasEnd } = descriptionSection(t);
  if (body === null) {
    out.push({ code: "structure.no_description", severity: "blocker", section: "Description",
      message: "No \"Description\" / \"Project Description\" heading, so there is no summary to import.",
      fix: "Add a \"Project Description\" heading on its own line, with the summary under it." });
  } else {
    if (!hasEnd) {
      out.push({ code: "structure.no_end", severity: "warning", section: "Description",
        message: "No heading after the description (e.g. \"Ideal Output & Final Deliverables\"), so the summary may swallow the rest of the doc.",
        fix: "Add the \"Ideal Output & Final Deliverables\" heading after the description." });
    }
    const anchor = body.match(/\[[a-z]{1,2}\]/);
    if (anchor) {
      out.push({ code: "blurb.comment_anchor", severity: "warning", section: "Description",
        quote: quote(lineAt(body, anchor.index ?? 0)),
        message: "Unresolved Google Docs comments in the description.",
        fix: "Resolve or delete the comments on the description, then re-export." });
    }
    const lines = body.split("\n");
    const stop = lines.findIndex((l) =>
      BLURB_STOP_PATTERNS.some((re) => re.test(l.replace(/^\s*(?:[*•●○▪◦‣·-]\s+)?/, "")))
    );
    if (stop >= 0) {
      const rest = lines.slice(stop).filter((l) => l.trim()).length;
      out.push({ code: "blurb.trimmed", severity: "info", section: "Description", quote: quote(lines[stop]),
        message: `The summary stops here; ${rest} line(s) from this point are left out of Atlas.`, fix: "" });
    }
  }

  const techRaw = extractTechStack(t);
  if (TECH_TEMPLATE.test(techRaw)) {
    out.push({ code: "tech.template", severity: "warning", section: "Tech Stack",
      quote: quote(techRaw.match(TECH_TEMPLATE)![0]),
      message: "The tech stack section still has the template prompt.",
      fix: "Replace the template text with the actual tools, or \"TBD with client\"." });
  }
  if (techRaw && /^[\W_]*(?:tbd|tba|n\/?a)[\W_]*$/i.test(techRaw)) {
    out.push({ code: "tech.tbd", severity: "warning", section: "Tech Stack", quote: quote(techRaw),
      message: "Tech stack is only \"TBD\".", fix: "Fill in the tools once agreed with the client." });
  }

  // Meeting notes dated in another term: the classic sign of a reused PD.
  const notesAt = t.search(/^\s*(?:client meeting|meeting notes)/im);
  const tm = term.match(/(spring|summer|fall)\s*(\d{4})/i);
  if (notesAt >= 0 && tm) {
    // Window in months: pre-semester planning (up to 5 months before the term) and
    // wrap-up (1 month after) are normal; the template's own example date
    // ("Aug 15, 2025: First Client Meeting") falls inside it for Fall/Spring.
    const season = tm[1].toLowerCase();
    const start = +tm[2] * 12 + (season === "spring" ? 0 : season === "summer" ? 5 : 8);
    const end = start + (season === "spring" ? 4 : season === "summer" ? 2 : 3);
    const notes = t.slice(notesAt);
    outer: for (const [re, toDate] of DATE_RES) {
      for (const m of notes.matchAll(re)) {
        const d = toDate(m);
        if (!d || isNaN(d.getTime())) continue;
        // Only a date that heads a note ("Mar 2, 2026: …", "Date: …"), not one in prose.
        const idx = m.index ?? 0;
        if (!/^[\s*•-]*(?:date\s*:?\s*)?$/i.test(notes.slice(notes.lastIndexOf("\n", idx) + 1, idx))) continue;
        const mo = d.getFullYear() * 12 + d.getMonth();
        const dt = currentTerm(d);
        if (mo < start - 5 || mo > end + 1) {
          out.push({ code: "notes.other_term", severity: "warning", section: "Meeting Notes",
            quote: quote(lineAt(notes, m.index ?? 0)),
            message: `Meeting notes dated ${dt}, not ${term}.`,
            fix: "Start a fresh notes section for this semester (archive the old notes elsewhere)." });
          break outer;
        }
      }
    }
  }
  return out;
}

export interface PdCheckResult {
  header: PdHeader;
  fields: PdFields;
  findings: PdFinding[];
  verdict: PdVerdict;
  fixList: string;
}

export function verdictOf(findings: PdFinding[]): PdVerdict {
  if (findings.some((f) => f.severity === "blocker")) return "fix";
  return findings.some((f) => f.severity === "warning") ? "warn" : "ok";
}

/** A short message for the PD author: blockers and warnings only. */
export function fixListText(title: string, findings: PdFinding[]): string {
  const todo = findings.filter((f) => f.severity !== "info" && f.fix);
  if (!todo.length) return "";
  return [
    `PD fixes needed${title ? ` for "${title}"` : ""}:`,
    ...todo.map((f) => `- [${f.section}] ${f.fix}${f.quote ? ` (found: "${f.quote}")` : ""}`),
  ].join("\n");
}

/**
 * Full check of one PD. `source: "paste"` marks text copied out of the doc rather
 * than the File → Download → Plain text export, which loses the table structure.
 */
export function checkPd(
  text: string,
  opts: { term: string; pdUrl?: string; source?: "file" | "paste" }
): PdCheckResult {
  const t = normText(text);
  const fields = parsePd(t, opts.pdUrl);
  const findings = [...rawFindings(t, opts.term)];
  const has = (code: string) => findings.some((x) => x.code === code);
  findings.push(...judgePdFields(fields, opts).filter(
    // The raw finding already explains these, with a better fix.
    (f) =>
      !(f.code === "blurb.missing" && has("structure.no_description")) &&
      !((f.code === "tech.no_tags" || f.code === "tech.missing") && has("tech.template"))
  ));
  if (opts.source === "paste") {
    findings.push({ code: "input.pasted", severity: "info", section: "Input",
      message: "Pasted text loses the contact table layout; contact checks are less reliable.",
      fix: "" });
  }
  const order = { blocker: 0, warning: 1, info: 2 } as const;
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    header: parsePdHeader(t),
    fields,
    findings,
    verdict: verdictOf(findings),
    fixList: fixListText(fields.title, findings),
  };
}

// Findings that mean a value must not be written by the automatic sync: each is
// wrong on any page, not a style note. "Talks to students" is left out on purpose —
// on current PDs it fires on fine third-person text ("Students will build…").
export const HOLD_BLURB = new Set(["blurb.email", "blurb.logistics", "blurb.template", "blurb.duplicated"]);
export const HOLD_TECH = new Set(["tech.contacts_bleed"]);

/**
 * Why the sync should NOT write this description / tech note, as messages
 * (empty = safe to write). Runs the same rules as the Import from PDs check, on
 * the exact values the sync would store.
 */
export function syncHolds(blurb: string, techNote: string): { blurb: string[]; tech: string[] } {
  const found = judgePdFields({ ...parsePd(""), blurb: blurb || "", techNote: techNote || "" }, { term: "" });
  const pick = (codes: Set<string>) => found.filter((f) => codes.has(f.code)).map((f) => f.message);
  return { blurb: blurb ? pick(HOLD_BLURB) : [], tech: techNote ? pick(HOLD_TECH) : [] };
}
