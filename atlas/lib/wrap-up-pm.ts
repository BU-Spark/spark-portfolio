// The PM side of the wrap-up (/wrap-up, /contribute/[token]): pure helpers, safe on
// server and client. What the form shows beside each field, which button a row on
// "Your projects this semester" gets, and what to suggest next.
//
// The server (lib/closeout.ts validateCloseout) decides what blocks a submit. The
// two heads-ups here are browser-side hints only and never block.
import type { Problem } from "./closeout";
import type { WrapUpState } from "./labels";

// ── Field map ────────────────────────────────────────────────────────────────
// Problem field roots, in the order the form shows them. `anchor` is the element id
// the "Required fields left" links and the 422 scroll jump to.
export const PM_FIELDS = [
  { root: "project", label: "Project", anchor: "pm-top" },
  { root: "title", label: "Project name", anchor: "f-title" },
  { root: "partner", label: "Client organisation", anchor: "f-partner" },
  { root: "course", label: "Course", anchor: "f-course" },
  { root: "pdUrl", label: "Project brief (PD)", anchor: "f-pdUrl" },
  { root: "pdPublic", label: "Project brief sharing", anchor: "f-pdPublic" },
  { root: "blurb", label: "Public summary", anchor: "f-blurb" },
  { root: "repoUrl", label: "Repository", anchor: "f-repoUrl" },
  { root: "prodUrl", label: "Live site or demo", anchor: "f-prodUrl" },
  { root: "presentationUrl", label: "Final presentation", anchor: "f-presentationUrl" },
  { root: "reportUrl", label: "Final report", anchor: "f-reportUrl" },
  { root: "tech", label: "Tech", anchor: "f-tech" },
  { root: "topics", label: "Topics", anchor: "f-topics" },
  { root: "contributors", label: "Team & contributors", anchor: "f-contributors" },
  { root: "clientUrl", label: "Client website", anchor: "f-clientUrl" },
  { root: "clientDesc", label: "About the client", anchor: "f-clientDesc" },
  { root: "clientContacts", label: "Client contacts", anchor: "f-clientContacts" },
  { root: "programLead", label: "Program lead", anchor: "f-programLead" },
] as const;

export type PmField = (typeof PM_FIELDS)[number];

/** "contributors.3.email" → "contributors". */
export const fieldRoot = (field: string) => field.split(".")[0];

/** The distinct fields with at least one problem of `severity`, in form order. */
export function fieldsWith(problems: readonly Problem[], severity: Problem["severity"]): PmField[] {
  const roots = new Set(problems.filter((p) => p.severity === severity).map((p) => fieldRoot(p.field)));
  return PM_FIELDS.filter((f) => roots.has(f.root));
}

/** A Heads-up on a field the program lead edited while reviewing (lead_edited). */
export type LeadFlag = Problem & { lead: true };

/**
 * Heads-ups for the fields the lead changed before sending the wrap-up back, so the
 * form never claims "everything else is as you left it" over a lead's edit. The
 * name fields of an existing project are left out: the PM sees them read-only.
 */
export function leadEditFlags(edited: readonly string[], lead: string, newProject: boolean): LeadFlag[] {
  const hidden: string[] = newProject ? [] : ["title", "partner", "course"];
  const who = lead.charAt(0).toUpperCase() + lead.slice(1); // "your program lead" starts a sentence
  return PM_FIELDS.filter((f) => edited.includes(f.root) && !hidden.includes(f.root)).map((f) => ({
    field: f.root,
    severity: "warning",
    message: `${who} changed this. Check it before you send it again.`,
    lead: true,
  }));
}

// ── Browser-side heads-ups (never block) ────────────────────────────────────

/** Sentences in a summary: runs of text ending in . ! ? (or the end), with a letter in them. */
export function sentenceCount(text: string): number {
  return text
    .split(/[.!?]+(?:\s+|$)/)
    .filter((s) => /\p{L}/u.test(s)).length;
}

/** The Public summary asks for 2 to 4 sentences. Empty is the server's (Required). */
export function summaryHeadsUp(text: string): string | null {
  if (!text.trim()) return null;
  const n = sentenceCount(text);
  if (n < 2) return `${n} sentence so far. Say what it does and who uses it.`;
  if (n > 4) return `${n} sentences. Aim for 2 to 4.`;
  return null;
}

/** A Google Drive / Docs link only opens for others when it is shared. */
export function driveHeadsUp(url: string): string | null {
  return /^https?:\/\/(drive|docs)\.google\.com\//i.test(url.trim())
    ? 'Drive link: check "Anyone with the link" is on.'
    : null;
}

// ── PM home rows ─────────────────────────────────────────────────────────────

export type PmActionKind = "continue" | "fix" | "view" | "start_again";

export const PM_ACTION_LABEL: Record<PmActionKind, string> = {
  continue: "Continue",
  fix: "See note and fix",
  view: "View",
  start_again: "Start again",
};

/** The one button a wrap-up row gets on "Your projects this semester". */
export function pmAction(state: Pick<WrapUpState, "key" | "tags">): PmActionKind {
  if (state.key === "with_lead" || state.key === "signed_off") return "view";
  if (state.tags.includes("link_expired")) return "start_again";
  if (state.tags.includes("sent_back")) return "fix";
  return "continue";
}

/** After a submit: the PM's next wrap-up that needs them, sent back first. */
export function nextForPm<T extends { token: string; state: Pick<WrapUpState, "key" | "tags"> }>(
  rows: readonly T[],
  exceptToken: string
): T | null {
  const mine = rows.filter((r) => r.token !== exceptToken && r.state.key !== "with_lead" && r.state.key !== "signed_off");
  return (
    mine.find((r) => pmAction(r.state) === "fix") ??
    mine.find((r) => pmAction(r.state) === "continue") ??
    null
  );
}

/** "Alex Rivera" → "A. Rivera", the way the PM screens name people. Falls back to
 *  the email's local part, then "". */
export function shortName(name: string | null | undefined, email?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0].toUpperCase()}. ${parts[parts.length - 1]}`;
  if (parts.length === 1) return parts[0];
  return (email ?? "").split("@")[0];
}

/** "12 Dec" — short day-month, the way the PM screens write dates. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "America/New_York" });
}
