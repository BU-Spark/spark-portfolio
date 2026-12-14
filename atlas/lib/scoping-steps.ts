// Where a card stands in the Scoping Engine's own loop, and what to do next.
//
//   Inputs → Draft → Refine → Hand off
//
//   Inputs    the engine needs an intake form or client meeting notes on the card
//   Draft     ask the engine for a first draft
//   Refine    review the draft; send it back with direction (more ML, tighter
//             scope, reformat…) as often as needed
//   Hand off  the draft becomes the card's PD (its link is in the card's PD field)
//
// This is only the part of scoping the tool handles. The Airtable PD status
// pipeline (Post-Bacc review, Tech Team, client) happens after hand-off and is
// shown as context, not as steps. Pure (no imports): unit-tested, shared by
// server and client.

export const STEPS = ["Inputs", "Draft", "Refine", "Hand off"] as const;

export type Lane =
  | "refine"     // a draft is ready: review it, refine or hand off
  | "start"      // has inputs, no draft: draft
  | "attention"  // missing inputs, or the last request failed
  | "drafting"   // the engine is working
  | "handed"     // a draft from here is the card's PD
  | "team-pd"    // the team already has its own PD; drafting is optional
  | "parked";    // inactive or no action needed

// Top to bottom. Drafting comes first so a request you just made stays in view.
export const LANES: { key: Lane; title: string; note: string; collapsed?: boolean }[] = [
  { key: "drafting", title: "Drafting now", note: "Usually 5–30 minutes. This page refreshes on its own." },
  { key: "refine", title: "Review and refine", note: "A draft is ready. Refine it with direction, or hand it off." },
  { key: "start", title: "Ready to draft", note: "The card has meeting notes or an intake form." },
  { key: "attention", title: "Needs attention", note: "Missing inputs or a failed request." },
  { key: "handed", title: "Handed off", note: "An engine draft is the card's PD." },
  { key: "team-pd", title: "Already has a PD", note: "Written by the team. An AI draft is optional, for comparison or research.", collapsed: true },
  { key: "parked", title: "On hold or no action", note: "", collapsed: true },
];

export interface StepCard {
  pdLink: string | null;
  pdStatus: string;
  projectStatus: string;
  hasIntake: boolean;
  hasNotes: boolean;
}

export interface StepRequest {
  status: string; // Requested | Drafting | Done | Needs info | Failed
  draft: string | null;
}

export interface Stage {
  /** Index into STEPS of the current step; -1 when parked or not using the tool. */
  step: number;
  /** All four steps done (handed off). */
  complete: boolean;
  lane: Lane;
  next: string;
  primary: "draft" | "refine" | "retry" | "open-pd" | "airtable" | "none";
}

export function pdStatusNumber(s: string): number {
  const m = (s || "").match(/^\s*(\d+)\./);
  return m ? Number(m[1]) : 0;
}

export function docId(url: string | null | undefined): string | null {
  const m = (url || "").match(/\/document\/d\/([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : null;
}

/** requests: this card's requests, newest first. */
export function stageOf(card: StepCard, requests: StepRequest[]): Stage {
  const latest = requests[0];
  const pd = pdStatusNumber(card.pdStatus);
  const inputs = card.hasIntake || card.hasNotes;
  const drafts = requests.filter((r) => r.status === "Done" && r.draft);
  const cardPd = docId(card.pdLink);
  const handed = !!cardPd && drafts.some((r) => docId(r.draft) === cardPd);

  if (pd === 11 || /^Inactive/i.test(card.projectStatus)) {
    return { step: -1, complete: false, lane: "parked", primary: "airtable",
      next: pd === 11 ? "No action needed. See the card's notes." : `${card.projectStatus}.` };
  }
  // Anything in flight is "drafting", whatever else is true, so it sits at the top.
  if (latest && (latest.status === "Requested" || latest.status === "Drafting")) {
    return { step: drafts.length ? 2 : 1, complete: false, lane: "drafting", primary: "none",
      next: drafts.length ? "Refining the draft. Usually 5–30 minutes." : "Drafting. Usually 5–30 minutes." };
  }
  if (handed) {
    return { step: 3, complete: true, lane: "handed", primary: "open-pd",
      next: "Handed off. The team takes it from here in Airtable." };
  }
  if (latest?.status === "Failed") {
    return { step: drafts.length ? 2 : 1, complete: false, lane: "attention", primary: "retry",
      next: "The last request failed. Retry it." };
  }
  if (drafts.length) {
    return { step: 2, complete: false, lane: "refine", primary: "refine",
      next: "Read the draft. Refine it with direction if it needs work. When it's right, put its link in the card's PD field to hand it off." };
  }
  if (!inputs || latest?.status === "Needs info") {
    return { step: 0, complete: false, lane: "attention",
      primary: inputs && latest ? "retry" : "airtable",
      next: inputs
        ? "The card has notes now. Retry the draft."
        : "Add the intake form or client meeting notes (F. Running Notes) to the card in Airtable." };
  }
  if (card.pdLink || pd >= 2) {
    return { step: -1, complete: false, lane: "team-pd", primary: "open-pd",
      next: "The team has its own PD. Draft with AI only to compare or to get research." };
  }
  return { step: 1, complete: false, lane: "start", primary: "draft",
    next: card.hasIntake && card.hasNotes
      ? "Meeting notes and intake form are in. Draft the PD."
      : `Draft the PD. It will be thinner without ${card.hasIntake ? "meeting notes" : "an intake form"}.` };
}

export function airtableCardUrl(id: string): string {
  return `https://airtable.com/app7XHhDfsNPzR7YD/tblTELImRcQDn0vXd/${id}`;
}

// ---- Refine requests ---------------------------------------------------------

/** Quick directions for a refinement. */
export const REFINE_CHIPS = [
  "Lean more data science",
  "Lean more machine learning",
  "Lean more software engineering",
  "Lean more UX research and design",
  "Tighten the scope to fit one semester",
  "Fix the formatting to match the template",
  "Simplify the language for the client",
] as const;

/**
 * The "Extra links and notes" text for a refinement. The engine reads Google Docs
 * linked in that field, so linking the earlier draft is what makes this a revision
 * rather than a fresh draft.
 */
export function refineInstructions(draftUrl: string, chips: string[], direction: string): string {
  const lines = [
    "REFINE AN EARLIER DRAFT.",
    `Start from the earlier AI draft at ${draftUrl} (read it) instead of writing from scratch. Keep what already works.`,
    "Apply this direction from the scoping team:",
    ...chips.map((c) => `- ${c}`),
    ...(direction.trim() ? [`- ${direction.trim()}`] : []),
    "Still follow the template, the rubric and the writing style, and keep [To confirm] markers for anything not yet verified.",
  ];
  return lines.join("\n");
}
