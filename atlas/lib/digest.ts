// Monday Slack digest (design: emails.html, "Weekly Slack digest"):
//
//   *Waiting on people this week*
//   > M. Chen: *3* need you · oldest 3 days
//   > Spark! team: *4* need the team
//   > 9 wrap-ups are with PMs · 2 links expired
//   *Since last Monday*
//   > Signed off: 14 (+6)
//   > Missing info: 38 projects (−5)
//   > Needs matching: 4 rows (+4)
//   <https://…/admin|Open Home>
//
// Pure, so the message shape is testable without a DB or an HTTP round trip. NO
// `import "server-only"`: it throws under vitest (same split as lib/authz.ts vs
// lib/actor.ts). Lead EMAILS never reach this file's output: Slack gets names only,
// and the workflow that calls the route logs on a public repo.
import { ageLabel } from "./labels";

/** A running count with its value at the last digest (null on the first run). */
export interface SinceLine {
  label: string;
  /** "projects", "rows"; omitted for a bare number. Singular is derived by dropping the "s". */
  unit?: string;
  now: number;
  was: number | null;
}

export interface LeadLine {
  name: string;
  count: number;
  /** ISO time the oldest of them started waiting. */
  oldest: string;
}

export interface DigestInput {
  orgLabel: string;
  /** Absolute link to /admin. */
  homeUrl: string;
  /** Wrap-ups waiting for a named lead who is on the Settings list. */
  leads: LeadLine[];
  /** Everything else the team can clear (screenshots, publish decisions, tracker rows, suggestions, wrap-ups with no known lead). */
  team: number;
  /** This season's wrap-ups with PMs, and how many of those links expired. */
  withPms: number;
  expired: number;
  since: SinceLine[];
  /** For "oldest N days"; defaults to Date.now(). */
  now?: number;
}

/**
 * True when something is waiting on a person. The digest posts NOTHING otherwise:
 * the "Since last Monday" half is near-static, and a digest that fired on it alone
 * would send a near-identical message every week and be muted by week three.
 */
export function hasActionableWork(input: DigestInput): boolean {
  const leads = input.leads.reduce((n, l) => n + l.count, 0);
  return leads + input.team + input.withPms + input.expired > 0;
}

/**
 * Waiting-wrap-up rows keyed by lead email → lines keyed by lead NAME (most waiting
 * first), plus how many have no lead on the Settings list. Those go to the team
 * line: nobody named can clear them. The email never leaves this function.
 */
export function leadLines(
  rows: { lead: string | null; count: number; oldest: string }[],
  leads: { name: string; email: string }[]
): { lines: LeadLine[]; unassigned: number } {
  const byEmail = new Map(leads.map((l) => [l.email.trim().toLowerCase(), l.name.trim()]));
  const out = new Map<string, LeadLine>();
  let unassigned = 0;
  for (const r of rows) {
    if (r.count <= 0) continue;
    const name = r.lead ? byEmail.get(r.lead.trim().toLowerCase()) : undefined;
    if (!name) {
      unassigned += r.count;
      continue;
    }
    const prev = out.get(name);
    const oldest = new Date(r.oldest).toISOString();
    out.set(name, prev ? { name, count: prev.count + r.count, oldest: prev.oldest < oldest ? prev.oldest : oldest } : { name, count: r.count, oldest });
  }
  const lines = [...out.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { lines, unassigned };
}

// Slack mrkdwn treats &, < and > as control characters; names are user text.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function delta(l: SinceLine): string {
  if (l.was === null) return "";
  const d = l.now - l.was;
  if (d === 0) return " (no change)";
  return d > 0 ? ` (+${d})` : ` (−${-d})`;
}

function sinceText(l: SinceLine): string {
  const unit = l.unit ? ` ${l.now === 1 ? l.unit.replace(/s$/, "") : l.unit}` : "";
  return `${l.label}: ${l.now}${unit}${delta(l)}`;
}

export function buildDigest(input: DigestInput): string {
  const now = input.now ?? Date.now();
  const out: string[] = ["*Waiting on people this week*"];

  for (const l of input.leads) {
    out.push(`> ${esc(l.name)}: *${l.count}* ${l.count === 1 ? "needs" : "need"} you · oldest ${ageLabel(l.oldest, now).toLowerCase()}`);
  }
  if (input.team) {
    out.push(`> ${esc(input.orgLabel)} team: *${input.team}* ${input.team === 1 ? "needs" : "need"} the team`);
  }
  const pms = input.withPms
    ? `${input.withPms} wrap-up${input.withPms === 1 ? " is with a PM" : "s are with PMs"}`
    : "";
  const expired = input.expired ? `${input.expired} link${input.expired === 1 ? "" : "s"} expired` : "";
  if (pms || expired) out.push(`> ${[pms, expired].filter(Boolean).join(" · ")}`);

  if (input.since.length) {
    out.push("*Since last Monday*");
    for (const l of input.since) out.push(`> ${sinceText(l)}`);
  }
  out.push(`<${input.homeUrl}|Open Home>`);
  return out.join("\n");
}
