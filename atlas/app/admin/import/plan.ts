// Step 3 of Add projects ("Match the leftover rows"), as pure functions so the
// rules are tested (plan.test.ts): which rows need an answer, how answers count,
// and what the submit button says.
//
// Every row is keyed `${org}:${nameKey}`, the same pair import_inbox is unique on,
// so a CSV leftover (not yet in the table) and the inbox row the real import then
// writes for it resolve to one row.
import { matchKey } from "../../../lib/gdocs";
import type { InboxRow } from "../../../lib/db";
import type { CsvRow } from "./csv";

export type Answer =
  | { kind: "create" }
  | { kind: "merge"; projectId: string; title: string }
  | { kind: "dismiss" };

export interface MatchRow {
  key: string;
  /** The name as the source spelt it, shown in quotes. */
  name: string;
  /** "Tracker row 7", "PM A. Rivera", client, course, semester. */
  meta: string[];
  /** From the source being imported now: the submit waits for an answer. Rows
   *  already in Needs matching (the nightly sync's) may be left for later. */
  required: boolean;
  inboxId?: string;
  org?: string;
  seenCount?: number;
  summary?: string | null;
  /** A project brief that is close to one existing project: "This is…" can name
   *  only that project (the import route checks it), so there is no picker. */
  candidate?: { id: string; title: string };
}

/** The importer's name rule (lib/import.ts): first line, trimmed. */
const nameOf = (r: CsvRow) => (r.project || "").trim().split(/\n/)[0].trim();

export function inboxMeta(r: Pick<InboxRow, "partner" | "course" | "term" | "roles">): string[] {
  return [r.partner, r.course, r.term, r.roles?.pm ? `PM ${r.roles.pm}` : ""].filter(
    (s): s is string => !!s
  );
}

export function inboxRow(r: InboxRow, required = false): MatchRow {
  return {
    key: `${r.org}:${r.nameKey}`,
    name: r.rawName,
    meta: inboxMeta(r),
    required,
    inboxId: r.id,
    org: r.org,
    seenCount: r.seenCount,
    summary: r.blurb,
  };
}

/**
 * The CSV preview's unmatched names, as step 3 rows. A name the importer will not
 * queue (noise, or nothing left after normalising) is dropped; a name already
 * marked "Not a project" stays that way (the upsert keeps it dismissed), so it is
 * reported, not asked again; a name already waiting in Needs matching becomes that
 * row, now required.
 */
export function csvLeftovers(
  preview: { skipped?: string[]; notInboxed?: string[] },
  lines: { row: CsvRow; line: number }[],
  pending: InboxRow[],
  dismissed: InboxRow[],
  org: string
): { rows: MatchRow[]; stillNotAProject: string[] } {
  const ignored = new Set(preview.notInboxed ?? []);
  const byKey = (list: InboxRow[]) => new Map(list.map((r) => [`${r.org}:${r.nameKey}`, r]));
  const pend = byKey(pending);
  const gone = byKey(dismissed);
  const rows: MatchRow[] = [];
  const stillNotAProject: string[] = [];
  const seen = new Set<string>();
  for (const name of preview.skipped ?? []) {
    if (ignored.has(name)) continue;
    const nk = matchKey(name);
    const key = `${org}:${nk}`;
    if (!nk || seen.has(key)) continue;
    seen.add(key);
    if (gone.has(key)) {
      stillNotAProject.push(name);
      continue;
    }
    const waiting = pend.get(key);
    if (waiting) {
      rows.push(inboxRow(waiting, true));
      continue;
    }
    const src = lines.find((l) => matchKey(nameOf(l.row)) === nk);
    const r = src?.row ?? {};
    rows.push({
      key,
      name,
      org,
      required: true,
      meta: [
        src ? `Tracker row ${src.line}` : "",
        r.client ?? "",
        r.course ?? "",
        r.pm ? `PM ${r.pm}` : "no PM",
      ].filter(Boolean),
    });
  }
  return { rows, stillNotAProject };
}

/** Source rows first (they must be answered), then the rest of Needs matching. */
export function combineRows(source: MatchRow[], backlog: MatchRow[]): MatchRow[] {
  const have = new Set(source.map((r) => r.key));
  return [...source, ...backlog.filter((r) => !have.has(r.key))];
}

export interface Tally {
  create: number;
  update: number;
  dismiss: number;
  /** Required rows with no answer yet. */
  unanswered: number;
}

/** "This is…" with no project picked yet is not an answer. */
export const answered = (a: Answer | undefined): a is Answer => !!a && !(a.kind === "merge" && !a.projectId);

export function tally(rows: MatchRow[], answers: Record<string, Answer | undefined>): Tally {
  const t: Tally = { create: 0, update: 0, dismiss: 0, unanswered: 0 };
  for (const r of rows) {
    const a = answers[r.key];
    if (!answered(a)) {
      if (r.required) t.unanswered++;
      continue;
    }
    if (a.kind === "create") t.create++;
    else if (a.kind === "merge") t.update++;
    // Leaving a project brief out writes nothing, so it is not "not a project".
    else if (!r.candidate) t.dismiss++;
  }
  return t;
}

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/** "Add 22 projects and update 7" — the button names what it will do. */
export function submitLabel(c: { create: number; update: number; dismiss: number }): string {
  const parts: string[] = [];
  if (c.create) parts.push(`Add ${n(c.create, "project", "projects")}`);
  if (c.update) parts.push(parts.length ? `update ${c.update}` : `Update ${n(c.update, "project", "projects")}`);
  if (c.dismiss) parts.push(parts.length ? `mark ${c.dismiss} not a project` : `Mark ${n(c.dismiss, "row", "rows")} not a project`);
  if (!parts.length) return "Nothing to add yet";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** After the real CSV import wrote the leftovers to Needs matching, give each
 *  answered row the id it now has. Rows that still have none are reported. */
export function attachInboxIds(rows: MatchRow[], fresh: InboxRow[]): MatchRow[] {
  const byKey = new Map(fresh.map((r) => [`${r.org}:${r.nameKey}`, r.id]));
  return rows.map((r) => (r.inboxId ? r : { ...r, inboxId: byKey.get(r.key) }));
}
