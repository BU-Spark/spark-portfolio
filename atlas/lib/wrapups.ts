// Wrap-ups board rules (README "Wrap-ups board", "Remind"). Pure: shared by the
// board page and /api/closeout, so the button the admin sees and the gate the
// server applies are the same function.
import { wrapUpState, type WrapUpState } from "./labels";

/** Remind: once per 24 hours per wrap-up. */
export const REMIND_GAP_MS = 24 * 60 * 60 * 1000;

/** When the next email may go out, or null when it may go now. */
export function remindAgainAt(emailedAt: string | null | undefined, now: number = Date.now()): number | null {
  const t = emailedAt ? Date.parse(emailedAt) : NaN;
  if (Number.isNaN(t)) return null;
  return now - t < REMIND_GAP_MS ? t + REMIND_GAP_MS : null;
}

export interface BoardRequest {
  token: string;
  status: string;
  reviewNote: string | null;
  expiresAt: string | null;
  emailedAt: string | null;
  emailedTo: string | null;
  startedBy: string | null;
  programLead: string | null;
}

export interface BoardRow {
  /** Project id, or the token for a PM-started wrap-up with no project yet. */
  key: string;
  projectId: string | null;
  /** The project has this semester, so the send route can address it. */
  inTerm: boolean;
  title: string;
  pm: string | null;
  pmEmail: string | null;
  pmPersonId: string | null;
  url: string | null;
  /** Chosen program lead's email; "" when none. */
  lead: string;
  request: BoardRequest | null;
}

/** Same address, ignoring case and spaces; false when either is missing. */
export function sameEmail(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a?.trim() && !!b?.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Who Remind / Resend emails. A live link: where the last email went, else who
 * started it, else the PM on file. An expired link always goes to the PM on file:
 * /api/closeout renews it only when that is who held it, and otherwise mints a
 * fresh link, so a corrected PM email never revives the old address's link.
 */
export function remindRecipient(r: Pick<BoardRow, "pmEmail" | "request">, now: number = Date.now()): string | null {
  const exp = r.request?.expiresAt ? Date.parse(r.request.expiresAt) : NaN;
  if (!Number.isNaN(exp) && exp <= now) return r.pmEmail || null;
  return r.request?.emailedTo || r.request?.startedBy || r.pmEmail || null;
}

export function rowState(r: BoardRow, leadName?: string | null, now: number = Date.now()): WrapUpState {
  return wrapUpState(r.request, { pm: r.pm, lead: leadName }, now);
}

export type BoardActionKind = "send" | "remind" | "resend" | "review" | "open" | "none";
export interface BoardAction {
  kind: BoardActionKind;
  /** Set when the button shows but cannot be used; always shown beside it. */
  disabledReason?: string;
  /** Remind only: when it can be used again (ms). */
  againAt?: number;
}

export function boardAction(r: BoardRow, opts: { emailOn: boolean; now?: number }): BoardAction {
  const now = opts.now ?? Date.now();
  const s = rowState(r, null, now);
  if (s.key === "with_lead") return { kind: "review" };
  if (s.key === "signed_off") return { kind: "open" };
  // A PM-started wrap-up for a project not in this semester has no send path;
  // the PM already has the start link.
  if (!r.inTerm) return { kind: "none" };
  if (s.key === "not_started") {
    if (!r.pm) return { kind: "send", disabledReason: "Add a PM to this semester first" };
    if (!r.pmEmail) return { kind: "send", disabledReason: "Add the PM's email first" };
    return { kind: "send" };
  }
  // with_pm
  if (s.tags.includes("link_expired")) {
    // Goes to the PM on file: renewed if they held it, else a fresh link (the server's rule).
    return remindRecipient(r, now) ? { kind: "resend" } : { kind: "resend", disabledReason: "Add the PM's email first" };
  }
  if (!opts.emailOn) return { kind: "remind", disabledReason: "Email isn't set up here" };
  if (!remindRecipient(r, now)) return { kind: "remind", disabledReason: "Add the PM's email first" };
  const again = remindAgainAt(r.request?.emailedAt, now);
  if (again) return { kind: "remind", disabledReason: "Reminded in the last 24 hours", againAt: again };
  return { kind: "remind" };
}

/** What the two bulk buttons would do, counted for their confirmations. */
export function bulkPlan(rows: BoardRow[], now: number = Date.now()) {
  const notStarted = rows.filter((r) => r.inTerm && rowState(r, null, now).key === "not_started" && r.pm);
  const waiting = rows.filter((r) => r.inTerm && rowState(r, null, now).key === "with_pm");
  const recent = waiting.filter((r) => remindAgainAt(r.request?.emailedAt, now) !== null);
  const remindable = waiting.filter((r) => !recent.includes(r) && remindRecipient(r, now));
  return {
    sendIds: notStarted.map((r) => r.key),
    sendEmails: notStarted.filter((r) => r.pmEmail).length,
    remindIds: remindable.map((r) => r.key),
    remindSkippedRecent: recent.length,
    remindNoEmail: waiting.length - recent.length - remindable.length,
  };
}

/** Counts in the order the board shows them. */
export function stateCounts(rows: BoardRow[], now: number = Date.now()) {
  const c = { not_started: 0, with_pm: 0, with_lead: 0, signed_off: 0 };
  for (const r of rows) c[rowState(r, null, now).key]++;
  return c;
}

const ORDER = { with_lead: 0, with_pm: 1, not_started: 2, signed_off: 3 } as const;
/** Lead's work first, then the PMs', then not started, then done; by title within. */
export function sortRows(rows: BoardRow[], now: number = Date.now()): BoardRow[] {
  return [...rows].sort(
    (a, b) => ORDER[rowState(a, null, now).key] - ORDER[rowState(b, null, now).key] || a.title.localeCompare(b.title)
  );
}

/**
 * May this actor change who signs off? Supers always. Once submitted, only the
 * named lead may hand it on — otherwise any team admin could name themselves and
 * approve (canApprove). Before submit it is the PM's choice the admin is fixing.
 */
export function canChangeLead(
  actor: { email: string; isSuper: boolean },
  req: { status: string; programLead?: string | null } | null
): boolean {
  if (actor.isSuper) return true;
  if (!req || req.status === "open") return true;
  if (req.status === "submitted") {
    const lead = (req.programLead ?? "").trim().toLowerCase();
    return !lead || lead === actor.email.trim().toLowerCase();
  }
  return false;
}

/**
 * The lead an admin set on the board after the PM's form loaded, which the PM's
 * save must not overwrite; null when the PM's own choice stands. `base` is the
 * lead the form last got from the server (absent from older clients: no guard).
 */
export function boardLeadToKeep(storedDraft: unknown, incoming: string, base: unknown): string | null {
  if (typeof base !== "string" || !storedDraft || typeof storedDraft !== "object") return null;
  const stored = (storedDraft as { programLead?: unknown }).programLead;
  if (typeof stored !== "string") return null;
  const s = stored.trim().toLowerCase();
  if (s === base.trim().toLowerCase() || s === incoming.trim().toLowerCase()) return null;
  return s;
}

/** The date most open wrap-ups are due, for the eyebrow; null when none are. */
export function commonDue(rows: BoardRow[]): string | null {
  const n = new Map<string, number>();
  for (const r of rows) {
    if (r.request?.status !== "open" || !r.request.expiresAt) continue;
    const d = r.request.expiresAt.slice(0, 10);
    n.set(d, (n.get(d) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [d, k] of n) if (!best || k > (n.get(best) ?? 0)) best = d;
  return best;
}

/** "Request screenshots only" confirmation (README #shots-mode): names the projects
 *  that can't be sent for lack of a PM or a PM email and are skipped; "" when none. */
export function shotsSkipNote(noPm: number, noEmail: number): string {
  const total = noPm + noEmail;
  if (!total) return "";
  const why = (n: number, what: string) =>
    `${n === total ? (n === 1 ? "it" : "they") : n} ${n === 1 ? "has" : "have"} ${what}`;
  const reasons = [noPm ? why(noPm, "no PM") : "", noEmail ? why(noEmail, "no PM email") : ""].filter(Boolean).join(", ");
  const them = total === 1 ? "it" : "them";
  return `${total} project${total === 1 ? " is" : "s are"} skipped because ${reasons}. Add ${them} on the row to include ${them}.`;
}

/** The rail's semester card: counts per state, and calendar days (local) until the
 *  common due date; null when no open link has one, 0 on the day, negative if past. */
export function semesterSummary(rows: BoardRow[], now: number = Date.now()) {
  const due = commonDue(rows);
  const today = new Date(now).setHours(0, 0, 0, 0);
  const days = due == null ? null : Math.round((new Date(`${due}T00:00:00`).getTime() - today) / 86_400_000);
  return { total: rows.length, counts: stateCounts(rows, now), days };
}
