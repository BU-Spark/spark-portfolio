// Home, the only queue (README "Home"): the row shapes /api/approvals returns and the
// pure helpers both sides use. Pure: no db, no session, safe on the client.
import type { WrapUpState } from "./labels";

export type HomeRowKind = "review" | "decide" | "no-lead" | "match" | "suggestion" | "screenshots" | "check-failed";

/** A Needs you / Needs your team row: "<verb><text> · <note>", oldest first. */
export interface HomeRow {
  key: string;
  kind: HomeRowKind;
  /** Bold lead-in, e.g. "Review wrap-up". */
  verb: string;
  /** Rest of the sentence, with its own leading space or colon: " from A. Rivera: X". */
  text: string;
  /** Muted suffix after a "·". */
  note?: string;
  /** Neutral tag, e.g. "Super admins only". */
  tag?: string;
  since: string;
  href: string;
  /** "Decide who sees" rows: the project "Not now" dismisses. */
  projectId?: string;
  title?: string;
}

/** A Waiting on someone else row: a wrap-up with a PM (Remind / Resend) or with
 *  another lead (no action). */
export interface WaitingRow {
  key: string;
  token: string;
  projectId: string | null;
  term: string | null;
  verb: string;
  text: string;
  since: string;
  state: WrapUpState;
  /** PM's display name and address. Admin-only page. */
  who: string;
  to: string | null;
  /** With a lead: nothing to send. */
  withLead: boolean;
  /** Set while this PM was reminded in the last 24h: when Remind works again. */
  remindAfter: string | null;
}

export interface SkippedRow { projectId: string; title: string; skippedAt: string; href: string }

export interface HomeData {
  needsYou: HomeRow[];
  needsTeam: HomeRow[];
  waiting: WaitingRow[];
  /** Projects the actor's team can fix that miss any of the seven fields; null if that count failed. */
  missingInfo: number | null;
  /** "Decide who sees" rows someone answered "Not now" to (Put back clears it).
   *  Empty on the badge count, which skips it. */
  skipped: SkippedRow[];
  /** Sources that failed to load ("Part of this list didn't load"). */
  failed: string[];
}

/** "Alex Rivera" → "A. Rivera". Emails and single words pass through. */
export function shortName(s?: string | null): string {
  const v = (s ?? "").trim();
  if (!v || v.includes("@")) return v;
  const parts = v.split(/\s+/);
  return parts.length < 2 ? v : `${parts[0][0].toUpperCase()}. ${parts[parts.length - 1]}`;
}

/** Remind is once per 24 hours per PM (README "Interactions"). */
export const REMIND_GAP_MS = 24 * 3600 * 1000;

/** When Remind works again for a PM last reminded at `last`, or null if it works now. */
export function remindAfter(last: string | null | undefined, now: number = Date.now()): string | null {
  const t = last ? Date.parse(last) : NaN;
  if (Number.isNaN(t) || t + REMIND_GAP_MS <= now) return null;
  return new Date(t + REMIND_GAP_MS).toISOString();
}

/** "for 9 days", "for 1 day", "since today". */
export function forDays(since: string, now: number = Date.now()): string {
  const d = Math.floor((now - Date.parse(since)) / 86_400_000);
  if (!(d >= 1)) return "since today";
  return d === 1 ? "for 1 day" : `for ${d} days`;
}

export const oldestFirst = (a: { since: string }, b: { since: string }) =>
  (Date.parse(a.since) || 0) - (Date.parse(b.since) || 0);

/** The rail badge: Needs you plus Needs your team. Waiting is not counted. */
export const badgeCount = (d: Pick<HomeData, "needsYou" | "needsTeam">) => d.needsYou.length + d.needsTeam.length;

/** "10:42", "tomorrow at 10:42", or "Thu 10 Dec at 10:42": when Remind works again. */
export function whenAgain(iso: string, now: Date = new Date()): string {
  const t = new Date(iso);
  const time = t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(t) - day(now)) / 86_400_000);
  if (diff <= 0) return `today at ${time}`;
  if (diff === 1) return `tomorrow at ${time}`;
  return `${t.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} at ${time}`;
}
