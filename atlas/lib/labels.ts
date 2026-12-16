// The redesign's words, in one place (README "The model" + "Words"). Pure: safe on
// server and client, imports only types. Every screen that names a visibility, a
// wrap-up state or a domain word takes it from here, so the admin, the PM and the
// lead always read the same label for the same thing.
import type { Visibility } from "./data";

// ── Words table ──────────────────────────────────────────────────────────────
// Use the left-hand words; never "close-out", "run", "blurb", "partner", "inbox",
// "needs info", "Remove", "blocker/warning", "Published", or (PM/public) "Atlas".
export const WORDS = {
  wrapUp: "Wrap-up",
  wrapUps: "Wrap-ups",
  semester: "Semester",
  publicSummary: "Public summary",
  projectBrief: "Project brief (PD)",
  clientOrg: "Client organisation",
  needsMatching: "Needs matching",
  missingInfo: "Missing info",
  deletePermanent: "Delete (permanent)",
  required: "Required",
  headsUp: "Heads-up",
  /** What the PM and public side call the product. Never "Atlas" there. */
  galleryName: "BU Spark! project gallery",
  nobodyEmailed: "Nobody was emailed.",
} as const;

// ── Visibility: who can see a project ───────────────────────────────────────
export const VISIBILITY_LABEL: Record<Visibility, string> = {
  hidden: "Draft",
  internal: "BU-visible",
  public: "Public",
  restricted: "Restricted",
};

/** The plain-words line beside the label. */
export const VISIBILITY_MEANING: Record<Visibility, string> = {
  hidden: "Only admins",
  internal: "Any signed-in BU person",
  public: "Everyone",
  restricted: "Admins only, on purpose",
};

/** The button that MOVES a project to this visibility. Restricted has no verb: it
 *  is set only under Advanced. */
export const VISIBILITY_VERB: Record<Exclude<Visibility, "restricted">, string> = {
  internal: "Make BU-visible",
  public: "Add to public gallery",
  hidden: "Back to draft",
};

/** The two verbs that apply from `current`, in display order. */
export function visibilityMoves(current: Visibility): Exclude<Visibility, "restricted">[] {
  switch (current) {
    case "hidden": return ["internal", "public"];
    case "internal": return ["public", "hidden"];
    case "public": return ["internal", "hidden"];
    case "restricted": return [];
  }
}

/** Going public and going back to draft always confirm (README "Visibility"). */
export function visibilityNeedsConfirm(target: Visibility): boolean {
  return target === "public" || target === "hidden";
}

// ── Wrap-up state: who has it ───────────────────────────────────────────────
export type WrapUpKey = "not_started" | "with_pm" | "with_lead" | "signed_off";
export type WrapUpTag = "sent_back" | "link_expired" | "started_by_pm";

export const WRAP_UP_TAG_LABEL: Record<WrapUpTag, string> = {
  sent_back: "sent back",
  link_expired: "link expired",
  started_by_pm: "Started by PM",
};

export interface WrapUpState {
  key: WrapUpKey;
  /** "Not started" | "With {PM}" | "With {lead}" | "Signed off" */
  label: string;
  tags: WrapUpTag[];
}

/** The fields wrapUpState reads. Matches UploadRequest (lib/types.ts), so a row
 *  from any close-out API can be passed straight in. */
export interface WrapUpRowLike {
  status?: string | null;
  reviewNote?: string | null;
  expiresAt?: string | null;
  emailedAt?: string | null;
  emailedTo?: string | null;
  startedBy?: string | null;
  recipient?: string | null;
  programLead?: string | null;
}

/**
 * Derive the one wrap-up state every screen shows (README "State and data").
 *
 *   no row, or open and never sent → Not started
 *   open (sent, or sent back)      → With {PM}    (+ "sent back", "link expired")
 *   submitted                      → With {lead}
 *   approved                       → Signed off
 *
 * `names` carries display names the caller already has; without them the label
 * falls back to the email on the row. "Never sent" means no email went out AND no
 * PM started it themselves AND it was never sent back — a minted-but-unsent link.
 */
export function wrapUpState(
  row: WrapUpRowLike | null | undefined,
  names: { pm?: string | null; lead?: string | null } = {},
  now: number = Date.now()
): WrapUpState {
  if (!row) return { key: "not_started", label: "Not started", tags: [] };
  const tags: WrapUpTag[] = [];
  if (row.startedBy) tags.push("started_by_pm");
  const lead = names.lead || row.programLead || "the program lead";
  const pm = names.pm || row.emailedTo || row.startedBy || row.recipient || "the PM";
  switch (row.status) {
    case "approved":
      return { key: "signed_off", label: "Signed off", tags };
    case "submitted":
      return { key: "with_lead", label: `With ${lead}`, tags };
    case "open": {
      // An expired link is tagged even when never sent; the key stays "not_started"
      // so the board's Send and bulk counts are unchanged.
      const exp = row.expiresAt ? Date.parse(row.expiresAt) : NaN;
      const expired = !Number.isNaN(exp) && exp <= now;
      if (!row.emailedAt && !row.startedBy && !row.reviewNote) {
        return { key: "not_started", label: "Not started", tags: expired ? [...tags, "link_expired"] : tags };
      }
      if (row.reviewNote) tags.unshift("sent_back");
      if (expired) tags.push("link_expired");
      return { key: "with_pm", label: `With ${pm}`, tags };
    }
    default:
      return { key: "not_started", label: "Not started", tags };
  }
}

/** "3 days", "1 day", "Today" — the mono age on queue rows. */
export function ageLabel(since: string | number | Date, now: number = Date.now()): string {
  const t = since instanceof Date ? since.getTime() : typeof since === "number" ? since : Date.parse(since);
  if (Number.isNaN(t)) return "";
  const days = Math.floor((now - t) / 86_400_000);
  if (days <= 0) return "Today";
  return days === 1 ? "1 day" : `${days} days`;
}
