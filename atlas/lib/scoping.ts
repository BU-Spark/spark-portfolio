// Scoping Engine (PD drafts) — the Atlas side.
//
// Airtable's Project Scoping base stays the source of truth for projects that are
// still being scoped. The drafting itself is done by the Spark Scoping Engine
// (BU-Spark/spark-scoping-engine, a Google Apps Script service): it watches the
// "Scoping Engine Requests" table, drafts the PD with Claude and writes the Doc
// link back on the row. Atlas only:
//   - lists this semester's scoping cards and their draft requests (read)
//   - files a new request row (write, request table only) and wakes the engine
//   - keeps `scoping_links`, which maps an Airtable card to an Atlas project
//     once one exists (Atlas Postgres, admin-only)
//
// Env (Worker secrets / .env.local):
//   SCOPING_AIRTABLE_TOKEN  PAT with data.records:read + write on the Project Scoping base
//   SCOPING_SEMESTER        Airtable semester tag being scoped, e.g. "SP'27"
//   SCOPING_WAKE_URL        optional: the engine's Wake-Up web app URL
//   SCOPING_WAKE_SECRET     optional: its WAKE_SECRET
// Without the wake pair a request still starts, at the engine's next 5-minute check
// (working hours only).
import "server-only";
import { query } from "@/lib/db";

const BASE = "app7XHhDfsNPzR7YD";
const PROJECTS = "tblTELImRcQDn0vXd";
const REQUESTS = "tbl7gBRuKdlgygLBf";

// All Projects fields, by id (ids survive renames).
const CARD = {
  title: "fld7lSkg8VS6JCDk3",
  semester: "flds6PMBc8fTuZvpP",
  pdLink: "fldMPpk24IJ3nB8gS",
  pdStatus: "fldUBqxnYhZ0B0jGZ",       // G.I. PD status: "1. Draft PD Needed from SI" … "11. No Action Needed"
  projectStatus: "fldWU4H4VfOXgaiNg",
  meetingStatus: "fldtL4j0ZDddrfnDZ",  // Scoping meeting status
  intake: "fldGtDOksXHSw4YIw",
  notes: "fldwhysNV2ziKGKNa",          // F. Running Notes (long; fetched only for this semester's cards)
  lead: "fldKZ3Gi8W21C5xm3",
  si: "fldYl5iF7eGb2jIRS",
  postBacc: "fldmbluCmoUvIHEiW",
} as const;

// Scoping Engine Requests fields, by id. Names must still match CONFIG.req in the
// engine, which reads them by name.
const REQ = {
  title: "fldX5v85CeEGlbbMD",
  project: "fldsLHTKeI1wrlDYe",
  extra: "fldblB9IdFxbL2xCf",
  status: "fldkpEDsjMU3dMTr5",
  draft: "fldsSYiaqF0ISFm4F",
  notes: "fldtVffUvgj8DdOq0",
  started: "fldYhHB8d0bRrhX77",
  model: "fldvfTx8zQCjnZKZo",
  ignorePd: "fldKu6S4YPhOCgHLl",
} as const;

export const SCOPING_STATUSES = ["Requested", "Drafting", "Done", "Needs info", "Failed"] as const;

export interface ScopingCard {
  id: string;
  title: string;
  semesters: string[];
  pdLink: string | null;
  pdStatus: string;
  projectStatus: string;
  meetingStatus: string;
  hasIntake: boolean;
  hasNotes: boolean;
  /** First names of the scoping lead, SI and Post-Bacc, for "who's on it". */
  people: { role: string; name: string }[];
}

export interface ScopingRequest {
  id: string;
  createdTime: string;
  title: string;
  projectId: string | null;
  /** Blank on the row counts as Requested (the engine does the same). */
  status: string;
  draft: string | null;
  notes: string;
  extra: string;
  started: string | null;
  model: string;
  ignorePd: boolean;
}

export function scopingSemester(): string {
  return (process.env.SCOPING_SEMESTER || "SP'27").trim();
}

export function scopingConfigured(): boolean {
  return !!process.env.SCOPING_AIRTABLE_TOKEN;
}

type AirtableRecord = { id: string; createdTime: string; fields: Record<string, unknown> };

async function airtable(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const token = process.env.SCOPING_AIRTABLE_TOKEN;
  if (!token) throw new Error("SCOPING_AIRTABLE_TOKEN is not set.");
  const res = await fetch(`https://api.airtable.com/v0/${BASE}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = body.error as { message?: string; type?: string } | string | undefined;
    const msg = typeof err === "string" ? err : err?.message || err?.type || `HTTP ${res.status}`;
    throw new Error(`Airtable: ${msg}`);
  }
  return body;
}

/** Every record of a table (all pages), fields keyed by field id. */
async function listAll(table: string, fieldIds: string[], extra = ""): Promise<AirtableRecord[]> {
  const out: AirtableRecord[] = [];
  let offset = "";
  const fields = fieldIds.map((f) => `fields%5B%5D=${f}`).join("&");
  // Bounded: 50 pages = 5,000 rows, far above either table's size.
  for (let page = 0; page < 50; page++) {
    const qs = `${fields}&returnFieldsByFieldId=true&pageSize=100${extra}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`;
    const body = await airtable(`${table}?${qs}`);
    out.push(...((body.records as AirtableRecord[]) ?? []));
    offset = (body.offset as string) || "";
    if (!offset) break;
  }
  return out;
}

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

/**
 * The cards tagged with the semester being scoped. Filtered here rather than with
 * filterByFormula, because formulas reference fields by name and names get renamed.
 */
export async function listScopingCards(): Promise<ScopingCard[]> {
  const sem = scopingSemester();
  const light = [CARD.title, CARD.semester, CARD.pdLink, CARD.pdStatus, CARD.projectStatus, CARD.meetingStatus,
                 CARD.intake, CARD.lead, CARD.si, CARD.postBacc];
  const rows = await listAll(PROJECTS, light);
  const people = (f: Record<string, unknown>) =>
    ([["Lead", CARD.lead], ["SI", CARD.si], ["Post-Bacc", CARD.postBacc]] as const).flatMap(([role, fid]) =>
      (Array.isArray(f[fid]) ? (f[fid] as { name?: string; email?: string }[]) : [])
        .map((u) => ({ role, name: (u.name || u.email || "").split(" ")[0] }))
        .filter((p) => p.name)
    );
  const cards = rows
    .map((r) => ({
      id: r.id,
      title: str(r.fields[CARD.title]).trim(),
      semesters: Array.isArray(r.fields[CARD.semester]) ? (r.fields[CARD.semester] as unknown[]).map(str) : [],
      pdLink: str(r.fields[CARD.pdLink]).trim() || null,
      pdStatus: str(r.fields[CARD.pdStatus]),
      projectStatus: str(r.fields[CARD.projectStatus]),
      meetingStatus: str(r.fields[CARD.meetingStatus]),
      hasIntake: Array.isArray(r.fields[CARD.intake]) && (r.fields[CARD.intake] as unknown[]).length > 0,
      hasNotes: false,
      people: people(r.fields),
    }))
    .filter((c) => c.semesters.includes(sem) && c.title)
    .sort((a, b) => a.title.localeCompare(b.title));

  // Running notes are long, so only this semester's cards are asked for them.
  const withNotes = new Set<string>();
  for (let i = 0; i < cards.length; i += 40) {
    const ids = cards.slice(i, i + 40).map((c) => `RECORD_ID()='${c.id}'`).join(",");
    const recs = await listAll(PROJECTS, [CARD.notes], `&filterByFormula=${encodeURIComponent(`OR(${ids})`)}`);
    for (const r of recs) if (str(r.fields[CARD.notes]).trim()) withNotes.add(r.id);
  }
  return cards.map((c) => ({ ...c, hasNotes: withNotes.has(c.id) }));
}

/** Every request row, newest first. */
export async function listScopingRequests(): Promise<ScopingRequest[]> {
  const rows = await listAll(REQUESTS, Object.values(REQ));
  return rows
    .map((r) => {
      const f = r.fields;
      const proj = Array.isArray(f[REQ.project]) ? (f[REQ.project] as unknown[]).map(str) : [];
      return {
        id: r.id,
        createdTime: r.createdTime,
        title: str(f[REQ.title]),
        projectId: proj[0] || null,
        status: str(f[REQ.status]) || "Requested",
        draft: str(f[REQ.draft]) || null,
        notes: str(f[REQ.notes]),
        extra: str(f[REQ.extra]),
        started: str(f[REQ.started]) || null,
        model: str(f[REQ.model]) || "Standard",
        ignorePd: f[REQ.ignorePd] === true,
      };
    })
    .sort((a, b) => b.createdTime.localeCompare(a.createdTime));
}

export interface NewRequest {
  projectId: string;
  model: "Standard" | "Thorough";
  ignorePd: boolean;
  extra: string;
}

/** Files a request row. The engine fills in the title and everything after. */
export async function createScopingRequest(r: NewRequest, requestedBy: string): Promise<string> {
  const note = `Requested from Atlas by ${requestedBy}.`;
  const fields: Record<string, unknown> = {
    [REQ.project]: [r.projectId],
    [REQ.status]: "Requested",
    [REQ.model]: r.model,
    [REQ.ignorePd]: r.ignorePd,
    [REQ.extra]: r.extra ? `${r.extra}\n\n${note}` : note,
  };
  const body = await airtable(`${REQUESTS}?returnFieldsByFieldId=true`, {
    method: "POST",
    body: JSON.stringify({ records: [{ fields }], typecast: false }),
  });
  const rec = (body.records as AirtableRecord[] | undefined)?.[0];
  if (!rec) throw new Error("Airtable did not return the new row.");
  return rec.id;
}

/** Sets a Failed / Needs info row back to Requested, so the engine redrafts it. */
export async function retryScopingRequest(id: string): Promise<void> {
  if (!/^rec[A-Za-z0-9]{14}$/.test(id)) throw new Error("Not a request id.");
  await airtable(`${REQUESTS}/${id}?returnFieldsByFieldId=true`, {
    method: "PATCH",
    body: JSON.stringify({ fields: { [REQ.status]: "Requested" } }),
  });
}

/**
 * Asks the engine to check the queue now. Best effort: Google answers the POST
 * with a redirect, so a sent request is all we can confirm. Returns false when the
 * wake-up isn't configured or the POST failed outright.
 */
export async function wakeScopingEngine(): Promise<boolean> {
  const url = process.env.SCOPING_WAKE_URL;
  const secret = process.env.SCOPING_WAKE_SECRET;
  if (!url || !secret) return false;
  try {
    const res = await fetch(url, { method: "POST", body: JSON.stringify({ secret }), redirect: "manual", cache: "no-store" });
    return res.status < 500;
  } catch {
    return false;
  }
}

// ---- scoping_links: Airtable card -> Atlas project ---------------------------

let linksEnsured = false;
async function ensureScopingLinks(): Promise<void> {
  if (linksEnsured) return;
  // Mirrors db/migrations/019_scoping_links.sql.
  await query(
    `CREATE TABLE IF NOT EXISTS scoping_links (
       airtable_record_id text PRIMARY KEY,
       project_id         text,
       linked_by          text,
       linked_at          timestamptz NOT NULL DEFAULT now()
     )`
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_scoping_links_project ON scoping_links (project_id)`);
  linksEnsured = true;
}

export interface ScopingLink {
  airtableId: string;
  projectId: string | null;
  projectTitle: string | null;
}

export async function listScopingLinks(): Promise<ScopingLink[]> {
  await ensureScopingLinks();
  const rows = await query<{ airtable_record_id: string; project_id: string | null; title: string | null }>(
    `SELECT l.airtable_record_id, l.project_id, p.title
       FROM scoping_links l LEFT JOIN projects p ON p.id = l.project_id`
  );
  return rows.map((r) => ({ airtableId: r.airtable_record_id, projectId: r.project_id, projectTitle: r.title }));
}

/** Links a card to an Atlas project, or unlinks it (projectId null). */
export async function setScopingLink(airtableId: string, projectId: string | null, by: string): Promise<void> {
  if (!/^rec[A-Za-z0-9]{14}$/.test(airtableId)) throw new Error("Not an Airtable record id.");
  await ensureScopingLinks();
  if (!projectId) {
    await query(`DELETE FROM scoping_links WHERE airtable_record_id = $1`, [airtableId]);
    return;
  }
  const found = await query(`SELECT 1 FROM projects WHERE id = $1`, [projectId]);
  if (!found.length) throw new Error("No such Atlas project.");
  await query(
    `INSERT INTO scoping_links (airtable_record_id, project_id, linked_by)
          VALUES ($1, $2, $3)
     ON CONFLICT (airtable_record_id)
       DO UPDATE SET project_id = EXCLUDED.project_id, linked_by = EXCLUDED.linked_by, linked_at = now()`,
    [airtableId, projectId, by]
  );
}
