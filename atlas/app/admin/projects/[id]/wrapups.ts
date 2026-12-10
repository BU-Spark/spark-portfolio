// Names and words for a project's wrap-ups and screenshot requests, shared by the
// header, the semester cards and History. Pure.
import { wrapUpState, type WrapUpState } from "@/lib/labels";
import { termsEqual } from "@/lib/semester";
import type { Run } from "@/lib/types";
import type { CompletionCheckRow, ProjectRequestRow } from "@/lib/queries/project-page";
import type { MergeRecord } from "@/lib/db";

export interface Lead { name: string; email: string }

export interface WrapUpView {
  row: ProjectRequestRow;
  state: WrapUpState;
  pm: string;
  lead: string;
}

/** The PM by name when the card for that semester has one, else the address on the row. */
export function viewOf(row: ProjectRequestRow, runs: Run[], leads: Lead[]): WrapUpView {
  const run = runs.find((r) => termsEqual(r.term, row.term));
  const pm = run?.pm?.trim() || row.emailedTo || row.startedBy || row.recipient || "the PM";
  const leadEmail = row.programLead?.toLowerCase();
  const lead = (leadEmail && leads.find((l) => l.email === leadEmail)?.name) || run?.sparkProgramLead?.trim() || row.programLead || "the program lead";
  return { row, pm, lead, state: wrapUpState(row, { pm, lead }) };
}

/** Newest wrap-up per semester (rows arrive newest first). */
export function latestByTerm(rows: ProjectRequestRow[]): Map<string, ProjectRequestRow> {
  const out = new Map<string, ProjectRequestRow>();
  for (const r of rows) {
    if (r.kind !== "closeout" || !r.term) continue;
    const key = r.term.trim().toLowerCase();
    if (!out.has(key)) out.set(key, r);
  }
  return out;
}

export interface HistoryItem {
  key: string;
  at: string;
  text: string;
  /** Where the row goes; null = not a link. */
  href: string | null;
  view?: WrapUpView;
  check?: { passed: boolean; detail: string };
  /** An open screenshot link still worth copying. */
  copyUrl?: string;
  /** A screenshot request still with the PM, which an admin may cancel. */
  cancelToken?: string;
  /** A merge into this project, still inside the 30 days. */
  merge?: MergeRecord;
}

const when = (r: ProjectRequestRow) =>
  r.status === "approved" ? r.reviewedAt ?? r.submittedAt ?? r.createdAt
    : r.status === "submitted" ? r.submittedAt ?? r.createdAt
      : r.reviewNote ? r.reviewedAt ?? r.createdAt
        : r.emailedAt ?? r.createdAt;

function requestText(v: WrapUpView): string {
  const r = v.row;
  if (r.kind === "screenshots") {
    const who = r.emailedTo || r.recipient;
    if (r.status === "approved") return `Screenshots from ${who ?? "the team"} approved`;
    if (r.status === "submitted") return `Screenshots sent by ${who ?? "the team"}`;
    return who ? `Screenshot request to ${who}` : "Screenshot request link created";
  }
  const term = r.term ? `${r.term} wrap-up` : "Wrap-up";
  if (r.status === "approved") return `${term} from ${v.pm}, approved by ${v.lead}`;
  if (r.status === "submitted") return `${term} sent by ${v.pm}`;
  if (r.reviewNote) return `${term} sent back to ${v.pm}`;
  if (r.emailedAt) return `${term} sent to ${v.pm}`;
  if (r.startedBy) return `${term} started by ${r.startedBy}`;
  return `${term} link created, not sent yet`;
}

function checkDetail(c: CompletionCheckRow): string {
  const msgs = c.findings.filter((f) => f && typeof f.message === "string");
  if (c.accepted) return "all checks passed";
  const first = msgs.find((f) => f.severity === "error") ?? msgs[0];
  return first?.message ?? "see the project brief";
}

/** History: wrap-ups, screenshot requests, completion checks and undoable merges, newest first. */
export function historyItems(
  rows: ProjectRequestRow[], checks: CompletionCheckRow[], runs: Run[], leads: Lead[], origin: string, now = Date.now(),
  merges: MergeRecord[] = []
): HistoryItem[] {
  const items: HistoryItem[] = rows.map((r) => {
    const view = viewOf(r, runs, leads);
    const live = r.status === "open" && Date.parse(r.expiresAt) > now;
    return {
      key: r.token || `${r.kind}-${r.createdAt}`,
      at: when(r),
      text: requestText(view),
      // Tokens are blanked for projects the viewer can't edit: no link then.
      href: !r.token ? null : r.kind === "closeout" ? `/admin/closeout/${encodeURIComponent(r.token)}` : r.status === "submitted" ? "/admin/uploads" : null,
      view,
      copyUrl: r.kind === "screenshots" && live && r.token ? `${origin}/contribute/${r.token}` : undefined,
      // Expired too: cancelling still clears what was uploaded to it.
      cancelToken: r.kind === "screenshots" && r.status === "open" && r.token ? r.token : undefined,
    };
  });
  for (const c of checks) {
    items.push({ key: `check-${c.at}`, at: c.at, text: c.term ? `Completion check, ${c.term}` : "Completion check", href: null, check: { passed: c.accepted, detail: checkDetail(c) } });
  }
  for (const m of merges) {
    items.push({ key: `merge-${m.id}`, at: m.at, text: `${m.title} merged in${m.by ? ` by ${m.by}` : ""}`, href: null, merge: m });
  }
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
